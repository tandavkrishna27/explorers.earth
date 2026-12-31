#!/usr/bin/env bash
# The one set of rules a production.env must pass. Two callers, so the rules
# cannot drift apart:
#   - .github/workflows/explorers.yml, through deploy/render-production-env.sh, on
#     the file it renders from the explorers-production environment, before any
#     SSH connection;
#   - deploy/host/explorers-bootstrap.sh check, on /opt/explorers/production.env.
#
#   bash validate-production-env.sh <production.env> <server-name>
#
# It checks content only. Ownership and mode are the host's business
# (explorers-bootstrap.sh and explorers-deploy.sh), and so are the database
# password files the DB_*_PASSWORD_FILE_HOST paths name, which exist only on the
# host.
#
# Every message names the variable and the rule, never the value. It never runs
# with xtrace. Exit 0 when valid, 1 when any rule fails (all are reported), 2 on
# bad arguments.
set -Eeuo pipefail
set +x

usage() { echo "usage: validate-production-env.sh <production.env> <server-name>" >&2; exit 2; }
[[ "$#" -eq 2 ]] || usage
env_file="$1"
server_name="$2"
[[ "$server_name" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "validate-production-env.sh: the server name is malformed" >&2; exit 2; }
[[ -f "$env_file" && ! -L "$env_file" && -r "$env_file" ]] || { echo "validate-production-env.sh: $env_file is not a readable regular file" >&2; exit 2; }

# The image identity is supplied by explorers-deploy.sh on every deploy (and
# recorded in /opt/explorers/image.env), so it is not required here.
readonly REQUIRED=(DB_NAME DB_MIGRATOR_USER DB_RUNTIME_USER DB_MIGRATOR_PASSWORD_FILE_HOST
  DB_RUNTIME_PASSWORD_FILE_HOST MUSIC_GATE_ATTESTATION_KEY EXPLORERS_PUBLIC_ORIGIN EXPLORERS_AUTH_SECRET
  GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET EXPLORERS_TRUSTED_PROXY_IP
  GOOGLE_BOOKS_API_KEY TMDB_ACCESS_TOKEN
  EXPLORERS_BACKUP_AGE_RECIPIENT)
readonly aws_storage=(EXPLORERS_MEDIA_S3_BUCKET EXPLORERS_MEDIA_S3_REGION AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY)
readonly r2_storage=(EXPLORERS_STORAGE_ENDPOINT EXPLORERS_STORAGE_REGION EXPLORERS_MEDIA_BUCKET EXPLORERS_BACKUP_BUCKET
  EXPLORERS_MEDIA_ACCESS_KEY_ID EXPLORERS_MEDIA_SECRET_ACCESS_KEY
  EXPLORERS_BACKUP_ACCESS_KEY_ID EXPLORERS_BACKUP_SECRET_ACCESS_KEY)

# A bracket expression; in POSIX ERE a backslash inside one is literal.
readonly UNSAFE='[[:space:]"'"'"'`$#\]'

problems=0
problem() { echo "FAIL: production.env: $*" >&2; problems=$((problems + 1)); }

env_value() { sed -n "s/^$1=//p" "$env_file" | tail -n 1; }
env_count() { grep -c "^$1=" "$env_file" || true; }

storage_provider="$(env_value EXPLORERS_STORAGE_PROVIDER)"
provider_count="$(env_count EXPLORERS_STORAGE_PROVIDER)"
storage_required=()
(( provider_count <= 1 )) || problem "EXPLORERS_STORAGE_PROVIDER is set more than once"
case "$storage_provider" in
  "") (( provider_count == 0 )) || problem "EXPLORERS_STORAGE_PROVIDER must be aws or r2"
      storage_required=("${aws_storage[@]}"); inactive=("${r2_storage[@]}") ;;
  aws) storage_required=("${aws_storage[@]}"); inactive=("${r2_storage[@]}") ;;
  r2) storage_required=("${r2_storage[@]}"); inactive=("${aws_storage[@]}") ;;
  *) problem "EXPLORERS_STORAGE_PROVIDER must be aws or r2"; inactive=() ;;
