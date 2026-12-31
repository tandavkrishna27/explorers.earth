#!/usr/bin/env bash
# Host side of .github/workflows/explorers.yml (P2 Task 7). Runs as root via sudo.
#
#   explorers-deploy.sh backup   <staging-dir>
#   explorers-deploy.sh backup-only <staging-dir>   # live database to staged R2
#   explorers-deploy.sh prepare-admin <staging-dir>  # private config on stdin
#   explorers-deploy.sh stage    <staging-dir>
#   explorers-deploy.sh activate <staging-dir>
#
# <staging-dir> holds what the workflow uploaded: release.tar.gz (one top-level
# directory named for the commit), explorers.conf (the rendered nginx site),
# production.compose.yml, deploy.env (IMAGE_NAME, IMAGE_DIGEST, COMMIT,
# NGINX_SITE_PATH, SERVER_NAME), and production.env, rendered from the
# explorers-production GitHub environment and already validated by the workflow.
#
# backup and stage first install a staged production.env, if there is one: a
# regular file only, copied root-owned 0600 to /opt/explorers/production.env.next
# and renamed over production.env, the previous one kept as production.env.previous
# (0600), the staged copy shredded. Whichever phase runs first installs it; the
# other finds no staged copy and uses the installed file. Without a staged copy a
# hand-made production.env is used as before. For an R2 candidate on a live
# host, backup reads staged storage settings without installing or consuming
# production.env. Stage installs it after the recovery check.
#
# stage:    unpack the release beside the live one; place the compose file; refuse
#           an image whose bundled migration chain is older than the database's;
#           compose pull + up --wait; gate on /health/ready; record the running
#           image in /opt/explorers/image.env. The SPA is untouched.
# activate: back up the live nginx site, swap /srv/explorers/current, install the
#           new site, nginx -t, reload. Any failure restores the previous site and
#           symlink before exiting non-zero.
#
# The API switches at `compose up`, before the workflow's acceptance checks run. On
# every deploy after the first there is a window where a broken API is live; the
# recovery is to redeploy the previous commit. P2 deliberately has no blue/green.
set -Eeuo pipefail

readonly SRV=/srv/explorers
readonly OPT=/opt/explorers
readonly ENV_FILE="$OPT/production.env"
readonly COMPOSE_FILE="$OPT/production.compose.yml"
readonly IMAGE_ENV="$OPT/image.env"
readonly READY_URL=http://127.0.0.1:5000/health/ready
readonly READY_TIMEOUT_SECONDS=180
readonly KEEP_RELEASES=5

fail() { echo "::error::$*" >&2; exit 1; }

[[ "$#" -eq 2 ]] || fail "usage: explorers-deploy.sh backup|backup-only|prepare-admin|stage|activate <staging-dir>"
phase="$1"
staging="$2"
[[ "$(id -u)" -eq 0 ]] || fail "run as root (sudo)"
[[ -d "$staging" && -f "$staging/deploy.env" ]] || fail "staging directory $staging is incomplete"

# deploy.env is written by the workflow; validate every value rather than sourcing it.
read_value() {
  local name="$1" pattern="$2" value
  value="$(sed -n "s/^${name}=//p" "$staging/deploy.env")"
  [[ "$value" =~ $pattern ]] || fail "deploy.env: $name is missing or malformed"
  printf '%s' "$value"
}
IMAGE_NAME="$(read_value IMAGE_NAME '^ghcr\.io/[a-z0-9._-]+/explorers-tunes$')"
IMAGE_DIGEST="$(read_value IMAGE_DIGEST '^sha256:[a-f0-9]{64}$')"
COMMIT="$(read_value COMMIT '^[a-f0-9]{40}$')"
NGINX_SITE_PATH="$(read_value NGINX_SITE_PATH '^/etc/nginx/[A-Za-z0-9._/-]+$')"
SERVER_NAME="$(read_value SERVER_NAME '^[A-Za-z0-9.-]+$')"
readonly IMAGE_NAME IMAGE_DIGEST COMMIT NGINX_SITE_PATH SERVER_NAME
readonly IMAGE="$IMAGE_NAME@$IMAGE_DIGEST"
ADMIN_ROUTE="$(read_value ADMIN_ROUTE '^(unreserved|reserved|enabled)$')"
ADMIN_APPROVAL=""
if [[ "$ADMIN_ROUTE" != unreserved ]]; then
  ADMIN_APPROVAL="$(read_value ADMIN_APPROVAL_SHA '^[a-f0-9]{40}$')"
