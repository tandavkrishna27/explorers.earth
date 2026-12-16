import io
import json
import unittest
from datetime import datetime, timezone, timedelta
from unittest.mock import patch
import backup_health as health


class BackupHealth(unittest.TestCase):
    def run_check(self, reason="scheduled", hours=1, log=""):
        stamp = datetime.now(timezone.utc) - timedelta(hours=hours)
        receipt = json.dumps(dict(reason=reason, completedAt=stamp.isoformat()))
        with patch.object(health.Path, "read_text", return_value=receipt), \
                patch.object(health.Path, "open", return_value=io.StringIO(log)), \
                patch.object(health, "database", return_value="test"), patch("builtins.print"):
            return health.main()

    def test_schedule(self):
        self.assertEqual(self.run_check(), 0)
        self.assertEqual(self.run_check(hours=27), 1)
        self.assertEqual(self.run_check(hours=-1), 1)
        self.assertEqual(self.run_check(reason="pre-deploy"), 1)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        event = json.dumps(dict(stage="published", manifestKey=f"prod/backups/{stamp}-scheduled-1234abcd/manifest.json"))
        self.assertEqual(self.run_check("manual", log="noise\n"+event), 0)
        self.assertEqual(self.run_check("manual", log=event.replace("published", "failed")), 1)
        self.assertEqual(self.run_check("manual", log=event.replace("prod/", "local/")), 1)

    def test_database(self):
        with patch.object(health.subprocess, "check_output", side_effect=["abc", "150010|0080_phase1_retirement"]) as run:
            self.assertIn("15.10", health.database())
            self.assertIn("BEGIN READ ONLY", run.call_args.kwargs["input"])
            self.assertIn("ROLLBACK", run.call_args.kwargs["input"])
        with patch.object(health.subprocess, "check_output", return_value="abc def"):
            with self.assertRaises(ValueError):
                health.database()


if __name__ == "__main__":
    unittest.main()