esac
for name in "${inactive[@]}"; do
  (( $(env_count "$name") == 0 )) || problem "$name belongs to the inactive storage provider"
done

if grep -Eq '^[[:space:]]*(export[[:space:]]+)?(EXPLORERS_)?ADMIN_[A-Za-z0-9_]+[[:space:]]*=' "$env_file"; then
  problem "admin configuration must stay outside production.env"
fi

for name in "${REQUIRED[@]}" "${storage_required[@]}"; do
  value="$(env_value "$name")"
  if [[ -z "$value" ]]; then problem "$name is empty or missing"; continue; fi
  (( $(env_count "$name") == 1 )) || problem "$name is set more than once"
  # Every dummy in production.env.example says example/EXAMPLE or is all zeros.
  if [[ "$value" =~ [Ee][Xx][Aa][Mm][Pp][Ll][Ee] || "$value" =~ ^[0.:]+$ ]]; then
    problem "$name still holds the example value"
  fi
  # docker compose reads this file with --env-file: it strips quotes, cuts at
  # ' #', and expands $VAR in unquoted values. A value must survive that unchanged.
  if [[ "$value" =~ $UNSAFE ]]; then
    problem "$name must be one plain value: no whitespace, quotes, \$, # or backslash (docker compose would alter it)"
  fi
done