fi
readonly ADMIN_ROUTE ADMIN_APPROVAL
# The same public commit may be reserved, enabled and disabled. Keep the
# private and public artifacts immutable in distinct directories.
release_name="$COMMIT"
if [[ "$ADMIN_ROUTE" == enabled ]]; then release_name="$COMMIT-admin"; fi
readonly RELEASE="$SRV/releases/$release_name"
source "$staging/admin-runtime.sh"
admin_check_route

# The shell environment overrides --env-file, so the image is always the verified digest.
compose() {
  EXPLORERS_API_IMAGE_NAME="$IMAGE_NAME" EXPLORERS_API_DIGEST="$IMAGE_DIGEST" EXPLORERS_API_COMMIT="$COMMIT" \
    docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

check_hosted_seed_credential() {
  if ! grep -Fxq 'EXPLORERS_HOSTED_SEED_PROFILE_PILOT_ENABLED=true' "$1"; then
    return 0
  fi
  local seed_password_file="$OPT/secrets/ops-seed-mcp"
  [[ -d "$OPT/secrets" && ! -L "$OPT/secrets" && -f "$seed_password_file" && ! -L "$seed_password_file" ]] ||
    fail "enabled hosted seed pilot needs its private database password file"
  local seed_mode
  seed_mode="$(stat -c '%u %a %h' "$seed_password_file")"
  [[ "$seed_mode" == "1000 400 1" || "$seed_mode" == "1000 600 1" ]] ||
    fail "hosted seed pilot password file must be owned by UID 1000 with mode 0400 or 0600"
}

# The staged production.env carries every application secret, so it is never
# followed through a symlink, never printed, and gone from the staging directory
# once installed. The swap is a rename on one filesystem, so a reader sees the old
# file or the new one, never a partial one.
install_staged_env() {
  local staged="$staging/production.env"
  [[ -e "$staged" || -L "$staged" ]] || return 0
  [[ -f "$staged" && ! -L "$staged" ]] || fail "the staged production.env is not a regular file; refusing it"
  check_hosted_seed_credential "$staged"
  install -d -m 0700 -o root -g root "$OPT"
  rm -f "$ENV_FILE.next" "$ENV_FILE.previous.next"
  install -m 0600 -o root -g root "$staged" "$ENV_FILE.next"
  if [[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]]; then
    install -m 0600 -o root -g root "$ENV_FILE" "$ENV_FILE.previous.next"
    mv -f "$ENV_FILE.previous.next" "$ENV_FILE.previous"
  fi
  mv -f "$ENV_FILE.next" "$ENV_FILE"
  shred -u "$staged" 2>/dev/null || rm -f "$staged"
  echo "installed production.env from the explorers-production environment (previous kept as $ENV_FILE.previous)"
}

compose_diagnostics() {
  compose ps || true
  compose logs --no-color --tail 200 migrate api || true
}

nginx_diagnostics() {
  systemctl status nginx --no-pager -l || true
  journalctl -u nginx -n 100 --no-pager || true
}

preflight() {
  command -v docker >/dev/null || fail "docker is not installed"
  docker compose version >/dev/null || fail "docker compose v2 is not available"
  command -v nginx >/dev/null || fail "nginx is not installed"
  command -v curl >/dev/null || fail "curl is not installed"
  [[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] || fail "$ENV_FILE is missing: the workflow renders it from the explorers-production environment"
  [[ "$(stat -c '%u %a' "$ENV_FILE")" == "0 600" ]] || fail "$ENV_FILE must be root-owned mode 0600"
  check_hosted_seed_credential "$ENV_FILE"
}

migration_rank() { local id="$1"; printf '%d' "$((10#${id%%_*}))"; }

staged_r2_config() {
  local file="$staging/production.env"
  [[ -f "$file" && ! -L "$file" ]] && grep -qx 'EXPLORERS_STORAGE_PROVIDER=r2' "$file"
}

backup_with_staged_r2() (
  umask 077
  local scratch
  scratch="$(mktemp -d "$OPT/.staged-backup-XXXXXXXX")" || return 1
  trap 'rm -f -- "$scratch/storage.env" "$scratch/admin-schema.mjs" "$scratch/platform-backup.mjs"; rmdir -- "$scratch"' EXIT
  grep -E '^EXPLORERS_(STORAGE_(PROVIDER|ENDPOINT|REGION)|(MEDIA|BACKUP)_(BUCKET|ACCESS_KEY_ID|SECRET_ACCESS_KEY))=' \
    "$staging/production.env" > "$scratch/storage.env" || return 1
  install -m 0700 "$staging/admin-schema.mjs" "$staging/platform-backup.mjs" "$scratch/" || return 1
  EXPLORERS_BACKUP_STORAGE_CONFIG_FILE="$scratch/storage.env" \
    node "$scratch/platform-backup.mjs" --environment prod --reason pre-deploy \
      --candidate-digest "$IMAGE_DIGEST" --candidate-commit "$COMMIT" --output-manifest "$staging/backup-manifest.json"
)

# backup: before anything migrates, take the pre-deploy backup bound to the
# candidate's identity (docs/replatform/release-and-recovery.md). There is no
# rollback below the migration floor, only restore-forward, so this backup is what
# makes a bad migration survivable. A host whose canonical database has never been
# migrated has nothing to protect and says so in $staging/backup-result - only the
# host can decide that. A database volume that exists while postgres is down is
# refused: it cannot be backed up.
backup() {
  local use_staged_r2=false
  if [[ "$phase" == backup-only ]]; then
    [[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] && staged_r2_config \
      || fail "backup-only requires a live production config and staged R2 storage"
  fi
  if [[ -e "$ENV_FILE" ]] && staged_r2_config; then
    use_staged_r2=true
  else
    install_staged_env
  fi
  preflight
  [[ -f "$staging/admin-schema.mjs" ]] || fail "staging is missing admin-schema.mjs"
  [[ -f "$staging/platform-backup.mjs" ]] || fail "staging is missing platform-backup.mjs"
  if [[ "$use_staged_r2" == false ]]; then
    install -d -m 0700 "$OPT"
    install -m 0700 "$staging/admin-schema.mjs" "$OPT/admin-schema.mjs"
    install -m 0700 "$staging/platform-backup.mjs" "$OPT/platform-backup.mjs"
  fi
  rm -f "$staging/backup-result" "$staging/backup-manifest.json"
  local running volume db_head=""
  running="$(docker ps -q --filter label=com.docker.compose.project=explorers-canonical --filter label=com.docker.compose.service=postgres)"
  volume="$(docker volume ls -q --filter label=com.docker.compose.project=explorers-canonical --filter label=com.docker.compose.volume=postgres-data)"
  if [[ -z "$running" && -n "$volume" ]]; then
    fail "the explorers-canonical postgres-data volume exists but postgres is not running; refusing to deploy without a backup"
  fi
  if [[ -n "$running" ]]; then
    # Two queries for the same reason as in stage: a single statement naming the
    # journal fails on a database that has none (a first deploy whose stage died
    # after starting postgres and before migrating).
    local journal_exists
    journal_exists="$(docker exec -i "$running" sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA' <<'SQL'
SELECT to_regclass('public.music_schema_migrations') IS NOT NULL;
SQL
)" || fail "could not query the database"
    if [[ "$(printf '%s' "$journal_exists" | tr -d '[:space:]')" == t ]]; then
      db_head="$(docker exec -i "$running" sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA' <<'SQL'
SELECT coalesce(max(id), '') FROM public.music_schema_migrations;
SQL
)" || fail "could not read the database migration journal"
    fi
    db_head="$(printf '%s' "$db_head" | tr -d '[:space:]')"
  fi
  if [[ -z "$db_head" ]]; then
    [[ "$phase" != backup-only ]] || fail "backup-only requires a running migrated database"
    echo "no migrated canonical database on this host yet; nothing to back up"
    printf 'fresh\n' > "$staging/backup-result"
  else
    command -v node >/dev/null || fail "node is not installed; the pre-deploy backup needs it"
    if [[ "$use_staged_r2" == true ]]; then
      backup_with_staged_r2 || fail "the staged R2 backup failed"
    else
      node "$OPT/platform-backup.mjs" --environment prod --reason pre-deploy \
        --candidate-digest "$IMAGE_DIGEST" --candidate-commit "$COMMIT" --output-manifest "$staging/backup-manifest.json" \
        || fail "the pre-deploy backup failed; nothing was deployed"
    fi
    printf 'backed-up\n' > "$staging/backup-result"
  fi
  # The workflow fetches these back as the deploy user, which owns the staging directory.
  chown --reference="$staging" "$staging/backup-result"
  [[ ! -f "$staging/backup-manifest.json" ]] || chown --reference="$staging" "$staging/backup-manifest.json"
}

stage() {
  local use_staged_r2=false
  if staged_r2_config; then
    use_staged_r2=true
  fi
  install_staged_env
  preflight
  if [[ "$use_staged_r2" == true ]]; then
    install -m 0700 "$staging/admin-schema.mjs" "$staging/platform-backup.mjs" "$OPT/"
  fi
  [[ -f "$staging/release.tar.gz" && -f "$staging/production.compose.yml" ]] || fail "staging is missing the release or compose file"

  # 1. The release, beside the live one. A commit already live is left as it is.
  install -d -m 0755 "$SRV" "$SRV/releases"
  local current_target=""
  [[ -L "$SRV/current" ]] && current_target="$(readlink -f "$SRV/current")"
  if [[ "$current_target" == "$RELEASE" ]]; then
    echo "release $COMMIT is already live; keeping it"
  else
    local incoming="$SRV/releases/.incoming-$COMMIT"
    rm -rf "$incoming" && install -d -m 0755 "$incoming"
    tar -xzf "$staging/release.tar.gz" -C "$incoming" --no-same-owner
    [[ -f "$incoming/$COMMIT/dist/index.html" && -f "$incoming/$COMMIT/dist/runtime-config.json" \
      && -f "$incoming/$COMMIT/runtime/headers.conf" && ! -e "$incoming/$COMMIT/dist/headers.conf" \
      && -f "$incoming/$COMMIT/runtime/shell/head.html" && -f "$incoming/$COMMIT/runtime/shell/tail.html" ]] \
      || fail "uploaded release does not have the dist/ + runtime/{headers.conf,shell/} layout"
    admin_verify_release "$incoming/$COMMIT"
    rm -rf "$RELEASE"
    mv "$incoming/$COMMIT" "$RELEASE"
    rmdir "$incoming"
  fi

  admin_verify_release "$RELEASE"

  # 2. The compose file, keeping the previous copy.
  install -d -m 0700 "$OPT"
  local had_previous=0
  [[ -f "$COMPOSE_FILE" ]] && cp -p "$COMPOSE_FILE" "$COMPOSE_FILE.previous" && had_previous=1
  install -m 0600 "$staging/production.compose.yml" "$COMPOSE_FILE"
  # Until step 5 starts the new image, a refusal must leave the compose file that
  # matches what is running; otherwise the next `compose up` pairs the running
  # image with another release's migration marker and the gate refuses it.
  # production.env is deliberately not put back: it is the explorers-production
  # environment's current, validated configuration, the running containers keep
  # the values they were created with until the next `compose up`, and the next
  # deploy renders the same file again. production.env.previous stays for a
  # restore by hand.
  refuse() {
    if (( had_previous )); then cp -p "$COMPOSE_FILE.previous" "$COMPOSE_FILE"; else rm -f "$COMPOSE_FILE"; fi
    fail "$*; $COMPOSE_FILE left as it was"
  }
  compose config --quiet || refuse "compose refused to render; check the explorers-production environment against deploy/production.env.example"

  # 3. The verified image, and the migration chain it bundles.
  compose pull || refuse "could not pull $IMAGE"
  local revision
  revision="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$IMAGE")"
  [[ "$revision" == "$COMMIT" ]] || refuse "image revision label is '$revision', expected $COMMIT"
  local image_head
  image_head="$(docker run --rm --network none --entrypoint sh "$IMAGE" -c 'ls /app/migrations' | grep -E '^[0-9]{4}_[a-z0-9_]+\.sql$' | sort | tail -n 1)"
  image_head="${image_head%.sql}"
  [[ -n "$image_head" ]] || refuse "could not read the image's bundled migration chain"

  # 4. Refuse an image older than the database. Without this an older image pulls,
  #    starts, and crash-loops in verifyMusicDatabase (music-deploy-engine.sh used to
  #    refuse it; that engine does not run here).
  compose up -d --wait postgres || { compose_diagnostics; refuse "postgres did not become healthy"; }
  # Two queries, not one CASE: PostgreSQL resolves every table a statement names
  # before running it, so a CASE that only reads the journal when it exists still
  # fails on a fresh database with 'relation does not exist'.
  local db_head="" journal_exists
  journal_exists="$(compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA' <<'SQL'
SELECT to_regclass('public.music_schema_migrations') IS NOT NULL;
SQL
)" || refuse "could not query the database"
  if [[ "$(printf '%s' "$journal_exists" | tr -d '[:space:]')" == t ]]; then
    db_head="$(compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA' <<'SQL'
