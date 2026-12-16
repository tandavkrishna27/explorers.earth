"""Report only operational metadata, with no application data or backup contents."""
import json
import re
import subprocess
from datetime import datetime, timezone, timedelta
from pathlib import Path

UTC = timezone.utc
WINDOW = timedelta(hours=26)
SCHEDULED = re.compile(r"prod/backups/(\d{8}T\d{6}Z)-scheduled-[a-f0-9]{8}/manifest\.json")


def scheduled_time(lines):
    latest = None
    for line in lines:
        try:
            event = json.loads(line)
            if not isinstance(event, dict) or event.get("stage") != "published":
                continue
            match = SCHEDULED.fullmatch(str(event.get("manifestKey")))
            if match:
                stamp = datetime.strptime(match[1], "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
                latest = max(latest or stamp, stamp)
        except ValueError:
            continue
    return latest


def database():
    ids = subprocess.check_output([
        "docker", "ps", "-q", "--filter", "label=com.docker.compose.project=explorers-canonical",
        "--filter", "label=com.docker.compose.service=postgres"
    ], text=True, timeout=10).split()
    if len(ids) != 1:
        raise ValueError("expected one database")
    sql = """BEGIN READ ONLY;
    SET LOCAL statement_timeout='5s';
    SELECT current_setting('server_version_num'), max(id) FROM public.music_schema_migrations;
    ROLLBACK;"""
    result = subprocess.check_output([
        "docker", "exec", "-i", ids[0], "sh", "-c",
        'exec psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
    ], text=True, input=sql, timeout=15).strip()
    if not re.fullmatch(r"\d{5,6}\|\d{4}_[a-z0-9_]+", result):
        raise ValueError("invalid journal")
    version, head = result.split("|")
    return f"PostgreSQL {int(version)//10000}.{int(version)%10000}, migration {head}"


def main():
    ok = True
    try:
        print(database())
    except (OSError, subprocess.SubprocessError, ValueError):
        print("Database version unavailable")
        ok = False
    now = datetime.now(UTC)
    scheduled = None
    try:
        receipt = json.loads(Path("/opt/explorers/backup-last-success.json").read_text())
        reason = receipt["reason"]
        completed = datetime.fromisoformat(receipt["completedAt"].replace("Z", "+00:00"))
        if reason not in ("pre-deploy", "scheduled", "manual") or completed.tzinfo is None:
            raise ValueError()
        print(f"\nLast successful backup ({reason}) {completed.astimezone(UTC).isoformat()}")
        if reason == "scheduled":
            scheduled = completed
        ok &= timedelta() <= now - completed <= WINDOW
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        print("\nBackup receipt unavailable or invalid")
        ok = False
    if scheduled is None:
        try:
            with Path("/var/log/explorers-backup.log").open(errors="replace") as log:
                scheduled = scheduled_time(log)
        except OSError:
            pass
    fresh = scheduled is not None and timedelta() <= now - scheduled <= WINDOW
    print("\nScheduled backup evidence (UTC)", scheduled.isoformat() if scheduled else "unavailable")
    print("\nRecent scheduled backup confirmed" if fresh else "\nNo scheduled success verified within 26 hours")
    return 0 if ok and fresh else 1


if __name__ == "__main__":
    raise SystemExit(main())
