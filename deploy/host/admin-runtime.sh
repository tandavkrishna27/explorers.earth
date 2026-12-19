#!/usr/bin/env bash
# Shared only by the deployment and bootstrap scripts. No private values are sourced.
check_admin_config() {
  local env_file="$OPT/admin.env" config="$OPT/secrets/admin.json"
  [[ -f "$env_file" && ! -L "$env_file" && "$(stat -c '%u %a %h' "$env_file")" == '0 600 1' ]] || return 1
  # A second --env-file takes precedence over the base file. Accept exactly
  # one fixed path. No substitutions, extra variables or Compose directives.
  printf 'ADMIN_CONFIG_FILE=%s\n' "$config" | cmp -s - "$env_file" || return 1
  [[ -f "$config" && ! -L "$config" && ! -L "$OPT/secrets" &&
     "$(stat -c '%u %a %h' "$config")" =~ ^1000\ (400|600)\ 1$ ]] || return 1
}

admin_prepare_config() (
  [[ "$ADMIN_ROUTE" == reserved && "$ADMIN_APPROVAL" == "$COMMIT" &&
     ! -e "$OPT/admin-enabled" && ! -L "$OPT/admin-enabled" &&
     ! -e "$OPT/admin-revoke-required" && ! -L "$OPT/admin-revoke-required" ]] ||
    fail "private config preparation requires approved reservation with admin inactive"

  umask 077
  local directory="$OPT/secrets" config="$OPT/secrets/admin.json" env_file="$OPT/admin.env" pending
  [[ ! -L "$OPT" && ! -L "$directory" ]] || fail "unsafe private config directory"
  if [[ ! -e "$OPT" ]]; then install -d -o root -g root -m 0700 "$OPT"; fi
  if [[ ! -e "$directory" ]]; then install -d -o root -g root -m 0700 "$directory"; fi
  [[ -d "$OPT" && -d "$directory" && "$(stat -c '%u %a' "$OPT")" == '0 700' &&
     "$(stat -c '%u %a' "$directory")" == '0 700' ]] || fail "unsafe private config directory"
  pending="$(mktemp -d "$directory/admin-install.XXXXXXXX")"
  trap 'rm -f -- "$pending/admin.json" "$pending/admin.env"; rmdir -- "$pending"' EXIT

  head -c 65537 > "$pending/admin.json"
  [[ -s "$pending/admin.json" && "$(wc -c < "$pending/admin.json")" -le 65536 ]] ||
    fail "invalid private config size"
  node -e 'try { const c=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); if(c?.keys?.environment!=="production" || c.origin!=="https://explorers.earth" || !c.clientId || !c.creatorClientId || c.clientId===c.creatorClientId || !c.clientSecret || !c.reader || !c.command) process.exitCode=1; } catch { process.exitCode=1; }' \
    "$pending/admin.json" || fail "invalid private config"
  printf 'ADMIN_CONFIG_FILE=%s\n' "$config" > "$pending/admin.env"

  if [[ -e "$config" || -L "$config" ]]; then
    [[ -f "$config" && ! -L "$config" && "$(stat -c '%u %a %h' "$config")" =~ ^1000\ (400|600)\ 1$ ]] &&
      cmp -s "$pending/admin.json" "$config" || fail "private config already exists and differs or is unsafe"
  fi
  if [[ -e "$env_file" || -L "$env_file" ]]; then
    [[ -f "$env_file" && ! -L "$env_file" && "$(stat -c '%u %a %h' "$env_file")" == '0 600 1' ]] &&
      cmp -s "$pending/admin.env" "$env_file" || fail "private environment file already exists and differs or is unsafe"
  fi
  if [[ ! -e "$config" ]]; then
    chown 1000:0 "$pending/admin.json"
    chmod 0400 "$pending/admin.json"
    mv -nT -- "$pending/admin.json" "$config"
    [[ ! -e "$pending/admin.json" ]] || fail "private config changed during installation"
  fi
  if [[ ! -e "$env_file" ]]; then
    mv -nT -- "$pending/admin.env" "$env_file"
    [[ ! -e "$pending/admin.env" ]] || fail "private environment changed during installation"
  fi
  check_admin_config || fail "invalid installed private config"
  echo "Super Admin configuration prepared with the route reserved"
)

admin_compose() {
  EXPLORERS_API_IMAGE_NAME="$IMAGE_NAME" EXPLORERS_API_DIGEST="$IMAGE_DIGEST" EXPLORERS_API_COMMIT="$COMMIT" \
    ADMIN_CONFIG_FILE="$OPT/secrets/admin.json" docker compose -f "$COMPOSE_FILE" -f "$OPT/admin.compose.yml" \
      --env-file "$ENV_FILE" --env-file "$OPT/admin.env" "$@"
}