SELECT coalesce(max(id), '') FROM public.music_schema_migrations;
SQL
)" || refuse "could not read the database migration journal"
  fi
  db_head="$(printf '%s' "$db_head" | tr -d '[:space:]')"
  echo "image migration head: $image_head; database migration head: ${db_head:-<none, fresh database>}"
  if [[ -n "$db_head" ]]; then
    [[ "$db_head" =~ ^[0-9]{4}_[a-z0-9_]+$ ]] || refuse "database journal head '$db_head' is malformed"
    (( $(migration_rank "$image_head") >= $(migration_rank "$db_head") )) \
      || refuse "image bundles migrations up to $image_head but the database is at $db_head; refusing an older image"
  fi

  # 5. Migrate and start. --wait covers the container healthchecks only.
  compose up -d --wait || { compose_diagnostics; fail "compose up did not settle"; }

  # 6. Readiness, bounded.
  local deadline=$((SECONDS + READY_TIMEOUT_SECONDS)) code=""
  until code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$READY_URL")" && [[ "$code" == 200 ]]; do
    if (( SECONDS >= deadline )); then
      compose_diagnostics
      fail "$READY_URL did not answer 200 within ${READY_TIMEOUT_SECONDS}s (last: ${code:-no response})"
    fi
    sleep 3
  done
  echo "API ready: $IMAGE"

  # 7. Record what is running, so an operator's own compose commands (taxonomy
  #    apply, logs, exec) use the deployed image rather than production.env's
  #    placeholders: add `--env-file $IMAGE_ENV` after `--env-file $ENV_FILE`.
  install -m 0600 /dev/null "$IMAGE_ENV.next"
  printf 'EXPLORERS_API_IMAGE_NAME=%s\nEXPLORERS_API_DIGEST=%s\nEXPLORERS_API_COMMIT=%s\n' \
    "$IMAGE_NAME" "$IMAGE_DIGEST" "$COMMIT" > "$IMAGE_ENV.next"
  mv -f "$IMAGE_ENV.next" "$IMAGE_ENV"
  echo "recorded the running image in $IMAGE_ENV"

  # 8. EXPLORERS_TRUSTED_PROXY_IP must be the egress network's gateway, the address
  #    host nginx reaches the published port from. Anything else means the API
  #    trusts nobody and the whole internet shares one rate-limit bucket. Docker
  #    picks the subnet when the network is first created, so the first deploy can
  #    only warn; on any later deploy a mismatch means the network was recreated.
  local api_container gateway configured
  api_container="$(compose ps -q api)"
  gateway="$(docker inspect -f '{{with index .NetworkSettings.Networks "explorers-canonical_egress"}}{{.Gateway}}{{end}}' "$api_container")"
  configured="$(sed -n 's/^EXPLORERS_TRUSTED_PROXY_IP=//p' "$ENV_FILE" | tail -n 1)"
  if [[ "$gateway" != "$configured" ]]; then
    local advice="EXPLORERS_TRUSTED_PROXY_IP is '$configured' but nginx reaches the API from '$gateway'. Set the explorers-production environment variable EXPLORERS_TRUSTED_PROXY_IP to $gateway and redeploy (docs/operations/explorers-cutover-runbook.md, step 5.3)"
    if [[ -z "$db_head" ]]; then echo "::warning::first deploy: $advice"
    else compose_diagnostics; fail "$advice"; fi
  else
    echo "trusted proxy: $gateway (matches the egress gateway)"
  fi
}