if [[ "$storage_provider" == r2 ]]; then
  [[ "$(env_value EXPLORERS_STORAGE_ENDPOINT)" =~ ^https://[a-f0-9]{32}\.r2\.cloudflarestorage\.com$ ]] ||
    problem "EXPLORERS_STORAGE_ENDPOINT must be an R2 account HTTPS origin"
  [[ "$(env_value EXPLORERS_STORAGE_REGION)" == auto ]] || problem "EXPLORERS_STORAGE_REGION must be auto for R2"
  for name in EXPLORERS_MEDIA_BUCKET EXPLORERS_BACKUP_BUCKET; do
    [[ "$(env_value "$name")" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || problem "$name must be a valid R2 bucket name"
  done
  [[ "$(env_value EXPLORERS_MEDIA_BUCKET)" != "$(env_value EXPLORERS_BACKUP_BUCKET)" ]] ||
    problem "EXPLORERS_MEDIA_BUCKET and EXPLORERS_BACKUP_BUCKET must differ"
  for scope in MEDIA BACKUP; do
    name="EXPLORERS_${scope}_ACCESS_KEY_ID"
    [[ "$(env_value "$name")" =~ ^[a-f0-9]{32}$ ]] || problem "$name must be a 32-digit R2 access key ID"
    name="EXPLORERS_${scope}_SECRET_ACCESS_KEY"
    [[ "$(env_value "$name")" =~ ^[a-f0-9]{64}$ ]] || problem "$name must be a 64-digit R2 secret access key"
  done
  [[ "$(env_value EXPLORERS_MEDIA_ACCESS_KEY_ID)" != "$(env_value EXPLORERS_BACKUP_ACCESS_KEY_ID)" ]] ||
    problem "EXPLORERS_MEDIA_ACCESS_KEY_ID and EXPLORERS_BACKUP_ACCESS_KEY_ID must differ"
  [[ "$(env_value EXPLORERS_MEDIA_SECRET_ACCESS_KEY)" != "$(env_value EXPLORERS_BACKUP_SECRET_ACCESS_KEY)" ]] ||
    problem "EXPLORERS_MEDIA_SECRET_ACCESS_KEY and EXPLORERS_BACKUP_SECRET_ACCESS_KEY must differ"
fi

# Games search (IGDB) is optional: both blank keeps Games manual-only. Twitch
# issues both as letters and digits; the API ignores anything else.
igdb_id="$(env_value IGDB_CLIENT_ID)"
igdb_secret="$(env_value IGDB_CLIENT_SECRET)"
if [[ -n "$igdb_id" || -n "$igdb_secret" ]]; then
  if [[ -z "$igdb_id" || -z "$igdb_secret" ]]; then
    problem "IGDB_CLIENT_ID and IGDB_CLIENT_SECRET must be set together"
  else
    for name in IGDB_CLIENT_ID IGDB_CLIENT_SECRET; do
      (( $(env_count "$name") == 1 )) || problem "$name is set more than once"
      value="$(env_value "$name")"
      # No {1,512} bound: POSIX ERE caps repetition counts at 255.
      [[ "$value" =~ ^[A-Za-z0-9_-]+$ && ${#value} -le 512 ]] || problem "$name must be letters, digits, _ or -"
    done
  fi
fi

# Places nearby (Google Places) is optional: blank means OpenStreetMap only.
places_key="$(env_value GOOGLE_PLACES_API_KEY)"
if [[ -n "$places_key" ]]; then
  (( $(env_count GOOGLE_PLACES_API_KEY) == 1 )) || problem "GOOGLE_PLACES_API_KEY is set more than once"
  [[ "$places_key" =~ ^[A-Za-z0-9_-]+$ && ${#places_key} -le 512 ]] || problem "GOOGLE_PLACES_API_KEY must be letters, digits, _ or -"
fi

origin="$(env_value EXPLORERS_PUBLIC_ORIGIN)"
[[ "$origin" == "https://$server_name" ]] || problem "EXPLORERS_PUBLIC_ORIGIN must be exactly https://$server_name (no path, no trailing slash)"

instagram_enabled="$(env_value EXPLORERS_INSTAGRAM_LOGIN_ENABLED)"
instagram_mode="$(env_value INSTAGRAM_LOGIN_MODE)"
instagram_id="$(env_value INSTAGRAM_APP_ID)"
instagram_secret="$(env_value INSTAGRAM_APP_SECRET)"
meta_id="$(env_value META_APP_ID)"
meta_secret="$(env_value META_APP_SECRET)"
meta_config_id="$(env_value META_INSTAGRAM_CONFIG_ID)"
instagram_callback="$(env_value INSTAGRAM_REDIRECT_URI)"
claim_pilot="$(env_value EXPLORERS_PROFILE_CLAIMS_PILOT_HANDLE)"
for name in EXPLORERS_INSTAGRAM_LOGIN_ENABLED INSTAGRAM_LOGIN_MODE INSTAGRAM_APP_ID INSTAGRAM_APP_SECRET \
  META_APP_ID META_APP_SECRET META_INSTAGRAM_CONFIG_ID INSTAGRAM_REDIRECT_URI EXPLORERS_PROFILE_CLAIMS_PILOT_HANDLE; do
  (( $(env_count "$name") <= 1 )) || problem "$name is set more than once"
done
if [[ -n "$instagram_enabled" && "$instagram_enabled" != true && "$instagram_enabled" != false ]]; then
  problem "EXPLORERS_INSTAGRAM_LOGIN_ENABLED must be true or false"
fi
if [[ -n "$claim_pilot" && ( ! "$claim_pilot" =~ ^[a-z][a-z0-9-]{2,29}$ || "$claim_pilot" == *--* || "$claim_pilot" == *- ) ]]; then
  problem "EXPLORERS_PROFILE_CLAIMS_PILOT_HANDLE must be one canonical Explorers username"
fi

case "${instagram_mode:-standalone}" in
  standalone)
    if [[ "$instagram_enabled" == true || -n "$instagram_id$instagram_secret$claim_pilot" ]]; then
      [[ "$instagram_id" =~ ^[1-9][0-9]{0,30}$ ]] || problem "INSTAGRAM_APP_ID must be an Instagram app ID"
      [[ "$instagram_secret" =~ ^[A-Za-z0-9._-]+$ && ${#instagram_secret} -le 512 ]] || problem "INSTAGRAM_APP_SECRET must be one plain value"
    fi ;;
  unified)
    [[ "$meta_id" =~ ^[1-9][0-9]{0,30}$ ]] || problem "META_APP_ID must be a Meta app ID"
    [[ "$meta_secret" =~ ^[A-Za-z0-9._-]+$ && ${#meta_secret} -le 512 ]] || problem "META_APP_SECRET must be one plain value"
    [[ "$meta_config_id" =~ ^[1-9][0-9]{0,30}$ ]] || problem "META_INSTAGRAM_CONFIG_ID must be a positive numeric configuration ID" ;;
  *) problem "INSTAGRAM_LOGIN_MODE must be standalone or unified" ;;
esac
if [[ "$instagram_mode" == unified || "$instagram_enabled" == true || -n "$instagram_id$instagram_secret$claim_pilot" ]]; then
  [[ "$instagram_callback" == "https://$server_name/api/explorers/v1/instagram/callback" ]] || problem "INSTAGRAM_REDIRECT_URI must be the canonical Instagram callback"
fi

hosted_seed="$(env_value EXPLORERS_HOSTED_SEED_PROFILE_PILOT_ENABLED)"
hosted_seed_file="$(env_value HOSTED_SEED_PROFILE_PILOT_PASSWORD_FILE_HOST)"
for name in EXPLORERS_HOSTED_SEED_PROFILE_PILOT_ENABLED HOSTED_SEED_PROFILE_PILOT_PASSWORD_FILE_HOST; do
  (( $(env_count "$name") <= 1 )) || problem "$name is set more than once"
done
case "$hosted_seed" in
  true) [[ "$hosted_seed_file" == /opt/explorers/secrets/ops-seed-mcp ]] ||
    problem "HOSTED_SEED_PROFILE_PILOT_PASSWORD_FILE_HOST must be the private hosted seed password file" ;;
  false|"") [[ -z "$hosted_seed_file" ]] ||
    problem "HOSTED_SEED_PROFILE_PILOT_PASSWORD_FILE_HOST is only allowed for an enabled pilot" ;;
  *) problem "EXPLORERS_HOSTED_SEED_PROFILE_PILOT_ENABLED must be true or false" ;;
esac

for name in EXPLORERS_AUTH_SECRET MUSIC_GATE_ATTESTATION_KEY; do
  value="$(env_value "$name")"
  (( ${#value} >= 32 )) || problem "$name must be at least 32 characters"
done

migrator="$(env_value DB_MIGRATOR_USER)"
runtime="$(env_value DB_RUNTIME_USER)"
[[ "$migrator" != "$runtime" ]] || problem "DB_MIGRATOR_USER and DB_RUNTIME_USER must differ"
for name in DB_MIGRATOR_USER DB_RUNTIME_USER; do
  value="$(env_value "$name")"
  [[ "$value" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || problem "$name is not a plain lowercase identifier"
  [[ "$value" != postgres && "$value" != music_runtime ]] || problem "$name may not be postgres or music_runtime"
done

for name in DB_MIGRATOR_PASSWORD_FILE_HOST DB_RUNTIME_PASSWORD_FILE_HOST; do
  [[ "$(env_value "$name")" =~ ^/[A-Za-z0-9._/-]+$ ]] || problem "$name must be an absolute host path"
done

# platform-backup.mjs's assertAgeRecipient: a public key, never an identity.
[[ "$(env_value EXPLORERS_BACKUP_AGE_RECIPIENT)" =~ ^age1[0-9a-z]{58}$ ]] \
  || problem "EXPLORERS_BACKUP_AGE_RECIPIENT must be the age PUBLIC key (age1 + 58 characters); every deploy after the first refuses without it"
[[ "$(env_value EXPLORERS_TRUSTED_PROXY_IP)" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] \
  || problem "EXPLORERS_TRUSTED_PROXY_IP must be one IPv4 address"

if (( problems > 0 )); then
  echo "production.env: $problems problem(s)" >&2
  exit 1
fi
echo "production.env: every rule passes"