admin_check_route() {
  local site="$staging/explorers.conf" mode="$ADMIN_ROUTE"
  [[ -f "$site" && ! -L "$site" ]] || fail "missing rendered site"
  case "$mode" in
    unreserved)
      [[ ! -e "$OPT/admin-reserved" && ! -e "$OPT/admin-enabled" && ! -e "$OPT/admin-revoke-required" ]] \
        || fail "previously reserved route must stay reserved"
      if grep -Fq 'location = /super-admin {' "$site" || grep -Fq '127.0.0.1:5001' "$site"; then
        fail "public-only site contains private routing"
      fi
      return ;;
    reserved|enabled)
      [[ "$ADMIN_APPROVAL" == "$COMMIT" ]] || fail "this route change needs approval for the exact commit"
      grep -Fq 'location = /super-admin {' "$site" && grep -Fq 'location ^~ /api/explorers/v1/admin/ {' "$site" \
        || fail "missing reserved locations" ;;
    *) fail "invalid admin route" ;;
  esac
  if [[ "$mode" == enabled ]]; then
    [[ -e "$OPT/admin-reserved" && ! -e "$OPT/admin-revoke-required" ]] || fail "reserve the route and reconcile revocation first"
    grep -Fq 'proxy_pass http://127.0.0.1:5001;' "$site" || fail "missing private upstream"
    check_admin_config || fail "invalid private config ownership, mode or path"
    [[ -f "$staging/admin.compose.yml" && ! -L "$staging/admin.compose.yml" ]] || fail "missing private Compose overlay"
  elif grep -Fq '127.0.0.1:5001' "$site"; then
    fail "reserved site cannot reach a private upstream"
  fi
}

admin_verify_release() {
  node "$staging/admin-release.mjs" verify "$1" "$1/dist" "$ADMIN_ROUTE" "$COMMIT" "$ADMIN_APPROVAL" \
    || fail "release does not match approved route"
}

admin_check_first_reservation() {
  [[ "$ADMIN_ROUTE" == reserved && ! -e "$OPT/admin-reserved" ]] || return 0

  local postgres available
  postgres="$(docker ps -q --filter label=com.docker.compose.project=explorers-canonical \
    --filter label=com.docker.compose.service=postgres)" || fail "could not locate the database for the Admin route check"
  [[ "$postgres" =~ ^[a-f0-9]{12,64}$ ]] || fail "expected exactly one running database for the Admin route check"
  # Recheck after the new API has taken over account writes and before changing nginx.
  available="$(docker exec -i "$postgres" sh -c 'exec psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL row_security = off;
SET LOCAL statement_timeout = '10s';
SELECT NOT EXISTS (SELECT FROM public.creator_accounts WHERE handle_key = 'super-admin')
   AND NOT EXISTS (SELECT FROM public.account_handle_holds
                   WHERE handle_key = 'super-admin' AND held_until > now());
ROLLBACK;
SQL
  )" || fail "could not verify that the Admin route is clear"
  case "$available" in
    t) ;;
    f) fail "an account or active handle hold blocks the Admin route" ;;
    *) fail "unexpected result from the Admin route check" ;;
  esac
}

admin_disable() {
  # Stop the listener even if the config went missing. Keep the interlock
  # until a one-shot, network-private revocation succeeds after shutdown.
  local running
  install -m 0600 /dev/null "$OPT/admin-revoke-required" || return 1
  running="$(docker ps -q --filter label=com.docker.compose.project=explorers-canonical \
    --filter label=com.docker.compose.service=super-admin)" || return 1
  if [[ -n "$running" ]]; then
    while IFS= read -r id; do docker stop --timeout 20 "$id" >/dev/null || return 1; done <<<"$running"
  fi
  check_admin_config && [[ -f "$OPT/admin.compose.yml" ]] || return 1
  admin_compose run --rm --no-deps super-admin node dist/server/admin/main.js --revoke-all || return 1
  rm -f "$OPT/admin-enabled" "$OPT/admin-revoke-required"
}

admin_transition() {
  case "$ADMIN_ROUTE" in
    enabled)
      [[ ! -L "$OPT/observations" ]] || fail "unsafe observations directory"
      install -d -o root -g root -m 0755 "$OPT/observations"
      install -m 0600 "$staging/admin.compose.yml" "$OPT/admin.compose.yml"
      install -m 0600 /dev/null "$OPT/admin-enabled"
      if ! admin_compose up -d --no-deps --wait --wait-timeout 60 super-admin ||
         ! curl --fail --silent --max-time 5 http://127.0.0.1:5001/internal/ready >/dev/null; then
        admin_disable || fail "private readiness failed and session revocation needs reconciliation"
        fail "private readiness failed. Private service disabled"
      fi ;;
    reserved)
      if [[ -e "$OPT/admin-enabled" || -e "$OPT/admin-revoke-required" ]]; then
        admin_disable || fail "private service shutdown or revocation needs reconciliation"
      fi ;;
  esac
}