activate() {
  preflight
  [[ -f "$staging/explorers.conf" ]] || fail "staging is missing the rendered nginx site"
  [[ -d "$RELEASE/dist" ]] || fail "release $COMMIT was not staged"

  admin_verify_release "$RELEASE"
  admin_check_first_reservation
  admin_transition
  local stamp backup="" previous=""
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  install -d -m 0700 "$SRV/nginx-backups"
  if [[ -e "$NGINX_SITE_PATH" ]]; then
    backup="$SRV/nginx-backups/$(basename "$NGINX_SITE_PATH").$stamp"
    cp -pL "$NGINX_SITE_PATH" "$backup"
    echo "backed up $NGINX_SITE_PATH to $backup"
  fi
  [[ -L "$SRV/current" ]] && previous="$(readlink "$SRV/current")"

  restore() {
    echo "restoring the previous nginx site and release" >&2
    if [[ "$ADMIN_ROUTE" == enabled ]]; then
      admin_disable || echo "::error::private revocation needs reconciliation" >&2
    fi
    if [[ -n "$backup" ]]; then cp -p "$backup" "$NGINX_SITE_PATH"; else rm -f "$NGINX_SITE_PATH"; fi
    if [[ -n "$previous" ]]; then ln -sfn "$previous" "$SRV/current.next" && mv -Tf "$SRV/current.next" "$SRV/current"
    else rm -f "$SRV/current"; fi
    nginx -t || nginx_diagnostics
  }

  # ln -sfn onto a temporary name, then rename over `current`: rename is atomic,
  # so nginx never sees a missing or half-made link.
  ln -sfn "releases/$release_name" "$SRV/current.next"
  mv -Tf "$SRV/current.next" "$SRV/current"
  install -D -m 0644 "$staging/explorers.conf" "$NGINX_SITE_PATH"

  local test_output
  if ! test_output="$(nginx -t 2>&1)"; then
    printf '%s\n' "$test_output" >&2
    nginx_diagnostics
    restore
    fail "nginx -t rejected the new site; previous site and release restored"
  fi
  printf '%s\n' "$test_output"
  # nginx only WARNS when two files claim one server_name, then serves the first it
  # read - possibly the old site. That means EXPLORERS_NGINX_SITE_PATH is not the
  # file that serves the site today.
  if grep -q "conflicting server name \"$SERVER_NAME\"" <<<"$test_output"; then
    restore
    fail "another nginx file also serves $SERVER_NAME; set EXPLORERS_NGINX_SITE_PATH to that file. Previous site and release restored"
  fi
  if systemctl is-active --quiet nginx; then
    systemctl reload nginx || { nginx_diagnostics; restore; systemctl reload nginx || true; fail "nginx reload failed"; }
  else
    systemctl start nginx || { nginx_diagnostics; restore; fail "nginx did not start"; }
  fi
  systemctl is-active --quiet nginx || { nginx_diagnostics; fail "nginx is not active after reload"; }

  # Prove nginx now serves this release and reaches the API, through TLS as a browser
  # would. `nginx -s reload` (and so `systemctl reload nginx`) returns once the
  # master has the signal, before new workers listen: on the first deploy :443 is
  # not open yet, and on later ones the old workers still answer. So poll, bounded.
  local served="" ready="" expected deadline=$((SECONDS + 15))
  expected="$(cat "$RELEASE/dist/runtime-config.json")"
  until [[ "$served" == "$expected" && "$ready" == 200 ]]; do
    if (( SECONDS >= deadline )); then
      nginx_diagnostics
      restore
      systemctl reload nginx || true
      [[ "$served" == "$expected" ]] || fail "nginx did not serve release $COMMIT's runtime-config.json within 15s; previous site and release restored"
      fail "https://$SERVER_NAME/health/ready answered '${ready:-nothing}' through nginx, not 200; previous site and release restored"
    fi
    sleep 1
    served="$(curl -sk --max-time 5 --resolve "$SERVER_NAME:443:127.0.0.1" "https://$SERVER_NAME/runtime-config.json" || true)"
    ready="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 --resolve "$SERVER_NAME:443:127.0.0.1" "https://$SERVER_NAME/health/ready" || true)"
  done
  if [[ "$ADMIN_ROUTE" != unreserved ]]; then
    install -m 0600 /dev/null "$OPT/admin-reserved"
  fi
  echo "release $COMMIT is live"

  # Keep the newest releases, never the live one.
  find "$SRV/releases" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -printf '%T@ %p\n' | sort -rn \
    | awk -v keep="$KEEP_RELEASES" 'NR > keep { print $2 }' \
    | while read -r old; do [[ "$old" == "$RELEASE" ]] || rm -rf -- "$old"; done
}

case "$phase" in
  backup|backup-only) backup ;;
  prepare-admin) admin_prepare_config ;;
  stage) stage ;;
  activate) activate ;;
  *) fail "unknown phase $phase" ;;
esac
