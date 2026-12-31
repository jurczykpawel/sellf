#!/usr/bin/env bash
#
# Sellf Self-Upgrade Script
# Called by POST /api/v1/system/upgrade as a detached process.
# Writes progress to <runtime dir>/sellf-upgrade-{TOKEN}.json for the frontend
# to poll (runtime dir prefers /run/sellf, falls back to /tmp — see below).
#
# Usage: upgrade.sh <TOKEN> [INSTALL_DIR]
#   TOKEN       - UUID for progress tracking
#   INSTALL_DIR - optional, defaults to auto-detection
#
# Environment:
#   GITHUB_REPO - owner/repo (default: jurczykpawel/sellf)
#   PM2_NAME    - PM2 process name (default: auto-detect)
#
# Only a release whose manifest carries a valid signature from the key
# embedded below, and whose version is not older than the installed one, is
# installed. There is no switch that relaxes either check.

set -euo pipefail

# Version 1 is the unversioned updater shipped through 2026.10.6.
UPDATER_VERSION=2
# CI emits a legacy manifest only while version-1 updaters are supported.
MIN_UPDATER_VERSION=2
# sellf-upgrade-stage2:1

# Parse the main body before executing. Stage 2 runs from the private extraction;
# the installed script is replaced atomically so its open inode is preserved.
# A function alone cannot protect the reader's offset after main() returns.
main() {

# Ensure PM2 can locate its socket regardless of how this script was spawned.
# When called from Node.js (detached child_process), $HOME may be unset or
# wrong, causing PM2 to use /etc/.pm2 instead of /root/.pm2.
export HOME="${HOME:-/root}"
export PM2_HOME="${PM2_HOME:-${HOME}/.pm2}"

# ===== ARGUMENTS =====
TOKEN="${1:?Usage: upgrade.sh <TOKEN> [INSTALL_DIR]}"
INSTALL_DIR="${2:-}"
GITHUB_REPO="${GITHUB_REPO:-jurczykpawel/sellf}"

# ===== RELEASE SIGNING KEY =====
# Ed25519 public key whose private half signs every release's
# sellf-build.manifest in CI (.github/workflows/build-release.yml,
# secret RELEASE_SIGNING_KEY). The key the check uses is the one embedded in
# the script that is ALREADY INSTALLED and running — never one taken from
# the downloaded archive, which is untrusted until verified. A new key only
# reaches a server inside a release signed by the previous key.
# Mirror for auditing: scripts/release-signing-key.pub.pem (kept identical by
# tests/unit/scripts/upgrade-archive-validation.test.ts).
# release-signing-key:start
RELEASE_SIGNING_PUBKEY=$(cat <<'PEM'
-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA02w9x0hle3SJILFgdRo5vqykMVohu4XRQw4F9awhsuc=
-----END PUBLIC KEY-----
PEM
)
# release-signing-key:end

MANUAL_RETURN=false
if [ "$TOKEN" = --restore-database ]; then
  MANUAL_RETURN=true
  TOKEN=$(node -p "require('crypto').randomUUID()")
fi

# Validate TOKEN is a UUID (prevent injection via filename)
if ! [[ "$TOKEN" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]; then
  echo "ERROR: Invalid token format" >&2
  exit 1
fi

# Prefer a private, root-owned runtime dir over bare /tmp: /tmp is world-
# writable, so a local user could pre-create a file at a predictable
# /tmp/sellf-upgrade-<token/instance> path ahead of time (classic /tmp
# race). /run is only writable by root by default, so if we're running as
# root (this script already assumes that — see HOME/PM2_HOME below) a
# non-root local user cannot create anything under it at all. Root without a
# writable /run uses /tmp. Another user gets a 0700 directory in the home of
# the account database (not $HOME, which the panel and its launcher may set
# differently), so no other account can prepare these paths.
# Mirrors admin-panel/src/lib/system/upgrade-paths.ts (same resolution,
# independently computed in bash — both sides agree without passing state).
# runtime-dir:start — extracted verbatim by tests/unit/scripts/upgrade-runtime-dir.test.ts
# Only attempt /run/sellf as root: `mkdir -p` is a no-op success if the dir
# already exists regardless of owner, so a non-root run could otherwise
# "succeed" against a 0700 dir a previous root-owned run left behind and
# then fail on every read/write inside it (mirrors upgrade-paths.ts).
if [ "$(id -u)" = "0" ]; then
  RUNTIME_DIR="/tmp"
  if mkdir -p -m 700 /run/sellf 2>/dev/null; then RUNTIME_DIR="/run/sellf"; fi
else
  RUNTIME_DIR="$(unset HOME; echo ~)/.sellf-upgrade"
  if ! mkdir -p -m 700 "$RUNTIME_DIR" || [ -L "$RUNTIME_DIR" ] || [ ! -O "$RUNTIME_DIR" ] || ! chmod 700 "$RUNTIME_DIR"; then
    echo "ERROR: Cannot prepare the private updater directory $RUNTIME_DIR" >&2
    exit 1
  fi
fi
# runtime-dir:end

PROGRESS_FILE="${RUNTIME_DIR}/sellf-upgrade-${TOKEN}.json"
LOG_FILE="${RUNTIME_DIR}/sellf-upgrade-${TOKEN}.log"

# Restrict file permissions — progress/log files contain system info. Stage 2
# receives the paths of stage 1 and must not leave empty files here.
if [ "${3:-}" != "--apply-verified" ]; then
  touch "$PROGRESS_FILE" "$LOG_FILE"
  chmod 600 "$PROGRESS_FILE" "$LOG_FILE"
fi

# ===== HELPERS =====

# Write progress JSON safely using printf to avoid injection via message
write_progress() {
  local step="$1" progress="$2" message="$3" warning=""
  if [ "${4:-}" = pm2_save_failed ]; then warning=',"code":"pm2_save_failed"'; fi
  if [ "$step" = done ] && [[ "${DB_EXPORT_STATE:-}" =~ ^[0-9A-Z]{5}$ ]]; then
    warning=',"code":"'${4:-database_backup_skipped}'","details":{"cause":"'$DB_EXPORT_STATE'"}'
  fi
  # Escape double quotes and backslashes in message for valid JSON
  local safe_msg
  safe_msg=$(printf '%s' "$message" | sed 's/\\/\\\\/g; s/"/\\"/g')
  printf '{"step":"%s","progress":%d,"message":"%s","timestamp":"%s"%s}\n' \
    "$step" "$progress" "$safe_msg" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$warning" > "$PROGRESS_FILE"
}

write_error() {
  local message="$1" rollback="${2:-false}"
  local safe_msg
  safe_msg=$(printf '%s' "$message" | sed 's/\\/\\\\/g; s/"/\\"/g')
  printf '{"step":"failed","progress":-1,"message":"%s","rollback":%s,"timestamp":"%s"}\n' \
    "$safe_msg" "$rollback" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$PROGRESS_FILE"
}

log() {
  echo "[$(date -u +%H:%M:%S)] $*" >> "$LOG_FILE"
}

# json_string <value> [max characters, default 300]: JSON string for progress
# files, control characters dropped.
json_string() {
  local value
  value=$(printf '%s' "$1" | tr -d '\000-\037' | cut -c1-"${2:-300}" | sed 's/\\/\\\\/g; s/"/\\"/g')
  printf '"%s"' "$value"
}

# write_failure <code> <message> [<detail key> <detail value>]...
# The panel localizes known codes from the details and shows the message otherwise.
# http_status is written as a number, other details as strings. A "rollback"
# detail (any value) marks that the previous code was restored.
write_failure() {
  local code="$1" message="$2" details="" rollback=false key value
  shift 2
  while [ "$#" -ge 2 ]; do
    key="$1" value="$2"
    shift 2
    if [ "$key" = rollback ]; then rollback=true; continue; fi
    [ -n "$value" ] || continue
    if [ "$key" = http_status ] && [[ "$value" =~ ^[0-9]{3}$ ]]; then
      details="${details:+$details,}\"$key\":$value"
    else
      details="${details:+$details,}\"$key\":$(json_string "$value")"
    fi
  done
  printf '{"step":"failed","progress":-1,"code":"%s","message":%s,"details":{%s},"rollback":%s,"timestamp":"%s"}\n' \
    "$code" "$(json_string "$message" 2000)" "$details" "$rollback" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$PROGRESS_FILE"
}

# installed-version:start — extracted verbatim by tests/unit/scripts/upgrade-archive-validation.test.ts
# The installed version comes from version.txt (written by the release build
# and copied on every install/upgrade), falling back to package.json. Prints
# nothing when neither holds a CalVer version.
read_installed_version() {
  local version=""
  if [ -f "$INSTALL_DIR/version.txt" ]; then
    version=$(head -n 1 "$INSTALL_DIR/version.txt" | tr -d '[:space:]')
  fi
  if ! [[ "$version" =~ ^v?[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}(-rc\.[1-9][0-9]{0,8})?$ ]] && [ -f "$INSTALL_DIR/package.json" ]; then
    version=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1])).get('version',''))" "$INSTALL_DIR/package.json" 2>/dev/null | tr -d '[:space:]' || true)
  fi
  if [[ "$version" =~ ^v?[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}(-rc\.[1-9][0-9]{0,8})?$ ]]; then
    printf '%s\n' "$version"
  fi
}
# installed-version:end

# failure-report:start — extracted verbatim by tests/unit/scripts/upgrade-archive-validation.test.ts
# fail_unchanged <code> <message> [<detail key> <detail value>]...
# Stops an attempt before file or database changes. A "note" detail is appended
# to the message after the unchanged-version sentence; "app_stopped 1" says PM2
# does not confirm the application runs instead of promising the shop still runs.
fail_unchanged() {
  local code="$1" message="$2" installed note="" app_stopped="" key value
  local -a details=()
  shift 2
  while [ "$#" -ge 2 ]; do
    key="$1" value="$2"
    shift 2
    case "$key" in
      note) note="$value" ;;
      app_stopped) app_stopped="$value" ;;
      *) details+=("$key" "$value") ;;
    esac
  done
  installed=$(read_installed_version)
  if [ -n "$app_stopped" ]; then
    message="$message Files and the database were not changed${installed:+ (version ${installed#v} is still installed)}, but PM2 does not confirm that the application is running."
  elif [ -e "$INSTALL_DIR/.sellf-swap" ]; then
    message="$message An interrupted update or database return is not finished, so the shop may be stopped. Run the same command or update again to finish it."
  elif [ -n "$installed" ]; then
    message="$message Nothing was changed; the shop is still running version ${installed#v}."
  else
    message="$message Nothing was changed; the shop is still running the version installed before this attempt."
  fi
  message="$message${note:+ $note}"
  [ "${ECHO_FAILURE:-false}" != true ] || echo "$message" >&2 || true
  log "ERROR: $message"
  write_failure "$code" "$message" installed_version "${installed#v}" ${details[@]+"${details[@]}"}
  rm -rf "${TMP_DIR:-}"
  exit 1
}
# failure-report:end

# Stage 2 is this same script, executed FROM the verified private extraction.
# All context is passed as argv; no downloaded shell state is sourced. Descriptor
# 200 survives exec, keeping the original instance lock held across both stages.
if [ "${3:-}" = "--apply-verified" ]; then
  TMP_DIR="${4:?Missing verified extraction}"
  TAG_NAME="${5:?Missing release tag}"
  PM2_BIN="${6:?Missing PM2 executable}"
  PM2_NAME="${7:?Missing PM2 name}"
  PROGRESS_FILE="${8:?Missing progress path}"
  LOG_FILE="${9:?Missing log path}"
  LOCK_FILE="${10:?Missing lock path}"
  EXTRACT_DIR="$TMP_DIR/extracted"
  if ! flock -n 200; then
    write_error "Missing inherited updater lock — stage 2 cannot run independently"
    exit 1
  fi
  trap 'rm -rf "$TMP_DIR"; rm -f "$LOCK_FILE"' EXIT
  log "Inherited updater lock; running downloaded stage 2"
else

# ===== EXECUTABLE PREFLIGHT =====
# Resolve once before any download or installation changes. systemd services
# may omit the Bun/npm global bin directories from their minimal PATH.
resolve_pm2() {
  local candidate node_path global_dir
  candidate=$(command -v pm2 || true)
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    printf '%s\n' "$candidate"
    return
  fi
  node_path=$(command -v node || true)
  for candidate in "$HOME/.bun/bin/pm2" /usr/local/bin/pm2 /usr/bin/pm2 \
    "${node_path:+$(dirname "$node_path")/pm2}"; do
    if [ -n "$candidate" ] && [ -f "$candidate" ] && [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return
    fi
  done
  if command -v npm >/dev/null 2>&1; then
    # npm 9+ removed `npm bin`; prefix/bin is its Unix global bin directory.
    global_dir=$(npm prefix -g 2>/dev/null || true)
    candidate="${global_dir}/bin/pm2"
    if [ -n "$global_dir" ] && [ -f "$candidate" ] && [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return
    fi
  fi
  if command -v bun >/dev/null 2>&1; then
    global_dir=$(bun pm bin -g 2>/dev/null || true)
    candidate="${global_dir}/pm2"
    if [ -n "$global_dir" ] && [ -f "$candidate" ] && [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return
    fi
  fi
  return 1
}

PM2_BIN=$(resolve_pm2) || {
  write_error "PM2 executable not found. Install PM2 or fix the server PATH before upgrading."
  log "ERROR: PM2 executable not found; installation unchanged"
  exit 1
}
log "PM2_BIN: $PM2_BIN"

# PM2's JS executable uses /usr/bin/env node, including when installed by Bun.
# Bun itself is only an optional discovery tool; no later step requires it.
NODE_BIN=$(command -v node || true)
if [ -z "$NODE_BIN" ]; then
  for candidate in "$HOME/.bun/bin/node" /usr/local/bin/node /usr/bin/node; do
    if [ -f "$candidate" ] && [ -x "$candidate" ]; then NODE_BIN="$candidate"; break; fi
  done
fi
if [ -z "$NODE_BIN" ] || ! "$NODE_BIN" --version >/dev/null 2>&1; then
  write_error "Node executable not found or unusable. Install Node before upgrading."
  log "ERROR: Node executable not found or unusable; installation unchanged"
  exit 1
fi
export PATH="$(dirname "$NODE_BIN"):${PATH:-/usr/local/bin:/usr/bin:/bin}"
if ! "$PM2_BIN" --version >> "$LOG_FILE" 2>&1; then
  write_error "PM2 executable could not run. Check the upgrade log before retrying."
  log "ERROR: PM2 executable could not run; installation unchanged"
  exit 1
fi

# ===== AUTO-DETECT INSTALL DIR =====

if [ -z "$INSTALL_DIR" ]; then
  # Derive from script location first (most reliable when called from standalone).
  # Script lives at <install>/.next/standalone/admin-panel/scripts/upgrade.sh
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  DERIVED_DIR="$(cd "$SCRIPT_DIR/../../../.." && pwd 2>/dev/null)" || true
  if [ -d "${DERIVED_DIR}/.next/standalone" ]; then
    INSTALL_DIR="$DERIVED_DIR"
  fi
fi

if [ -z "$INSTALL_DIR" ]; then
  for candidate in /opt/stacks/sellf /root/sellf; do
    if [ -d "$candidate/.next/standalone" ]; then
      INSTALL_DIR="$candidate"
      break
    fi
  done
  # Check sellf-* variants separately with safe glob
  if [ -z "$INSTALL_DIR" ]; then
    for candidate in /opt/stacks/sellf-*/; do
      if [ -d "${candidate}.next/standalone" ]; then
        INSTALL_DIR="${candidate%/}"
        break
      fi
    done
  fi
fi

if [ -z "$INSTALL_DIR" ] || [ ! -d "$INSTALL_DIR" ]; then
  write_error "Could not find Sellf installation directory"
  exit 1
fi

log "Install dir: $INSTALL_DIR"

# ===== LOCK (per-instance, atomic via flock) =====
# Lock is keyed on the stack name (parent of admin-panel dir) so concurrent
# upgrades of different instances are allowed (sellf-tsa vs sellf-demo),
# but two upgrades of the same instance are blocked.
# INSTALL_DIR = /opt/stacks/sellf-tsa/admin-panel → parent = sellf-tsa

INSTANCE_NAME=$(basename "$(dirname "$INSTALL_DIR")")
LOCK_FILE="${RUNTIME_DIR}/sellf-upgrade-${INSTANCE_NAME}.lock"

cleanup_lock() {
  rm -f "$LOCK_FILE"
}
exec 200>"$LOCK_FILE"
if ! flock -n 200; then
  fail_unchanged upgrade_running "Another update of ${INSTANCE_NAME} is already running." \
    note "Wait for it to finish, then check again."
fi
trap cleanup_lock EXIT

# ===== AUTO-DETECT PM2 NAME =====

PM2_NAME="${PM2_NAME:-}"
if [ -z "$PM2_NAME" ]; then
  # Primary: PM2 name matches the stack dir basename by convention.
  # e.g. /opt/stacks/sellf-tsa/admin-panel → parent = sellf-tsa → PM2 name = sellf-tsa
  BASENAME_NAME=$(basename "$(dirname "$INSTALL_DIR")")
  if "$PM2_BIN" describe "$BASENAME_NAME" &>/dev/null; then
    PM2_NAME="$BASENAME_NAME"
  fi
fi

if [ -z "$PM2_NAME" ]; then
  PM2_NAME="sellf"
  log "WARNING: Could not auto-detect PM2 name, using default: $PM2_NAME"
fi

log "PM2 name: $PM2_NAME"

if [ "$MANUAL_RETURN" = true ]; then
  TMP_DIR=$(mktemp -d)
  EXTRACT_DIR="$INSTALL_DIR"
  # Interrupted between the two renames of supabase/: the backup holds the same return files.
  [ -d "$INSTALL_DIR/supabase" ] || [ ! -e "$INSTALL_DIR/.sellf-swap" ] || EXTRACT_DIR="$INSTALL_DIR/.backup"
  trap 'rm -rf "$TMP_DIR"; cleanup_lock' EXIT
else
# ===== STEP 1: GET LATEST RELEASE INFO =====

write_progress "checking" 5 "Checking latest release..."
log "Looking up the latest release on github.com..."

TMP_DIR=$(mktemp -d)
chmod 700 "$TMP_DIR"
trap 'rm -rf "$TMP_DIR"; cleanup_lock' EXIT
ARCHIVE="$TMP_DIR/sellf-build.tar.gz"
MANIFEST_FILE="$TMP_DIR/sellf-build.manifest"
SIGNATURE_FILE="$TMP_DIR/sellf-build.manifest.sig"

# github-release:start
# Only github.com pages and release files are used. api.github.com allows 60
# requests per hour per address, and servers behind a shared NAT exhaust it.
if ! [[ "$GITHUB_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  fail_unchanged release_lookup_invalid "GITHUB_REPO must look like owner/repository."
fi
GITHUB_BASE="https://github.com/${GITHUB_REPO}"
GITHUB_HEADERS="$TMP_DIR/github-headers"

# github_get <url> <output file> <max seconds> [follow] [limit in KB, default 64]
# The limit applies to the bytes written, whatever length the server declares.
# Sets GITHUB_STATUS (000 = no complete response) and GITHUB_LOCATION.
github_get() {
  local result rc=0
  : > "$GITHUB_HEADERS"
  GITHUB_LIMIT_KB="${5:-64}"
  result=$(ulimit -f "$GITHUB_LIMIT_KB" && curl -sS ${4:+-L --proto-redir =https} --max-time "$3" -D "$GITHUB_HEADERS" -o "$2" \
    -w '%{http_code} %{redirect_url}' "$1" 2>>"$LOG_FILE") || rc=$?
  GITHUB_STATUS="${result%% *}"
  GITHUB_LOCATION="${result#* }"
  [[ "$GITHUB_STATUS" =~ ^[0-9]{3}$ ]] || GITHUB_STATUS=000
  # An interrupted transfer can follow a 200 status line.
  if [ "$rc" -ne 0 ] && [[ "$GITHUB_STATUS" == 2?? ]]; then GITHUB_STATUS=000; fi
  log "GET $1 -> HTTP $GITHUB_STATUS"
  # 153: stopped by SIGXFSZ; 23: curl could not write (the signal is ignored).
  if [ "$rc" -eq 153 ] || [ "$rc" -eq 23 ]; then
    fail_unchanged release_lookup_invalid "The download from $1 is larger than ${GITHUB_LIMIT_KB} KB or could not be written."
  fi
  [[ "$GITHUB_STATUS" == 2?? ]]
}

# Last value of a response header, case-insensitive.
github_header() {
  tr -d '\r' < "$GITHUB_HEADERS" | grep -i "^$1:" | tail -n 1 | cut -d: -f2- \
    | sed 's/^[[:space:]]*//; s/[[:space:]]*$//' || true
}

# The "message" field of a JSON error body, if there is one.
github_json_message() {
  [ -s "$1" ] || return 0
  if command -v jq >/dev/null 2>&1; then
    jq -r 'if type == "object" and (.message | type) == "string" then .message else empty end' < "$1" 2>/dev/null \
      | tr -d '\000-\037' | cut -c1-200 || true
  elif command -v python3 >/dev/null 2>&1; then
    python3 -I -c 'import json,sys
try:
    m = json.load(open(sys.argv[1])).get("message")
    print(m if isinstance(m, str) else "")
except Exception:
    pass' "$1" 2>/dev/null | tr -d '\000-\037' | cut -c1-200 || true
  fi
}

utc_time() {
  date -u -d "@$1" "$2" 2>/dev/null || date -u -r "$1" "$2" 2>/dev/null || true
}

# github_stop <what was requested> <asset name or empty> <response body file>
github_stop() {
  local what="$1" asset="$2" body="$3" code message github_message retry_after reset retry_epoch="" retry_at="" note=""
  github_message=$(github_json_message "$body")
  retry_after=$(github_header retry-after)
  reset=$(github_header x-ratelimit-reset)
  if [[ "$retry_after" =~ ^[0-9]{1,6}$ ]]; then
    retry_epoch=$(( $(date -u +%s) + 10#$retry_after ))
  elif [[ "$reset" =~ ^[0-9]{9,11}$ ]]; then
    retry_epoch="$reset"
  fi
  if [ -n "$retry_epoch" ]; then
    retry_at=$(utc_time "$retry_epoch" +%Y-%m-%dT%H:%M:%SZ)
    note="Try again after $(utc_time "$retry_epoch" '+%Y-%m-%d %H:%M') UTC."
  fi
  case "$GITHUB_STATUS" in
    000)
      code=github_unreachable
      message="Could not connect to GitHub to download ${what}${asset:+ $asset} (network error or timeout)." ;;
    404)
      code=release_asset_missing
      message="Release ${TAG_NAME} on GitHub does not contain ${what} ${asset} (HTTP 404)." ;;
    *)
      code=github_http
      message="GitHub refused to send ${what}${asset:+ $asset}: HTTP ${GITHUB_STATUS}${github_message:+ ($github_message)}." ;;
  esac
  if [ -z "$note" ] && [ "$code" != release_asset_missing ]; then note="Try again in a few minutes."; fi
  local status_detail="$GITHUB_STATUS"
  [ "$status_detail" != 000 ] || status_detail=""
  fail_unchanged "$code" "$message" http_status "$status_detail" github_message "$github_message" \
    retry_at "$retry_at" asset "$asset" note "$note"
}

# github.com answers /releases/latest with a redirect to the tag page.
TAG_NAME=""
github_get "$GITHUB_BASE/releases/latest" "$TMP_DIR/latest-response" 30 "" 1024 || true
case "$GITHUB_STATUS" in
  301|302|303|307|308) ;;
  2??|404)
    fail_unchanged release_lookup_invalid "GitHub did not report a published release for ${GITHUB_REPO}." \
      http_status "$GITHUB_STATUS" note "Try again in a few minutes." ;;
  *) github_stop "the latest release information" "" "$TMP_DIR/latest-response" ;;
esac
TAG_PREFIX="${GITHUB_BASE}/releases/tag/"
if [[ "$GITHUB_LOCATION" == "$TAG_PREFIX"* ]]; then TAG_NAME="${GITHUB_LOCATION#"$TAG_PREFIX"}"; fi
if ! [[ "$TAG_NAME" =~ ^v?[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}$ ]]; then
  fail_unchanged release_lookup_invalid "GitHub reported an unexpected latest release address." \
    note "Try again in a few minutes."
fi
RELEASE_DOWNLOAD="${GITHUB_BASE}/releases/download/${TAG_NAME}"
log "Latest release: $TAG_NAME"

# ===== STEP 2: DOWNLOAD =====
# The small signed manifest is fetched and checked first; the archive is
# only downloaded once the manifest is verified and its version accepted.

write_progress "downloading" 10 "Downloading ${TAG_NAME} manifest..."

# Keep the two-line legacy asset for 10.6; new bootstraps prefer the signed
# extended manifest. A release with only one v2 file never falls back.
MANIFEST_V2=true
if github_get "$RELEASE_DOWNLOAD/sellf-build.v2.manifest" "$MANIFEST_FILE" 30 follow; then
  github_get "$RELEASE_DOWNLOAD/sellf-build.v2.manifest.sig" "$SIGNATURE_FILE" 30 follow \
    || github_stop "the release signature" sellf-build.v2.manifest.sig "$SIGNATURE_FILE"
elif [ "$GITHUB_STATUS" = 404 ]; then
  if github_get "$RELEASE_DOWNLOAD/sellf-build.v2.manifest.sig" "$SIGNATURE_FILE" 30 follow; then
    GITHUB_STATUS=404
    github_stop "the release manifest" sellf-build.v2.manifest /dev/null
  elif [ "$GITHUB_STATUS" != 404 ]; then
    github_stop "the release signature" sellf-build.v2.manifest.sig "$SIGNATURE_FILE"
  fi
  MANIFEST_V2=false
  github_get "$RELEASE_DOWNLOAD/sellf-build.manifest" "$MANIFEST_FILE" 30 follow \
    || github_stop "the release manifest" sellf-build.manifest "$MANIFEST_FILE"
  github_get "$RELEASE_DOWNLOAD/sellf-build.manifest.sig" "$SIGNATURE_FILE" 30 follow \
    || github_stop "the release signature" sellf-build.manifest.sig "$SIGNATURE_FILE"
else
  github_stop "the release manifest" sellf-build.v2.manifest "$MANIFEST_FILE"
fi
# github-release:end

# ===== STEP 3: VERIFY MANIFEST & VERSION =====

write_progress "checking" 12 "Verifying release signature..."
log "Verifying signature..."

# signature-verification:start — extracted verbatim by tests/unit/scripts/upgrade-archive-validation.test.ts
# The manifest is signed in CI with the release signing key; checking it
# against RELEASE_SIGNING_PUBKEY (embedded in this installed script) proves
# the release was built by the project's CI. The manifest then binds the
# signature to the release version (version-check) and to the archive
# (checksum-validation). A release without a valid signature is never installed.
if [ ! -s "$SIGNATURE_FILE" ]; then
  fail_unchanged signature_invalid "Release signature missing — refusing to install."
fi

if [[ "$RELEASE_SIGNING_PUBKEY" == *REPLACE_WITH_RELEASE_SIGNING_PUBLIC_KEY* ]]; then
  fail_unchanged updater_misconfigured "Release signing public key is not configured in this upgrade script — cannot verify the release."
fi

PUBKEY_FILE="$TMP_DIR/release-signing-key.pub.pem"
printf '%s\n' "$RELEASE_SIGNING_PUBKEY" > "$PUBKEY_FILE"

PUBKEY_TEXT=""
if command -v openssl >/dev/null 2>&1; then
  PUBKEY_TEXT=$(openssl pkey -pubin -in "$PUBKEY_FILE" -noout -text 2>/dev/null || true)
fi
if [[ "$PUBKEY_TEXT" != *ED25519* ]]; then
  fail_unchanged openssl_unsupported "openssl on this server cannot verify Ed25519 signatures (OpenSSL 1.1.1 or newer is required) — refusing to install."
fi

if ! openssl pkeyutl -verify -pubin -inkey "$PUBKEY_FILE" -rawin \
    -in "$MANIFEST_FILE" -sigfile "$SIGNATURE_FILE" >/dev/null 2>&1; then
  fail_unchanged signature_invalid "Release signature is not valid for the published manifest — refusing to install."
fi

log "Signature OK (release signing key)"
# signature-verification:end

# manifest-parse:start — extracted verbatim by tests/unit/scripts/upgrade-archive-validation.test.ts
# Legacy: two lines. V2: the same lines plus min_updater_version=<integer>.
# Unknown, duplicate and reordered fields are rejected, even when signed.
MANIFEST_VERSION=""
EXPECTED_SHA=""
REQUIRED_UPDATER_VERSION=1
MANIFEST_LINES=0
while IFS= read -r manifest_line || [ -n "$manifest_line" ]; do
  MANIFEST_LINES=$((MANIFEST_LINES + 1))
  case "$MANIFEST_LINES" in
    1) if [[ "$manifest_line" == version=* ]]; then MANIFEST_VERSION="${manifest_line#version=}"; fi ;;
    2) if [[ "$manifest_line" == sha256=* ]]; then EXPECTED_SHA="${manifest_line#sha256=}"; fi ;;
    3) REQUIRED_UPDATER_VERSION="${manifest_line#min_updater_version=}"
       [[ "$manifest_line" == min_updater_version=* ]] || REQUIRED_UPDATER_VERSION="invalid" ;;
  esac
done < "$MANIFEST_FILE"

EXPECTED_MANIFEST_LINES=2
if [ "${MANIFEST_V2:-false}" = true ]; then EXPECTED_MANIFEST_LINES=3; fi
if [ "$MANIFEST_LINES" -ne "$EXPECTED_MANIFEST_LINES" ] \
    || ! [[ "$REQUIRED_UPDATER_VERSION" =~ ^[1-9][0-9]{0,8}$ ]] \
    || ! [[ "$MANIFEST_VERSION" =~ ^[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}$ ]] \
    || ! [[ "$EXPECTED_SHA" =~ ^[0-9a-f]{64}$ ]]; then
  fail_unchanged manifest_invalid "Malformed release manifest — refusing to install."
fi

if [ "$MANIFEST_VERSION" != "${TAG_NAME#v}" ]; then
  fail_unchanged manifest_invalid "Signed release version ${MANIFEST_VERSION} does not match the release tag ${TAG_NAME} — refusing to install."
fi
# An old bootstrap must refuse BEFORE downloading/executing any release code.
if [ "$REQUIRED_UPDATER_VERSION" -gt "${UPDATER_VERSION:-1}" ]; then
  fail_unchanged updater_too_old "This release requires updater $REQUIRED_UPDATER_VERSION (installed: ${UPDATER_VERSION:-1}). Update Sellf through Stackpilot: ./local/deploy.sh sellf --ssh=<server> --update."
fi
# manifest-parse:end

# version-check:start — extracted verbatim by tests/unit/scripts/upgrade-archive-validation.test.ts
# Versions are CalVer YYYY.M.patch, compared field by field as numbers
# (2026.10.0 > 2026.9.10). Older than installed: refused. Equal: reinstalled
# through the normal install path (the admin UI's "Reinstall"); every check
# above and below still applies.
INSTALLED_VERSION=$(read_installed_version)
if [ -z "$INSTALLED_VERSION" ]; then
  fail_unchanged installed_version_unknown "Could not determine the installed version (version.txt / package.json in ${INSTALL_DIR}) — refusing to install."
fi

# Prints -1, 0 or 1 for $1 <, =, > $2; an installed RC precedes stable.
compare_calver() {
  local -a a b
  local i
  local av="${1#v}" bv="${2#v}" ar br
  ar="${av#*-rc.}"; br="${bv#*-rc.}"
  IFS=. read -r -a a <<< "${av%%-rc.*}"
  IFS=. read -r -a b <<< "${bv%%-rc.*}"
  for i in 0 1 2; do
    if (( 10#${a[i]} < 10#${b[i]} )); then echo -1; return; fi
    if (( 10#${a[i]} > 10#${b[i]} )); then echo 1; return; fi
  done
  if [[ "$av" == *-rc.* ]] && [[ "$bv" != *-rc.* ]]; then echo -1; return; fi
  if [[ "$av" != *-rc.* ]] && [[ "$bv" == *-rc.* ]]; then echo 1; return; fi
  if [[ "$av" == *-rc.* ]]; then
    if (( 10#$ar < 10#$br )); then echo -1; return; fi
    if (( 10#$ar > 10#$br )); then echo 1; return; fi
  fi
  echo 0
}

case "$(compare_calver "$MANIFEST_VERSION" "$INSTALLED_VERSION")" in
  -1)
    fail_unchanged release_older "Release ${MANIFEST_VERSION} is older than the installed version ${INSTALLED_VERSION} — refusing to install."
    ;;
  0)
    log "Release ${MANIFEST_VERSION} is already installed; reinstalling"
    ;;
  *)
    log "Version OK: ${INSTALLED_VERSION} -> ${MANIFEST_VERSION}"
    ;;
esac
# version-check:end

# ===== STEP 4: DOWNLOAD, VALIDATE & EXTRACT ARCHIVE =====

write_progress "downloading" 15 "Downloading ${TAG_NAME}..."
log "Downloading archive..."

github_get "$RELEASE_DOWNLOAD/sellf-build.tar.gz" "$ARCHIVE" 120 follow 1048576 \
  || github_stop "the release archive" sellf-build.tar.gz /dev/null

log "Download complete: $(du -h "$ARCHIVE" | cut -f1)"

write_progress "extracting" 25 "Verifying archive integrity..."
log "Verifying checksum..."

# checksum-validation:start — extracted verbatim by tests/unit/scripts/upgrade-archive-validation.test.ts
# EXPECTED_SHA comes from the signed manifest (manifest-parse).
ACTUAL_SHA=$(sha256sum "$ARCHIVE" | awk '{print $1}')
if [ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]; then
  fail_unchanged checksum_mismatch "Security: checksum mismatch — downloaded archive does not match the signed manifest."
fi

log "Checksum OK: $ACTUAL_SHA"
# checksum-validation:end

# tar-validation:start — extracted verbatim by tests/unit/scripts/upgrade-archive-validation.test.ts
# Security: validate every archive entry BEFORE extraction. Reject anything
# that isn't a plain file or directory (symlinks, hardlinks, device nodes,
# FIFOs — `tar -tzvf`'s leading type character) and any path that is
# absolute or attempts to traverse outside the extraction root. A check
# performed after `tar -xzf` has already run is too late: the write already
# happened.
write_progress "extracting" 28 "Validating archive contents..."
log "Validating archive entries..."

if ! TAR_TZVF_OUTPUT=$(tar -tzvf "$ARCHIVE" 2>/dev/null); then
  fail_unchanged archive_invalid "Security: unable to read archive contents."
fi
if [ -z "$TAR_TZVF_OUTPUT" ]; then
  fail_unchanged archive_invalid "Security: archive contains no entries."
fi

while IFS= read -r tar_line; do
  entry_type="${tar_line:0:1}"
  case "$entry_type" in
    -|d) ;; # regular file / directory — OK
    *)
      fail_unchanged archive_invalid "Security: archive contains a non-regular entry (type '${entry_type}')."
      ;;
  esac
done <<< "$TAR_TZVF_OUTPUT"

if ! TAR_TZF_OUTPUT=$(tar -tzf "$ARCHIVE" 2>/dev/null); then
  fail_unchanged archive_invalid "Security: unable to read archive contents."
fi
if [ -z "$TAR_TZF_OUTPUT" ]; then
  fail_unchanged archive_invalid "Security: archive contains no entries."
fi

while IFS= read -r entry_path; do
  case "$entry_path" in
    /*|*/../*|../*|..|*/..)
      fail_unchanged archive_invalid "Security: archive contains an unsafe path (${entry_path})."
      ;;
  esac
done <<< "$TAR_TZF_OUTPUT"
# tar-validation:end

log "Archive entries validated OK"

write_progress "extracting" 30 "Extracting archive..."
log "Extracting..."

EXTRACT_DIR="$TMP_DIR/extracted"
mkdir -p "$EXTRACT_DIR"
tar -xzf "$ARCHIVE" -C "$EXTRACT_DIR" >> "$LOG_FILE" 2>&1 || {
  fail_unchanged archive_invalid "Failed to extract archive."
}

# Validate archive structure
if [ ! -d "$EXTRACT_DIR/.next/standalone" ]; then
  fail_unchanged archive_invalid "Invalid archive: missing .next/standalone/."
fi

log "Archive validated OK"

# Only verified regular files can reach this point (signature, checksum and
# archive validation above). Old packages lack the stage-2 protocol marker;
# reinstalling those packages retains this installed script's apply logic.
DOWNLOADED_UPDATER="$EXTRACT_DIR/scripts/upgrade.sh"
if [ -f "$DOWNLOADED_UPDATER" ] && grep -qx '# sellf-upgrade-stage2:1' "$DOWNLOADED_UPDATER"; then
  log "Handing verified release to downloaded stage 2"
  exec bash "$DOWNLOADED_UPDATER" "$TOKEN" "$INSTALL_DIR" --apply-verified \
    "$TMP_DIR" "$TAG_NAME" "$PM2_BIN" "$PM2_NAME" "$PROGRESS_FILE" "$LOG_FILE" "$LOCK_FILE"
fi
log "Release has no stage 2; using installed updater fallback"
fi
fi

# ===== STEP 4b: MIGRATION PREFLIGHT =====
# Only the release's own migration files are applied. An ambiguous set stops
# here, before the installation, the running process or the database change.

# The response may contain customer data, even on an interrupted transfer.
# Neither SQL nor JSON is ever passed as a large process argument, and the
# service-role key is never a process argument: curl reads the request headers
# from a file only this user can read (printf is a shell builtin).
# "<curl exit code> <HTTP status>" of the last call is left in migration-response.status.
migration_rpc() {
  local endpoint="$1" payload="$2" http_status rc=0
  local response_file="$TMP_DIR/migration-response.json"
  local headers_file="$TMP_DIR/migration-headers"
  : > "$response_file"
  (umask 077; printf 'apikey: %s\nAuthorization: Bearer %s\nContent-Type: application/json\n' \
    "$SERVICE_KEY" "$SERVICE_KEY" > "$headers_file")
  # A limit only where the database ends the statement itself; the registry settles the outcome.
  local timeout=0
  case "$endpoint" in
    sellf_return) timeout=135 ;;
    sellf_export) timeout=70 ;;
    apply_migration) [ "${DB_EXPORT_INSTALLED:-false}" != true ] || timeout=70 ;;
  esac
  [ "$timeout" = 0 ] || timeout=${RPC_TIMEOUT_SECONDS:-$timeout}
  http_status=$(curl -sS --max-time "$timeout" "${SUPABASE_URL}/rest/v1/rpc/$endpoint" \
    -H "@$headers_file" \
    --data-binary "$payload" -o "$response_file" -w '%{http_code}' 2>>"$LOG_FILE") || rc=$?
  rm -f "$headers_file"
  # jq 1.6 (Debian 12) exits 0 for empty input, which would read as a database error code.
  [ -s "$response_file" ] || echo null >"$response_file"
  printf '%s %s\n' "$rc" "${http_status:-000}" > "$TMP_DIR/migration-response.status"
  if [ "$rc" -ne 0 ] || [ "$http_status" != "200" ]; then
    log "ERROR: $endpoint (curl exit $rc, HTTP ${http_status:-unknown})"
    # Code and message only: DETAIL quotes rows, and an export message may quote a value.
    [ "$rc" -ne 0 ] || jq -r --arg e "$endpoint" 'select(type == "object") | "  \(.code // "no code")" +
      (if $e == "sellf_export" then "" else ": \(.message // "no message" | tostring | .[0:300])" end)' \
      "$response_file" >>"$LOG_FILE" 2>/dev/null || true
    return 1
  fi
  cat "$response_file"
}

preflight_stop() {
  [ "${MANUAL_RETURN:-false}" != true ] || echo "$1" >&2
  fail_unchanged migration_preflight "$1"
}

# A readable registry (jq -s): exactly one JSON list of entries whose version
# starts with a 14-digit timestamp. Any other answer is not a reading.
REGISTRY_IS_VALID='length == 1 and (.[0] | type == "array" and all(.[]; type == "object" and (.version | type == "string") and (.version | test("^[0-9]{14}(_.+)?$"))))'

if [ ! -d "$EXTRACT_DIR/supabase/migrations" ]; then
  preflight_stop "Invalid archive: missing supabase/migrations/. Database untouched."
fi
RELEASE_MIGRATIONS=$(find "$EXTRACT_DIR/supabase/migrations" -mindepth 1 -maxdepth 1 -type f -name '*.sql' \
  -exec basename {} .sql \; | LC_ALL=C sort)

DUPLICATE_TIMESTAMP=$(printf '%s\n' "$RELEASE_MIGRATIONS" | cut -d_ -f1 | LC_ALL=C sort | uniq -d | head -n 1)
if [ -n "$DUPLICATE_TIMESTAMP" ]; then
  preflight_stop "Migration timestamp $DUPLICATE_TIMESTAMP is used by more than one file in this release. Database untouched."
fi

# One value of .env.local, parsed as dotenv (quotes, comments) by Node's parseEnv.
read_env_value() {
  [ -f "$INSTALL_DIR/.env.local" ] || return 0
  "${NODE_BIN:-node}" -e '
    const { readFileSync } = require("node:fs");
    const { parseEnv } = require("node:util");
    const value = parseEnv(readFileSync(process.argv[1], "utf8"))[process.argv[2]];
    if (value !== undefined) process.stdout.write(value);
  ' "$INSTALL_DIR/.env.local" "$1" 2>>"$LOG_FILE"
}

# app-start:start
# Sellf is served through a reverse proxy, so it listens on 127.0.0.1. HOSTNAME
# from .env.local wins (bash sets HOSTNAME to the machine name, which does not
# count). Some proxies connect from outside this address (an IPv6 address, a
# proxy in Docker): when SITE_URL answered before the update and not on
# loopback, the previous address is used again, so the shop stays reachable.
public_health() {
  local url
  url=$(read_env_value SITE_URL || true)
  [ -n "$url" ] || url=$(read_env_value NEXT_PUBLIC_SITE_URL || true)
  [ -n "$url" ] || return 1
  [ "$(curl -sL --max-time 10 -o /dev/null -w '%{http_code}' "${url%/}/api/health" 2>/dev/null || true)" = 200 ]
}

# Call while the installed version is still running.
remember_public_address() {
  APP_OPERATOR_HOSTNAME=$(read_env_value HOSTNAME || true)
  PUBLIC_WAS_UP=false
  if [ -z "$APP_OPERATOR_HOSTNAME" ] && public_health; then PUBLIC_WAS_UP=true; fi
}

# The address before the update, inherited from the shell. A shell without one
# carries the machine name, which is no choice of an address: then all addresses.
previous_address() {
  local address="${HOSTNAME:-}"
  [ "$address" != "$(uname -n)" ] || address=""
  echo "${address:-::}"
}

# pm2_launch <address> <server.js in the current directory> <port>
pm2_launch() {
  APP_BIND="$1"
  PORT="$3" HOSTNAME="$1" "$PM2_BIN" start "$2" --name "$PM2_NAME" \
    --max-memory-restart "${SELLF_PM2_MAX_MEMORY:-512M}" \
    --node-args="--max-old-space-size=${SELLF_NODE_MAX_OLD_SPACE:-400}" >> "$LOG_FILE" 2>&1
}

# retry <attempts> <command...>
retry() {
  local attempts="$1" i
  shift
  for ((i = 0; i < attempts; i++)); do
    if "$@" > /dev/null 2>&1; then return 0; fi
    if [ "$1" = probe_health ] && ! kill -0 "$PROBE_PID" 2>/dev/null; then return 1; fi
    sleep "${HEALTH_WAIT_SECONDS:-5}"
  done
  return 1
}

# start_app <server.js> <port>: 0 healthy, 1 not healthy, 2 PM2 did not start it.
start_app() {
  local previous bind="${APP_OPERATOR_HOSTNAME:-}"
  previous=$(previous_address)
  if [ -z "$bind" ]; then
    if [ "${PUBLIC_WAS_UP:-false}" = true ]; then
      bind=127.0.0.1
    else
      bind="$previous"
      log "WARNING: SITE_URL did not answer before the update; the application keeps listening on $previous. Set HOSTNAME=127.0.0.1 in .env.local when the reverse proxy runs on this server."
    fi
  fi
  pm2_launch "$bind" "$1" "$2" || return 2
  sleep "${HEALTH_WAIT_SECONDS:-5}"
  retry 12 curl -sf "http://localhost:$2/api/health" || return 1
  if [ -z "${APP_OPERATOR_HOSTNAME:-}" ] && [ "$bind" = 127.0.0.1 ] && ! retry 3 public_health; then
    log "WARNING: SITE_URL does not answer with the application on 127.0.0.1; it listens on $previous again. Restrict port $2 with a firewall, or set HOSTNAME in .env.local."
    "$PM2_BIN" delete "$PM2_NAME" >> "$LOG_FILE" 2>&1 || true
    pm2_launch "$previous" "$1" "$2" || return 2
    retry 12 curl -sf "http://localhost:$2/api/health" || return 1
  fi
}
save_pm2() {
  "$PM2_BIN" save >> "$LOG_FILE" 2>&1 && return 0
  log "WARNING: PM2 could not save its process list. Run 'pm2 save' again as the user running PM2."
  return 1
}
# Status of $PM2_NAME in "pm2 jlist" ("none" without an entry, several joined
# by commas); fails when PM2 does not answer with a process list.
pm2_status() {
  local list
  list=$("$PM2_BIN" jlist 2>>"$LOG_FILE") || return 1
  jq -er --arg name "$PM2_NAME" '
    if type != "array" then error("not a process list")
    else [.[] | select(.name == $name) | (.pm2_env.status // "unknown")]
      | if length == 0 then "none" else unique | join(",") end
    end' <<< "$list" 2>>"$LOG_FILE"
}
# app-start:end

# .env.local is dotenv data (JSON/PEM/quotes), never executable shell. This
# preserves Stackpilot's environment contract in the downloaded runner too.
load_pm2_environment() {
  # The started app reads the maintenance file this update manages (same rule, resolved above).
  [ -z "${MAINTENANCE_FILE:-}" ] || export SELLF_MAINTENANCE_FILE="$MAINTENANCE_FILE"
  [ -f "$INSTALL_DIR/.env.local" ] || return 0
  local environment_file="$TMP_DIR/pm2-environment" key value
  if ! "${NODE_BIN:-node}" -e '
    const { readFileSync } = require("node:fs");
    const { parseEnv } = require("node:util");
    for (const [key, value] of Object.entries(parseEnv(readFileSync(process.argv[1], "utf8")))) {
      process.stdout.write(key + "\0" + value + "\0");
    }
  ' "$INSTALL_DIR/.env.local" > "$environment_file"; then
    log "ERROR: Could not parse PM2 environment"
    return 1
  fi
  while IFS= read -r -d '' key && IFS= read -r -d '' value; do
    export "$key=$value"
  done < "$environment_file"
  rm -f "$environment_file"
  [ -z "${MAINTENANCE_FILE:-}" ] || export SELLF_MAINTENANCE_FILE="$MAINTENANCE_FILE"
}

# Read Supabase connection info from .env.local
if ! SUPABASE_URL=$(read_env_value SUPABASE_URL) || ! SERVICE_KEY=$(read_env_value SUPABASE_SERVICE_ROLE_KEY); then
  preflight_stop "Could not read $INSTALL_DIR/.env.local with Node. Database untouched."
fi

# Read-only status lookup. With a configured database the registry must be
# readable before anything changes; without one the migration step reports it.
APPLIED_STATE=unconfigured
if [ -n "$SUPABASE_URL" ] && [ -n "$SERVICE_KEY" ]; then
  if ! command -v jq &>/dev/null; then
    preflight_stop "jq is not installed (apt-get install jq). Database untouched."
  fi
  if ! APPLIED=$(migration_rpc get_migration_status '{}'); then
    log "Run 'deploy.sh sellf --update' once to bootstrap migration system"
    preflight_stop "Migration status could not be read. Check upgrade logs. Database untouched."
  fi
  if ! jq -e -s "$REGISTRY_IS_VALID" <<< "$APPLIED" >/dev/null 2>&1; then
    log "Invalid migration status response"
    preflight_stop "Migration status response is invalid. Check upgrade logs. Database untouched."
  fi
  APPLIED_STATE=ok
  # The registry keys migrations by timestamp; a different recorded name means
  # this database holds other SQL under a timestamp this release still needs.
  NAME_CONFLICT=$(jq -r --arg files "$RELEASE_MIGRATIONS" '
    ($files | split("\n") | map(select(length > 0) | (split("_")[0]) as $ts
      | {key: $ts, value: .[($ts | length) + 1:]}) | from_entries) as $release
    | first(.[] | .version | (split("_")[0]) as $ts | .[($ts | length) + 1:] as $name
      | select($name != "" and $release[$ts] != null and $release[$ts] != $name)
      | [$ts, $name, $release[$ts]] | @tsv) // empty' <<< "$APPLIED")
  if [ -n "$NAME_CONFLICT" ]; then
    IFS=$'\t' read -r CONFLICT_TS CONFLICT_DB_NAME CONFLICT_RELEASE_NAME <<< "$NAME_CONFLICT"
    preflight_stop "Migration $CONFLICT_TS is recorded in the database as $CONFLICT_DB_NAME, but this release names it $CONFLICT_RELEASE_NAME. Database untouched; restore the database from the backup taken before the failed upgrade."
  fi
fi

# database-backup:start
# The release pair of the automatic database return; a new release changes only these lines.
RETURN_FROM=2026.12.7
RETURN_TO=2027.1.0
RETURN_FROM_MIGRATION=20261225090000_release_2026_12_7
RETURN_TO_MIGRATION=20261229094819_release_2027_1_0
export_pages() {
  local manifest name blocks count b page data sha seen
  manifest=$(migration_rpc sellf_export '{"tbl":"","b":0}') || return 1
  if [ -n "${free:-}" ]; then
    local needed
    needed=$(jq -er '(.bytes | numbers) / 1024 | ceil' <<<"$manifest") || return 1
    if [ "$free" -lt "$needed" ]; then
      echo $(( (needed-free+1023)/1024 )) >"$TMP_DIR/shortfall"
      return 1
    fi
  fi
  manifest=$(jq -er '.list | select(length>0) | .[] | @tsv' <<<"$manifest") || return 1
  while IFS=$'\t' read -r name blocks count; do
    [[ "$name" =~ ^[a-zA-Z0-9_]+$ && "$blocks" =~ ^[0-9]+$ && "$count" =~ ^[0-9]+$ ]] || return 1
    seen=0
    for ((b=0;b<blocks;b+=16)); do
      page=$(migration_rpc sellf_export "{\"tbl\":\"$name\",\"b\":$b}") || return 1
      data=$(jq -er '.data // "" | strings' <<<"$page") || return 1
      # PostgreSQL 16+ may leave empty blocks behind; the row count catches a lost page.
      [ -n "$data" ] || continue
      sha=$(jq -er '.sha' <<<"$page") || return 1
      [ "$(printf '%s\n' "$data" | sha256sum | cut -d' ' -f1)" = "$sha" ] || return 1
      seen=$((seen + $(wc -l <<<"$data")))
      printf '%s\n' "$data" || return 1
    done
    [ "$seen" -eq "$count" ] || return 1
  done <<<"$manifest"
}

export_error() {
  grep -Eq '^0 [45][0-9]{2}$' "$TMP_DIR/migration-response.status" 2>/dev/null || return 1
  jq -er '.code | strings | select(test("^[0-9A-Z]{5}$"))' "$TMP_DIR/migration-response.json" 2>/dev/null
}

export_rpc() {
  local attempt
  for attempt in 1 2 3 4 5 6; do
    if migration_rpc "$@"; then return 0; fi
    grep -Eq '^0 ' "$TMP_DIR/migration-response.status" &&
      jq -e '.code=="40P01" or .code=="55P03" or .code=="PGRST202"' "$TMP_DIR/migration-response.json" >/dev/null 2>&1 || return 1
    [ "$attempt" = 6 ] || sleep 1
  done
  return 1
}

# An unfinished copy may hold customer data.
drop_partial_backup() { [[ "${DB_FILE:-}" == *.jsonl.gz ]] || rm -f "${DB_FILE:-}"; }

database_backup() {
  local dir="$INSTALL_DIR/.database-backups" free result ok=false digest file state=""
  [ ! -L "$dir" ] && mkdir -p "$dir" && chmod 700 "$dir" || return 1
  free=$(df -Pk "$dir" | awk 'END {print $4}') || return 1
  [[ "$free" =~ ^[0-9]+$ ]] && [ "$free" -gt 0 ] || return 1
  # The export is independent of the last successful migration's return point.
  local stage=update
  [ "${MANUAL_RETURN:-false}" != true ] || stage=manual
  echo "set local sellf.stage='$stage';" >"$TMP_DIR/export.sql" || return 1
  cat "$DB_SQL/copy.sql" >>"$TMP_DIR/export.sql" || return 1
  sed "/^-- copy rows here/r $DB_SQL/copy.sql" "$DB_SQL/export.sql" |
    sed -e 's/sellf_backup/sellf_export_data/g' -e "s/__to_version__/${RETURN_TO_MIGRATION%%_*}/" >>"$TMP_DIR/export.sql" || return 1
  prepare_request "$TMP_DIR/export.sql" 20991231000000_sellf_export "$TMP_DIR/export.json" || return 1
  # Allocate first so even an unwritable destination leaves no SQL artifacts.
  DB_FILE=$(mktemp "$dir/$(date -u +%Y%m%d%H%M%S)-XXXXXXXX") || return 1
  if result=$(export_rpc apply_migration "@$TMP_DIR/export.json") &&
    jq -e '.success == true and .skipped == false' <<<"$result" >/dev/null; then
    DB_EXPORT_INSTALLED=true
    # PostgREST refreshes its schema cache asynchronously.
    if export_rpc sellf_export '{"tbl":"copy","b":0}' >/dev/null &&
      export_pages | gzip -1 | tee "$DB_FILE" | sha256sum >"$TMP_DIR/export.sha" &&
      digest=$(sha256sum <"$DB_FILE") && [ "$digest" = "$(cat "$TMP_DIR/export.sha")" ]; then
      ok=true
    fi
    state=$(export_error || true)
    if ! migration_rpc sellf_export '{"tbl":"finish","b":0}' >/dev/null; then
      if [ "$ok" = true ] || [ -n "$state" ]; then state=$(export_error || true); fi
      ok=false
    fi
  else
    state=$(export_error || true)
  fi
  if [ "$ok" != true ]; then
    rm -f "$DB_FILE"; DB_FILE=""
    [ -n "$state" ] && [ "${MANUAL_RETURN:-false}" != true ] || return 1
    DB_EXPORT_STATE="$state"
    log "WARNING: No backup file created because the database rejected the export (SQLSTATE $state)."
    return 0
  fi
  mv "$DB_FILE" "$DB_FILE.jsonl.gz" || return 1
  DB_FILE="$DB_FILE.jsonl.gz"
  log "Verified database backup $DB_FILE SHA256 ${digest%% *}"
  local copies=("$dir"/[0-9]*.jsonl*)
  local i
  for ((i=0;i<${#copies[@]}-2;i++)); do
    file=${copies[i]}
    [[ "${file##*/}" =~ ^[0-9]{14}-[a-zA-Z0-9]{8}\.jsonl(\.gz)?$ ]] || continue
    [ "$file" = "$DB_FILE" ] || rm -f "$file" || return 1
  done
  return 0
}

prepare_request() {
  local checksum
  checksum=$(sha256sum "$1" | cut -d' ' -f1) || return 1
  jq -n --arg v "$2" --rawfile s "$1" --arg c "$checksum" \
    '{migration_version: $v, migration_sql: $s, content_checksum: $c}' >"$3"
}

# Undoes the export's limit on apply_migration; runs before the schema guard reads it.
RESET_RPC_LIMIT='alter function public.apply_migration(text,text,text) reset statement_timeout;'

with_return_point() {
  local schema="$TMP_DIR/schema" combined="$TMP_DIR/combined.sql"
  gzip -dc "$DB_SQL/${RETURN_FROM_MIGRATION%%_*}.gz" >"$schema" || return 1
  head -1 "$schema" >"$TMP_DIR/catalog" || return 1
  gzip -dc "$DB_SQL/${RETURN_TO_MIGRATION%%_*}.gz" | sed -n '1p' >"$TMP_DIR/target" || return 1
  sed "1d; /^-- load rows here/r $DB_SQL/load.sql" "$schema" >"$TMP_DIR/ddl" || return 1
  cat "$DB_SQL/clear.sql" "$TMP_DIR/ddl" >"$TMP_DIR/rebuild" || return 1
  { echo "$RESET_RPC_LIMIT"; cat "$DB_SQL/copy.sql" "$DB_SQL/catalog.sql"; } >"$combined" || return 1
  sed "/^-- manifest here/r $TMP_DIR/catalog" "$DB_SQL/guard.sql" | sed '/^-- manifest here/d' >>"$combined" || return 1
  cat "$BATCH_FILE" >>"$combined" || return 1
  sed -e "/^-- target here/r $TMP_DIR/target" -e "/^-- rebuild here/r $TMP_DIR/rebuild" \
    -e "s/__to_version__/${RETURN_TO_MIGRATION%%_*}/" -e "s/__to_name__/${RETURN_TO_MIGRATION#*_}/" \
    "$DB_SQL/return.sql" | sed '/^-- target here/d' >>"$combined" || return 1
  prepare_request "$combined" "$LAST_MIGRATION" "$PAYLOAD_FILE.next" && mv "$PAYLOAD_FILE.next" "$PAYLOAD_FILE"
}

apply_with_backup() {
  if [ "$DB_RETURN" = true ]; then
    if migration_rpc apply_migration "@$PAYLOAD_FILE"; then return 0; fi
    if ! jq -e '.code | strings | test("^[0-9A-Z]{5}$")' "$TMP_DIR/migration-response.json" >/dev/null 2>&1; then return 1; fi
    cp "$TMP_DIR/migration-response.json" "$TMP_DIR/timeout" || return 1
    if [ "$(pending_registry_state)" != none ]; then
      cp "$TMP_DIR/timeout" "$TMP_DIR/migration-response.json"
      return 1
    fi
    jq -r .code "$TMP_DIR/timeout" >"$TMP_DIR/no-return" || return 1
    log "Database snapshot rolled back. Retrying migration without automatic database return. File: $DB_FILE"
    prepare_request "$BATCH_FILE" "$LAST_MIGRATION" "$PAYLOAD_FILE" || return 1
  fi
  migration_rpc apply_migration "@$PAYLOAD_FILE"
}
matching_backup() {
  grep -Eq "^v?${RETURN_FROM//./\\.}$" "$BACKUP_DIR/version.txt" &&
    { [ -f "$BACKUP_DIR/.next/standalone/admin-panel/server.js" ] || [ -f "$BACKUP_DIR/.next/standalone/server.js" ]; }
}

# Probe the previous release under the migration lock. Both outcomes roll back
# everything here, including the removal of what an interrupted export left.
# PostgREST maps PT200 to HTTP 200.
database_returned() {
  local query="$TMP_DIR/check.sql" response
  { echo "set local sellf.stage='manual'; $RESET_RPC_LIMIT"; cat "$DB_SQL/copy.sql"
    echo 'create schema sellf_backup;'; cat "$DB_SQL/catalog.sql"; } >"$query" || return 1
  echo 'do $check$ begin if sellf_backup.catalog() = $expected$' >>"$query" || return 1
  gzip -dc "$DB_SQL/${RETURN_FROM_MIGRATION%%_*}.gz" | sed -n '1p' >>"$query" || return 1
  cat >>"$query" <<'SQL' || return 1
$expected$::jsonb then raise sqlstate 'PT200' using message='Release matches'; end if;
raise exception 'Release mismatch'; end $check$;
SQL
  prepare_request "$query" 20991231000000_sellf_check "$TMP_DIR/check.json" &&
    response=$(migration_rpc apply_migration "@$TMP_DIR/check.json") &&
    jq -se 'length==1 and .[0].code=="PT200" and .[0].message=="Release matches"' <<<"$response" >/dev/null
}
# database-backup:end

DB_SQL="$EXTRACT_DIR/supabase/upgrade"
DB_RETURN=false
DB_UNKNOWN=false
DB_MIGRATED=false
DB_FILE=""
DB_EXPORT_STATE=""
RETURN_GAP="" # why the database cannot go back automatically
RETURN_UNCONFIRMED=""
# ===== STEP 5: BACKUP =====

write_progress "backing_up" 45 "Creating backup..."
log "Backing up current installation..."

BACKUP_DIR="$INSTALL_DIR/.backup"
SWAP_FILE="$INSTALL_DIR/.sellf-swap"
RESTORE_CODE=false
CODE_ONLY=false
if [ -e "$SWAP_FILE" ] || [ -L "$SWAP_FILE" ]; then
  if [ -L "$BACKUP_DIR" ] || [ -L "$SWAP_FILE" ] || [ ! "$SWAP_FILE" -ef "$BACKUP_DIR/.complete" ] ||
    ! IFS= read -r PM2_NAME < "$SWAP_FILE" || [ -z "$PM2_NAME" ]; then
    write_error "Interrupted installation without a complete code backup. Check $BACKUP_DIR before retrying."
    exit 1
  fi
  RESTORE_CODE=true
  log "Resuming interrupted installation with the completed backup at $BACKUP_DIR"
fi
if [ "${MANUAL_RETURN:-false}" = true ]; then
  if [ "$APPLIED_STATE" != ok ] || ! matching_backup ||
    { [ "${RESTORE_CODE:-false}" != true ] && ! grep -Eq "^v?${RETURN_TO//./\\.}(-rc\\.[0-9]+)?$" "$INSTALL_DIR/version.txt"; }; then
    echo "Missing matching database or $RETURN_FROM code backup." >&2
    exit 1
  fi
  if jq -e --arg v "${RETURN_FROM_MIGRATION%%_*}" 'map(.version | split("_")[0]) | max==$v' <<<"$APPLIED" >/dev/null; then
    if ! database_returned; then
      echo "Could not verify database version $RETURN_FROM. Code unchanged. Check the schema and migration registry before retrying." >&2
      exit 1
    fi
    CODE_ONLY=true
  else
    if ! DB_PREVIEW=$(migration_rpc sellf_return '{"preview":true}') ||
      ! jq -er 'select(.orders!=null and .accounts!=null and (.tables | type=="array")) |
        "New orders: \(.orders), new accounts: \(.accounts)\nChanged tables: \(.tables | join(", "))"' <<<"$DB_PREVIEW"; then
      echo "Database return point unavailable. See $LOG_FILE" >&2
      exit 1
    fi
    echo "New orders will remain only in the backup file. New accounts remain, but their new purchases and access will be lost."
    read -r -p "Type RESTORE to discard the changes listed above: " answer || true
    if [ "${answer:-}" != RESTORE ]; then
      [ "$(pm2_status || true)" = online ] ||
        echo "The shop is stopped ($PM2_NAME). Run this command again and type RESTORE, or run the update again." >&2
      exit 1
    fi
  fi
elif [ "$RESTORE_CODE" != true ]; then
# Refresh only updater-owned entries, including the legacy dotenv snapshot.
if [ -L "$BACKUP_DIR" ]; then
  rm -f "$BACKUP_DIR"
fi
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
rm -f "$BACKUP_DIR/.env.local" "$BACKUP_DIR/.complete"
backup_artifacts=()
for artifact in .next public package.json version.txt bun.lock scripts supabase; do
  rm -rf "$BACKUP_DIR/$artifact"
  if [ -e "$INSTALL_DIR/$artifact" ]; then
    backup_artifacts+=("$artifact")
  fi
done

# Exclude dotenv before writing anything, even for nested standalone builds.
tar -C "$INSTALL_DIR" --exclude='.env.local' -cf - "${backup_artifacts[@]}" |
  tar -C "$BACKUP_DIR" -xf -
log "Backup created at $BACKUP_DIR"
fi


# ===== STEP 5b: MAINTENANCE MODE =====
# maintenance-file:start
# From here until the update ends the shop answers with the maintenance page: the app reads the
# maintenance file before any database query (src/lib/maintenance/file.ts), so the page also shows
# while the new version starts. Path, the same rule as the app: SELLF_MAINTENANCE_FILE from the
# environment, else from .env.local, else MAINTENANCE; a relative path is relative to $INSTALL_DIR.
#
# Every file this run writes carries a random run token, and the file is rewritten or removed only
# while it still holds exactly what this run wrote: a file the operator created or put in place
# (any other content, also JSON without the token) is never changed. This run's own file is removed
# on every exit except while the installed files are uncertain or the migration result is unknown
# (reason migration_state_unknown), so that nobody takes orders on a mismatched pair of code and
# database, also after PM2 starts the application by itself. A marker an earlier update
# left (an updater file with a token) stays during this run and is removed only after it succeeds.
maintenance_trim() {
  local value="$1"
  value="${value#"${value%%[![:space:]]*}"}"
  printf '%s' "${value%"${value##*[![:space:]]}"}"
}
maintenance_file_path() {
  local value
  value=$(maintenance_trim "${SELLF_MAINTENANCE_FILE:-}")
  [ -n "$value" ] || value=$(maintenance_trim "$(read_env_value SELLF_MAINTENANCE_FILE || true)")
  [ -n "$value" ] || value=MAINTENANCE
  case "$value" in
    /*) printf '%s' "$value" ;;
    *) printf '%s/%s' "$INSTALL_DIR" "$value" ;;
  esac
}
MAINTENANCE_FILE=$(maintenance_file_path)
MAINTENANCE_RUN=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
MAINTENANCE_MARKER='^\{"reason":"(upgrade|migration_state_unknown)","started_at":"[0-9TZ:-]+","run":"[0-9a-f]{32}"\}$'
MAINTENANCE_OURS=""
MAINTENANCE_EARLIER=""
MAINTENANCE_KEEP=false
MAINTENANCE_SUCCEEDED=false
maintenance_current() {
  [ -f "$MAINTENANCE_FILE" ] && cat "$MAINTENANCE_FILE" 2>/dev/null
}
# Writes this run's file: "create" never replaces an existing file, "replace" does.
maintenance_write() {
  local mode="$1" content tmp="$MAINTENANCE_FILE.tmp.$$"
  content=$(printf '{"reason":"%s","started_at":"%s","run":"%s"}' "$2" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$MAINTENANCE_RUN")
  printf '%s\n' "$content" > "$tmp" && chmod 644 "$tmp" || { rm -f "$tmp"; return 1; }
  if [ "$mode" = create ]; then
    ln "$tmp" "$MAINTENANCE_FILE" 2>/dev/null || { rm -f "$tmp"; return 1; }
    rm -f "$tmp"
  else
    mv -f "$tmp" "$MAINTENANCE_FILE" || { rm -f "$tmp"; return 1; }
  fi
  MAINTENANCE_OURS="$content"
}
maintenance_begin() {
  local current
  mkdir -p "$(dirname "$MAINTENANCE_FILE")" 2>/dev/null || true
  if [ -e "$MAINTENANCE_FILE" ]; then
    current=$(maintenance_current || true)
    if [[ "$current" =~ $MAINTENANCE_MARKER ]]; then
      MAINTENANCE_EARLIER="$current"
      log "Maintenance file $MAINTENANCE_FILE was left by an earlier update; it stays until this update succeeds"
    else
      log "Maintenance file $MAINTENANCE_FILE was created by the operator; leaving it as it is"
    fi
    return 0
  fi
  if maintenance_write create upgrade; then
    log "Maintenance mode on: $MAINTENANCE_FILE"
  else
    log "WARNING: Could not create $MAINTENANCE_FILE; the update continues without the maintenance page"
  fi
}
# Unknown migration result: maintenance stays on whatever happens next.
maintenance_keep() {
  local current
  MAINTENANCE_KEEP=true
  current=$(maintenance_current || true)
  if [ ! -e "$MAINTENANCE_FILE" ]; then
    maintenance_write create migration_state_unknown || true
  elif [ -n "$current" ] && { [ "$current" = "$MAINTENANCE_OURS" ] || [ "$current" = "$MAINTENANCE_EARLIER" ]; }; then
    maintenance_write replace migration_state_unknown || true
  fi
  log "Maintenance mode left on: $MAINTENANCE_FILE"
}
maintenance_on_exit() {
  local current
  [ "$MAINTENANCE_KEEP" != true ] && [ "${RESTORE_CODE:-false}" != true ] || return 0
  current=$(maintenance_current || true)
  if [ -n "$current" ] && [ "$current" = "$MAINTENANCE_OURS" ]; then
    rm -f "$MAINTENANCE_FILE" && log "Maintenance mode off: removed $MAINTENANCE_FILE"
  elif [ "$MAINTENANCE_SUCCEEDED" = true ] && [ -n "$current" ] && [ "$current" = "$MAINTENANCE_EARLIER" ]; then
    rm -f "$MAINTENANCE_FILE" && log "Maintenance mode off: removed the marker of the earlier update, $MAINTENANCE_FILE"
  elif [ -n "$current" ] && [ "$current" = "$MAINTENANCE_EARLIER" ]; then
    log "Maintenance mode stays on: this update did not finish, so the marker of the earlier update stays in $MAINTENANCE_FILE"
  elif [ -e "$MAINTENANCE_FILE" ] && [ -n "$MAINTENANCE_OURS$MAINTENANCE_EARLIER" ]; then
    log "Maintenance file $MAINTENANCE_FILE was replaced during the update; leaving it as it is"
  fi
}
# maintenance-file:end
remember_public_address

# Only a fresh attempt that has not touched the code can reuse the installed entry.
rollback_code() {
  if [ "$RESTORE_CODE" != true ]; then
    if [ "$(pm2_status || true)" != online ]; then
      "$PM2_BIN" restart "$PM2_NAME" >>"$LOG_FILE" 2>&1 || true
      [ "$(pm2_status || true)" = online ] || return 1
    fi
    finish_change
    return 0 # a bare return in the EXIT trap repeats the status from before it
  fi
  local old_server="$BACKUP_DIR/.next/standalone/admin-panel/server.js"
  [ -f "$old_server" ] || old_server="$BACKUP_DIR/.next/standalone/server.js"
  if [ ! -f "$old_server" ]; then
    log "ERROR: Previous server.js missing from backup; application remains stopped"
    return 1
  fi
  cd "$INSTALL_DIR" || return 1
  # Room on a full disk: the unpacked release is no longer needed.
  rm -rf "${TMP_DIR:-/nonexistent}/extracted"
  load_pm2_environment || return 1
  "$PM2_BIN" stop "$PM2_NAME" >> "$LOG_FILE" 2>&1 || true
  "$PM2_BIN" delete "$PM2_NAME" >> "$LOG_FILE" 2>&1 || [ "$(pm2_status)" = none ] || return 1
  replace_files "$BACKUP_DIR" 2>>"$LOG_FILE" || return 1
  old_server="$INSTALL_DIR/.next/standalone/admin-panel/server.js"
  [ -f "$old_server" ] || old_server="$INSTALL_DIR/.next/standalone/server.js"
  if [ -f "$INSTALL_DIR/.env.local" ]; then
    cp "$INSTALL_DIR/.env.local" "$(dirname "$old_server")/.env.local" || return 1
  fi
  RESTORE_CODE=false
  local old_port
  old_port=$(read_env_value PORT || true)
  if ! [[ "$old_port" =~ ^[0-9]+$ ]] || [ "$old_port" -lt 1024 ] || [ "$old_port" -gt 65535 ]; then
    old_port=3333
  fi
  cd "$(dirname "$old_server")" || return 1
  local started=0
  start_app "$(basename "$old_server")" "$old_port" || started=$?
  [ "$started" -ne 2 ] || return 1
  # A restored shop must come back: one too slow to confirm on loopback gets the previous address.
  if [ "$started" -eq 1 ] && [ -z "${APP_OPERATOR_HOSTNAME:-}" ] && [ "$APP_BIND" = 127.0.0.1 ]; then
    log "WARNING: The restored version did not answer on 127.0.0.1 in time; it listens on $(previous_address) again."
    "$PM2_BIN" delete "$PM2_NAME" >> "$LOG_FILE" 2>&1 || true
    pm2_launch "$(previous_address)" "$(basename "$old_server")" "$old_port" || return 1
    retry 12 curl -sf "http://localhost:$old_port/api/health" && started=0
  fi
  save_pm2 || true
  if [ "$started" -ne 0 ]; then
    CODE_RESTORED=true
    log "Previous code restored but startup was not confirmed."
    return 1
  fi
  if [[ "${DB_MESSAGE:-}" == " Database remains upgraded."* ]] && matching_backup; then
    DB_MESSAGE=" Database remains upgraded. The shop is running $RETURN_FROM. Your orders are safe. Run the update again.${DB_MESSAGE#*upgraded.}"
  fi
  log "Previous code restored.${DB_MESSAGE:-}"
  # While the marker is left, only the current runner can finish the change. A link needs no disk space.
  local runner="$INSTALL_DIR/scripts/upgrade.sh"
  ln -f "$runner" "$runner.current" 2>/dev/null || true
  install_runner "$BACKUP_DIR" || return 1
  finish_change "$@" || { [ ! -e "$SWAP_FILE" ] || mv -f "$runner.current" "$runner"; return 1; }
  rm -f "$runner.current" || true
}

# Replaces the application files with those in $1. supabase/ changes by rename, so an interrupted
# run leaves it whole or missing, never cut. version.txt goes last.
replace_files() {
  local artifact new="$INSTALL_DIR/.sellf-supabase.next" old="$INSTALL_DIR/.sellf-supabase.old"
  rm -rf "$new" "$old" || return 1
  for artifact in .next public package.json bun.lock; do
    rm -rf "$INSTALL_DIR/$artifact" || return 1
    [ ! -e "$1/$artifact" ] || cp -r "$1/$artifact" "$INSTALL_DIR/" || return 1
  done
  [ ! -d "$1/supabase" ] || cp -r "$1/supabase" "$new" || return 1
  [ ! -d "$INSTALL_DIR/supabase" ] || mv "$INSTALL_DIR/supabase" "$old" || return 1
  [ ! -d "$new" ] || mv "$new" "$INSTALL_DIR/supabase" || return 1
  rm -rf "$old" "$INSTALL_DIR/version.txt" || return 1
  [ ! -e "$1/version.txt" ] || cp "$1/version.txt" "$INSTALL_DIR/"
}

# Only upgrade.sh changes under scripts/. Keep the current runner usable until
# the recovered server answers, even when version.txt is already back.
install_runner() {
  local runner="$INSTALL_DIR/scripts/upgrade.sh"
  [ -f "$1/scripts/upgrade.sh" ] || return 0
  mkdir -p "$INSTALL_DIR/scripts" && cp "$1/scripts/upgrade.sh" "$runner.next" &&
    chmod +x "$runner.next" && mv -f "$runner.next" "$runner"
}

# The marker goes first: once it is gone the installed files are certain.
finish_change() {
  # With the marker left the next run restores the backup, so maintenance stays too.
  rm -f "$SWAP_FILE" || { RESTORE_CODE=true; return 1; }
  RESTORE_CODE=false
  if [ "${1:-}" = success ] || [[ "$MAINTENANCE_EARLIER" == *'"reason":"upgrade"'* ]]; then
    MAINTENANCE_SUCCEEDED=true
  fi
  maintenance_on_exit
}

# ===== STEP 6: STOP PM2 =====

PROBE_PID=""
stop_probe() {
  # A signal can arrive before PROBE_PID is set; the trial is the only background job.
  local pid=${PROBE_PID:-$(jobs -p)}
  [ -n "$pid" ] || return 0
  # The disposable server has no work to drain, even if its event loop hangs.
  kill -KILL "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  PROBE_PID=""
}

# cancel_change <code> <message> [<detail key> <detail value>]...: names the reason, end_change acts.
cancel_change() { FAILURE=("$@"); exit 1; }

# The EXIT trap: the only way out between the marker and its removal, also for a signal or a
# failed command. After a committed migration the database is returned first. An unknown database
# result leaves the shop stopped. Otherwise rollback_code starts the installed files when no run
# touched them, and the backup when one did.
end_change() {
  local status=$? started=true code message version
  set +e
  trap '' HUP INT TERM PIPE
  stop_probe
  drop_partial_backup
  [ ! -e "$SWAP_FILE" ] || [ "$DB_MIGRATED" != true ] || return_database
  code="${FAILURE[0]}" message="${FAILURE[1]}"
  local -a details=(${FAILURE[@]+"${FAILURE[@]:2}"})
  [ "$DB_MIGRATED" != true ] || code=start_failed
  if [ ! -e "$SWAP_FILE" ]; then :
  elif [ "$DB_UNKNOWN" = true ]; then
    maintenance_keep
    write_failure migration_state_unknown "$message" ${details[@]+"${details[@]}"} maintenance_file "$MAINTENANCE_FILE"
    [ "${MANUAL_RETURN:-false}" != true ] || echo "$message Run the command again when the registry is available." >&2
  elif [ "$status" = 0 ]; then
    rollback_code success || { status=1; echo "The return did not finish. Check 'pm2 status $PM2_NAME' and $LOG_FILE, then run the command again." >&2; }
  else
    rollback_code || started=false
    version=$(read_installed_version)
    case "$code:$started" in
      migration_failed:true)
        write_failure "$code" "$message The previous code was restored; the shop is running the previous version${version:+ (${version#v})} again." \
          "${details[@]}" installed_version "${version#v}" rollback true ;;
      migration_failed:false)
        write_failure "$code" "$message Startup of the previous version was not confirmed. Check PM2 and the update log." "${details[@]}" ;;
      start_failed:true) write_error "$message Rolled back to previous version.$DB_MESSAGE" true ;;
      start_failed:false)
        write_error "$message Startup of the previous version was not confirmed. Check PM2 and the update log.$DB_MESSAGE" "${CODE_RESTORED:-false}" ;;
      *)
        ECHO_FAILURE=${MANUAL_RETURN:-false}
        if [ "$started" = true ]; then
          [ "$ECHO_FAILURE" != true ] || message+=" Restarted $PM2_NAME."
        else
          [[ "$code" != *_failed ]] || [ "$code" = database_backup_failed ] || code+=_offline
          details+=(app_stopped 1 note "Startup was not confirmed. Check 'pm2 status $PM2_NAME' and start it with 'pm2 start $PM2_NAME' if stopped.")
        fi
        (fail_unchanged "$code" "$message" ${details[@]+"${details[@]}"}) ;;
    esac
  fi
  maintenance_on_exit
  rm -rf "${TMP_DIR:-}"
  rm -f "${LOCK_FILE:-}"
  exit "$status"
}

CHANGE=Update
[ "${MANUAL_RETURN:-false}" != true ] || CHANGE="Database return"
FAILURE=(update_stopped "A command failed. $CHANGE cancelled. Check free disk space and the log $LOG_FILE.")
trap end_change EXIT
trap 'cancel_change update_interrupted "Interrupted. $CHANGE cancelled."' HUP INT TERM
# Writing to a closed terminal must not stop the cleanup. With only the code left to restore,
# the database is already back, so no signal may interrupt.
[ "${MANUAL_RETURN:-false}" != true ] || trap '' PIPE
[ "$CODE_ONLY" != true ] || trap '' HUP INT TERM

# Both operations pin the complete backup before stopping the shop.
if [ "$RESTORE_CODE" != true ] && { [ -L "$BACKUP_DIR" ] || [ -L "$BACKUP_DIR/.complete" ] ||
  ! printf '%s\n' "$PM2_NAME" > "$BACKUP_DIR/.complete" || ! ln "$BACKUP_DIR/.complete" "$SWAP_FILE"; }; then
  ECHO_FAILURE=${MANUAL_RETURN:-false}
  fail_unchanged database_backup_failed "Could not link the swap marker to the code backup. Keep $BACKUP_DIR on the same filesystem as $INSTALL_DIR."
fi
[ "$CODE_ONLY" != true ] || RESTORE_CODE=true

if [ "${MANUAL_RETURN:-false}" != true ] &&
  { [ -d "$DB_SQL" ] || [ -f "$EXTRACT_DIR/supabase/migrations/$RETURN_TO_MIGRATION.sql" ]; } &&
  { [ "$APPLIED_STATE" != ok ] || ! database_backup; }; then
  shortfall=$(cat "$TMP_DIR/shortfall" 2>/dev/null || true)
  message="Could not verify the backup. Check free space and connectivity.${shortfall:+ Free at least $shortfall MiB.}"
  [ "$RESTORE_CODE" != true ] || maintenance_begin
  cancel_change database_backup_failed "$message" cause "$shortfall"
fi

maintenance_begin
write_progress "stopping" 55 "Stopping application..."
log "Stopping PM2 process: $PM2_NAME"

# Files and the database change only after PM2 confirms the process is down.
PM2_STOP_PROBLEM=""
if ! "$PM2_BIN" stop "$PM2_NAME" >> "$LOG_FILE" 2>&1; then
  PM2_STOP_PROBLEM="PM2 could not stop $PM2_NAME"
fi
if ! PM2_STATE=$(pm2_status); then
  PM2_STOP_PROBLEM="PM2 did not report the state of $PM2_NAME after stopping it"
elif [ "$PM2_STATE" = none ] && [ "$RESTORE_CODE" = true ]; then
  PM2_STOP_PROBLEM=""
elif [ -z "$PM2_STOP_PROBLEM" ] && ! [[ "$PM2_STATE" =~ ^(none|stopped|errored|errored,stopped)$ ]]; then
  PM2_STOP_PROBLEM="PM2 still reports $PM2_NAME as $PM2_STATE after stopping it"
fi
if [ -n "$PM2_STOP_PROBLEM" ]; then
  cancel_change pm2_stop_failed "$PM2_STOP_PROBLEM, so the update stopped before replacing any file or changing the database."
fi
log "PM2 process stopped: $PM2_NAME (${PM2_STATE})"

if [ "${MANUAL_RETURN:-false}" = true ]; then
  if [ "$CODE_ONLY" != true ]; then
    # Keep the seller's original counts and tables. Refresh only the data version.
    if ! latest=$(migration_rpc sellf_return '{"preview":true}') ||
      ! DB_PREVIEW=$(jq -ces '.[0] + {shop_version:(.[1].shop_version | strings)}' <<<"$DB_PREVIEW $latest"); then
      cancel_change database_backup_failed "Could not verify shop data before export. Run the command again."
    fi
    if ! database_backup; then
      shortfall=$(cat "$TMP_DIR/shortfall" 2>/dev/null || true)
      cancel_change database_backup_failed "Could not verify the backup. Database return cancelled. Check free space and connectivity.${shortfall:+ Free at least $shortfall MiB.} Log: $LOG_FILE."
    fi
    echo "Verified current backup: $DB_FILE" || true
  fi
else
# ===== STEP 6b: TRIAL START =====
write_progress "startup_check" 60 "Checking that the new version starts..."
probe_failed() {
  tail -n 40 "$TMP_DIR/probe.log" >> "$LOG_FILE" 2>/dev/null || true
  cancel_change startup_check_failed "The new version failed its trial start. The update was cancelled."
}

# Separate the first appended setting from an unterminated operator value.
if [ -s "$INSTALL_DIR/.env.local" ] && [ -n "$(tail -c 1 "$INSTALL_DIR/.env.local")" ]; then
  for setting in CHECKOUT_BINDING_SECRET LOGINWALL_SECRET CRON_SECRET TRUSTED_PROXY SELLF_PM2_MAX_MEMORY SELLF_NODE_MAX_OLD_SPACE; do
    if ! grep -q "^$setting=" "$INSTALL_DIR/.env.local"; then
      printf '\n' >> "$INSTALL_DIR/.env.local" || probe_failed
      break
    fi
  done
fi

# Ensure CHECKOUT_BINDING_SECRET exists (production refuses to boot without
# it). Self-hosters upgrading from an older version may not have generated
# one yet — auto-create on first upgrade so the next boot does not fail
# closed. Existing values are preserved so in-flight sessions stay valid.
if [ -f "$INSTALL_DIR/.env.local" ] && ! grep -q "^CHECKOUT_BINDING_SECRET=" "$INSTALL_DIR/.env.local"; then
  printf "CHECKOUT_BINDING_SECRET=%s\n" "$(openssl rand -base64 32)" >> "$INSTALL_DIR/.env.local"
  echo "  → generated CHECKOUT_BINDING_SECRET (rotate via incident response only)"
fi

# Ensure LOGINWALL_SECRET exists. Required by the per-product login-wall
# handoff token. Rotating it just invalidates in-flight tokens — visitors
# transparently get a fresh one via /loginwall/protect.
if [ -f "$INSTALL_DIR/.env.local" ] && ! grep -q "^LOGINWALL_SECRET=" "$INSTALL_DIR/.env.local"; then
  printf "LOGINWALL_SECRET=%s\n" "$(openssl rand -hex 32)" >> "$INSTALL_DIR/.env.local"
  echo "  → generated LOGINWALL_SECRET"
fi

# Ensure CRON_SECRET exists. Without it /api/cron rejects every request and
# scheduled jobs (access-expired webhooks, webhook log cleanup) do not run.
# Auto-generate so the endpoint is callable by an authorized scheduler the
# moment the operator wires one up.
if [ -f "$INSTALL_DIR/.env.local" ] && ! grep -q "^CRON_SECRET=" "$INSTALL_DIR/.env.local"; then
  printf "CRON_SECRET=%s\n" "$(openssl rand -base64 32)" >> "$INSTALL_DIR/.env.local"
  echo "  → generated CRON_SECRET (point your scheduler at /api/cron with Authorization: Bearer <value>)"
fi

# Ensure TRUSTED_PROXY=true is set. Production startup refuses to boot
# without it; rate limiting also degrades to a shared "unknown" bucket for
# every request when it is missing. Self-hosters using upgrade.sh ship
# Sellf behind a reverse proxy (Caddy/nginx), so true is the correct
# default for this deploy path.
if [ -f "$INSTALL_DIR/.env.local" ] && ! grep -q "^TRUSTED_PROXY=" "$INSTALL_DIR/.env.local"; then
  printf "TRUSTED_PROXY=true\n" >> "$INSTALL_DIR/.env.local"
  echo "  → enabled TRUSTED_PROXY (read client IP from last X-Forwarded-For hop)"
fi

if [ -f "$INSTALL_DIR/.env.local" ] && ! grep -q "^SELLF_PM2_MAX_MEMORY=" "$INSTALL_DIR/.env.local"; then
  printf "SELLF_PM2_MAX_MEMORY=512M\n" >> "$INSTALL_DIR/.env.local"
fi
if [ -f "$INSTALL_DIR/.env.local" ] && ! grep -q "^SELLF_NODE_MAX_OLD_SPACE=" "$INSTALL_DIR/.env.local"; then
  printf "SELLF_NODE_MAX_OLD_SPACE=400\n" >> "$INSTALL_DIR/.env.local"
  echo "  → set SELLF_NODE_MAX_OLD_SPACE=400"
fi

# Link static assets and public into standalone dir. The build archive ships real
# directories there; "ln" into one would nest the link (public/public), so replace it.
link_into_standalone() {
  [ -d "$1" ] || return 0
  mkdir -p "$(dirname "$2")" || return 1
  [ -L "$2" ] || rm -rf "$2" || return 1
  ln -sfn "$1" "$2" 2>/dev/null || cp -R "$1" "$2"
}

# Read PORT from .env.local and validate
PORT=$(read_env_value PORT || true)
if ! [[ "$PORT" =~ ^[0-9]+$ ]] || [ "$PORT" -lt 1024 ] || [ "$PORT" -gt 65535 ]; then
  PORT=3333
fi

probe_health() {
  local status
  status=$(curl --noproxy '*' -s --max-time "${PROBE_HTTP_TIMEOUT:-3}" -o /dev/null -w '%{http_code}' "http://127.0.0.1:$probe_port/api/health") || return 1
  [ "$status" = 200 ] && kill -0 "$PROBE_PID"
}

trial_start() {
  local dir="$EXTRACT_DIR/.next/standalone/admin-panel" probe_port
  [ -f "$dir/server.js" ] || dir="$EXTRACT_DIR/.next/standalone"
  if [ -f "$INSTALL_DIR/.env.local" ]; then
    install -m 600 "$INSTALL_DIR/.env.local" "$dir/.env.local" || return 1
  fi
  link_into_standalone "$EXTRACT_DIR/.next/static" "$dir/.next/static" || return 1
  link_into_standalone "$EXTRACT_DIR/public" "$dir/public" || return 1

  # Keep the trial off the reverse proxy even if the shop uses an ephemeral port.
  probe_port=$("${NODE_BIN:-node}" -e '
    const net = require("node:net");
    function choose() {
      const server = net.createServer();
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        server.close(() => port === Number(process.argv[1]) ? choose() : console.log(port));
      });
    }
    choose();
  ' "$PORT" 2>>"$LOG_FILE") || return 1
  (
    cd "$dir" || exit 1
    load_pm2_environment || exit 1
    export SELLF_STARTUP_PROBE=1 HOSTNAME=127.0.0.1 PORT="$probe_port"
    exec "${NODE_BIN:-node}" --max-old-space-size="${SELLF_NODE_MAX_OLD_SPACE:-400}" server.js
  ) > "$TMP_DIR/probe.log" 2>&1 &
  PROBE_PID=$!
  retry 12 probe_health
}
trial_start || probe_failed
stop_probe
# The trial used a separate port. Confirm the shop can bind its own before swapping files.
"${NODE_BIN:-node}" -e '
  const server = require("node:net").createServer();
  server.listen(Number(process.argv[1]), "127.0.0.1", () => server.close());
' "$PORT" 2>>"$LOG_FILE" || probe_failed

# ===== STEP 7: SWAP FILES =====

write_progress "installing" 65 "Installing new version..."
log "Swapping files..."

# Keep the launcher outside the build tree that is about to be replaced.
cd "$INSTALL_DIR"

# Copy new files. The runner goes first: from here on it can also return the database.
RESTORE_CODE=true
install_runner "$EXTRACT_DIR"
replace_files "$EXTRACT_DIR" 2>>"$LOG_FILE"

# Copy .env.local into standalone dir
STANDALONE_DIR="$INSTALL_DIR/.next/standalone/admin-panel"
[ -f "$STANDALONE_DIR/server.js" ] || STANDALONE_DIR="$INSTALL_DIR/.next/standalone"
if [ -d "$STANDALONE_DIR" ] && [ -f "$INSTALL_DIR/.env.local" ]; then
  cp "$INSTALL_DIR/.env.local" "$STANDALONE_DIR/.env.local"
fi

if [ -d "$STANDALONE_DIR" ]; then
  link_into_standalone "$INSTALL_DIR/.next/static" "$STANDALONE_DIR/.next/static"
  link_into_standalone "$INSTALL_DIR/public" "$STANDALONE_DIR/public"
fi

log "Files swapped"
fi

# ===== STEP 8: RUN MIGRATIONS =====

# Past this point a signal would leave the database result unknown, so the run goes on to its end.
trap '' HUP INT TERM
write_progress "migrating" 75 "Running database migrations..."
log "Running migrations..."
MIGRATION_ERRORS=0
MIGRATION_CAUSE=""
MIGRATION_FAILED_FILE=""
MIGRATION_PENDING_COUNT=0

# migration-batch:start
# All pending migrations of this release go to apply_migration in ONE call, so
# PostgreSQL runs them in one transaction: an error in any file rolls back every
# file and every registry row. Each file runs in its own block so the error
# names it. The RPC records the last version; the batch records the others.
build_migration_batch() {
  local output="$1" quote last version
  shift
  quote="sellf_$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
  last="${!#}"
  : > "$output"
  [[ " $* " != *" $RETURN_TO_MIGRATION "* ]] || echo "$RESET_RPC_LIMIT" >"$output"
  for version in "$@"; do
    if grep -qF "\$${quote}" "$INSTALL_DIR/supabase/migrations/$version.sql"; then
      log "ERROR: Migration $version contains the batch quote; retry the update"
      return 1
    fi
    {
      printf 'DO $%s_block$\nBEGIN\nEXECUTE $%s_sql$\n' "$quote" "$quote"
      cat "$INSTALL_DIR/supabase/migrations/$version.sql"
      printf '\n$%s_sql$;\nEXCEPTION WHEN OTHERS THEN\n' "$quote"
      printf "  RAISE EXCEPTION 'Migration %% failed: %%', '%s', SQLERRM USING ERRCODE = SQLSTATE;\n" "$version"
      printf 'END\n$%s_block$;\n' "$quote"
      if [ "$version" != "$last" ]; then
        printf "INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('%s', '%s');\n" \
          "${version%%_*}" "${version#*_}"
      fi
    } >> "$output" || return 1
  done
}

# Prints all, none, "<present> <pending>" or unreadable for the pending versions
# (log lines go to stderr so only the state reaches the caller).
pending_registry_state() {
  local status present
  if status=$(migration_rpc get_migration_status '{}') && ! jq -e -s "$REGISTRY_IS_VALID" <<< "$status" >/dev/null 2>&1; then
    log "Invalid migration status response after the migration request" >&2
    status=""
  fi
  if [ -z "$status" ] ||
    ! present=$(jq -er --arg pending "${PENDING_MIGRATIONS[*]}" '
      ($pending | split(" ") | map(split("_")[0])) as $wanted
      | [.[] | .version | split("_")[0]] as $have
      | [$wanted[] | select(. as $w | $have | index($w))] | length' <<< "$status" 2>/dev/null); then
    log "Migration registry could not be read after the migration request" >&2
    echo unreadable
    return
  fi
  if [ "$present" -eq "$MIGRATION_PENDING_COUNT" ]; then
    log "Migration registry shows all $MIGRATION_PENDING_COUNT migrations applied" >&2
    echo all
  elif [ "$present" -eq 0 ]; then
    log "Migration registry shows none of the $MIGRATION_PENDING_COUNT migrations applied" >&2
    echo none
  else
    log "Migration registry shows $present of $MIGRATION_PENDING_COUNT migrations applied" >&2
    echo "$present $MIGRATION_PENDING_COUNT"
  fi
}

restore_rpc() {
  local attempt payload='{"preview":false}'
  if [ "${MANUAL_RETURN:-false}" = true ]; then
    payload=$(jq -ce '{preview:false,confirmed:.}' <<<"$DB_PREVIEW") || return 1
  fi
  for attempt in 1 2 3; do
    if migration_rpc sellf_return "$payload"; then return 0; fi
    # Only an absent PostgREST catalog entry guarantees no execution.
    jq -e '.code=="PGRST202"' "$TMP_DIR/migration-response.json" >/dev/null 2>&1 || return 1
    sleep 1
  done
  return 1
}

return_database() {
  local why="${RETURN_GAP:-}"
  DB_MESSAGE=""
  [ -n "${DB_FILE:-}${DB_EXPORT_STATE:-}" ] || return 0
  [ "$MIGRATION_PENDING_COUNT" -gt 0 ] ||
    { matching_backup && jq -e --arg v "${RETURN_TO_MIGRATION%%_*}" 'any(.[]; .version | startswith($v))' <<<"$APPLIED" >/dev/null; } || return 0
  DB_MESSAGE=" Database remains upgraded.${DB_FILE:+ Backup: $DB_FILE}${DB_EXPORT_STATE:+ No backup file (SQLSTATE $DB_EXPORT_STATE).}"
  if [ "$DB_RETURN" = true ] && [ ! -f "$TMP_DIR/no-return" ]; then
    "$PM2_BIN" stop "$PM2_NAME" >>"$LOG_FILE" 2>&1 || true
    if [[ "$(pm2_status || true)" =~ ^(none|stopped|errored|errored,stopped)$ ]]; then
      local response rc status
      DB_UNKNOWN=true
      if response=$(restore_rpc) &&
        jq -e '.restored == true' <<<"$response" >/dev/null; then
        DB_MESSAGE=" Database restored."
      else
        why=$(jq -r "$RETURN_NAMES"'
          select(.code | strings | test("^[0-9A-Z]{5}$")) | .code as $code
          | [select($code == "P0001") | .message | strings
              | capture("^(?<kind>Unexpected structure|Structure changed|Data changed): (?<name>[\\s\\S]+)")][0]
          | if . == null then "the database refused the return (SQLSTATE \($code))"
            elif .kind == "Data changed" then "shop data changed in \(.name | object)"
            else .name | differs end' "$TMP_DIR/migration-response.json" 2>/dev/null) || why=""
        why=${why:-the database did not confirm the return}
        # A dropped connection can leave the transaction executing until its timeout.
        read -r rc status <"$TMP_DIR/migration-response.status" || rc=1
        local reply="$TMP_DIR/migration-response.json"
        if [ "$rc" != 0 ] || [ "$status" = 200 ] ||
          { [[ "$status" = 5* ]] && ! jq -e '.code | strings | test("^[0-9A-Z]{5}$")' "$reply" >/dev/null 2>&1; }; then
          sleep 121
        fi
        if [ "${MANUAL_RETURN:-false}" = true ] &&
          jq -e '.message=="Data changed since preview"' "$reply" >/dev/null 2>&1; then
          DB_MESSAGE+=" Shop data changed during the return. Run the command again to review the changes and create a fresh backup."
        fi
        local state
        state=$(pending_registry_state)
        if [ "$state" = none ] && ! database_returned; then state=unverified; fi
        case "$state" in
          none) DB_MESSAGE=" Database restored." ;;
          all) ;;
          *)
            FAILURE=(migration_state_unknown "Database return could not be verified. Application stopped.${DB_FILE:+ Backup: $DB_FILE}")
            return 0 ;; # DB_UNKNOWN stays true; end_change may be the caller
        esac
      fi
      DB_UNKNOWN=false
    else
      why="PM2 did not confirm that the new version stopped"
    fi
  fi
  if [ "${MANUAL_RETURN:-false}" != true ] && [[ "$DB_MESSAGE" == " Database remains upgraded."* ]]; then
    DB_MESSAGE=" Database remains upgraded.${why:+ Automatic database return is not available: $why.}${DB_MESSAGE#*upgraded.}"
  fi
  log "$DB_MESSAGE" || true # a full disk must not stop a return the database has finished
}

# The reason names an object or an SQLSTATE; no other text of a database answer is shown.
RETURN_NAMES='def object: split(":") | .[0:(if .[0] == "dependency" then 3 else 2 end)] | join(":") | gsub("[[:cntrl:]]"; " ") | .[0:200];
  def differs: "the database differs from this release at " + object;'

# Asks a fresh return point whether it would refuse. An unreadable answer does not stop the update.
check_return_point() {
  local preview
  [ "$DB_RETURN" = true ] && [ -z "$RETURN_GAP" ] || return 0
  preview=$(export_rpc sellf_return '{"preview":true}') &&
    RETURN_GAP=$(jq -er "$RETURN_NAMES"' select(has("reason")) | .reason // "" | if . == "" then . else differs end' <<<"$preview" 2>/dev/null) ||
    RETURN_UNCONFIRMED=true
}

if [ "${MANUAL_RETURN:-false}" = true ]; then
  if [ "${CODE_ONLY:-false}" = true ]; then
    echo "Database already at $RETURN_FROM. Restoring the matching code." || true
  else
    PENDING_MIGRATIONS=("$RETURN_TO_MIGRATION")
    MIGRATION_PENDING_COUNT=1
    DB_RETURN=true
    return_database
    [ "$DB_UNKNOWN" != true ] || exit 1
    echo "$DB_MESSAGE" || true
    [ "$DB_MESSAGE" = " Database restored." ] || cancel_change database_backup_failed "Database return refused."
  fi
  RESTORE_CODE=true
  exit 0
fi

MIGRATION_UNKNOWN=""
if [ "$APPLIED_STATE" = ok ] && [ -d "$INSTALL_DIR/supabase/migrations" ]; then
  MIGRATION_SKIPPED=0
  PENDING_MIGRATIONS=()

  # Exactly the release's file list, read on descriptor 3.
  while IFS= read -r VERSION <&3; do
    [ -n "$VERSION" ] || continue
    # The database records timestamps independently of migration names.
    if jq -e --arg v "${VERSION%%_*}" \
      'any(.[]; (.version | split("_")[0]) == $v)' <<< "$APPLIED" >/dev/null 2>&1; then
      MIGRATION_SKIPPED=$((MIGRATION_SKIPPED + 1))
      continue
    fi
    # Versions are embedded in the batch SQL; the RPC accepts only this format.
    if ! [[ "$VERSION" =~ ^[0-9]{14}_[a-z0-9_]+$ ]]; then
      MIGRATION_CAUSE="Migration file name $VERSION is not in the YYYYMMDDHHMMSS_name format"
      MIGRATION_ERRORS=1
      break
    fi
    PENDING_MIGRATIONS+=("$VERSION")
  done 3<<< "$RELEASE_MIGRATIONS"
  MIGRATION_PENDING_COUNT=${#PENDING_MIGRATIONS[@]}

  # A failure is "definite" only when the request never left this server. Any
  # answer to a sent request, a database error included, may have followed a
  # COMMIT (or come from a gateway), so the registry settles it.
  MIGRATION_OUTCOME_CERTAIN=true
  if [ "$MIGRATION_ERRORS" -eq 0 ] && [ "$MIGRATION_PENDING_COUNT" -gt 0 ]; then
    BATCH_FILE="$TMP_DIR/migration-batch.sql"
    PAYLOAD_FILE="$TMP_DIR/migration-payload.json"
    LAST_MIGRATION="${PENDING_MIGRATIONS[$((MIGRATION_PENDING_COUNT - 1))]}"
    log "Applying $MIGRATION_PENDING_COUNT migrations in one transaction: ${PENDING_MIGRATIONS[*]}"
    # SQL and JSON travel through files, never as large process arguments.
    if ! build_migration_batch "$BATCH_FILE" "${PENDING_MIGRATIONS[@]}" 2>>"$LOG_FILE" ||
      ! prepare_request "$BATCH_FILE" "$LAST_MIGRATION" "$PAYLOAD_FILE"; then
      MIGRATION_CAUSE="The migration request could not be prepared"
      MIGRATION_ERRORS=1
    else
      if [ -n "$DB_FILE$DB_EXPORT_STATE" ] && [ "${PENDING_MIGRATIONS[*]}" = "$RETURN_TO_MIGRATION" ] &&
        [ -f "$DB_SQL/${RETURN_FROM_MIGRATION%%_*}.gz" ] &&
        jq -e --arg v "${RETURN_FROM_MIGRATION%%_*}" 'any(.[]; .version | startswith($v))' <<<"$APPLIED" >/dev/null &&
        matching_backup && with_return_point; then
        DB_RETURN=true
      else
        if ! matching_backup || ! jq -e --arg v "${RETURN_FROM_MIGRATION%%_*}" 'any(.[]; .version | startswith($v))' <<<"$APPLIED" >/dev/null; then
          RETURN_GAP="this update did not start from $RETURN_FROM"
        elif [ "${PENDING_MIGRATIONS[*]}" != "$RETURN_TO_MIGRATION" ]; then
          RETURN_GAP="this release has no return point for these database changes"
        elif [ -z "$DB_FILE$DB_EXPORT_STATE" ]; then
          RETURN_GAP="no database copy was made"
        else
          RETURN_GAP="the updater could not prepare the return point"
        fi
        log "Automatic database return unavailable: $RETURN_GAP.${DB_FILE:+ Backup: $DB_FILE}"
      fi
    fi
    if [ "$MIGRATION_ERRORS" -ne 0 ]; then :
    elif DB_UNKNOWN=true;  ! RESULT=$(apply_with_backup); then
      read -r RPC_EXIT RPC_STATUS < "$TMP_DIR/migration-response.status" || { RPC_EXIT=1; RPC_STATUS=000; }
      MIGRATION_CAUSE=$(jq -r 'if type == "object" and (.message | type) == "string" then .message else empty end' \
        "$TMP_DIR/migration-response.json" 2>/dev/null || true)
      # curl exit 6/7: name resolution or connection failed, nothing was sent.
      case "$RPC_EXIT" in
        6|7) MIGRATION_CAUSE="The database API could not be reached (curl exit $RPC_EXIT)" ;;
        0) MIGRATION_CAUSE="${MIGRATION_CAUSE:-The database API answered HTTP $RPC_STATUS}"
           MIGRATION_OUTCOME_CERTAIN=false ;;
        *) MIGRATION_CAUSE="The connection to the database API failed before a response arrived (curl exit $RPC_EXIT)"
           MIGRATION_OUTCOME_CERTAIN=false ;;
      esac
      MIGRATION_ERRORS=1
    elif ! OUTCOME=$(jq -er -s '
      if length != 1 then error("Expected one result")
      else .[0] |
        if type != "object" then error("Expected an object")
        elif (.success | type) != "boolean" then error("Expected success boolean")
        elif has("skipped") and (.skipped | type) != "boolean" then error("Expected skipped boolean")
        elif .success == false then "failed"
        elif .skipped == true then "skipped"
        else "applied"
        end
      end' <<< "$RESULT" 2>/dev/null); then
      MIGRATION_CAUSE="The migration RPC returned an invalid response (see the upgrade log)"
      MIGRATION_ERRORS=1
      MIGRATION_OUTCOME_CERTAIN=false
    elif [ "$OUTCOME" = failed ]; then
      MIGRATION_CAUSE=$(jq -r '.message | if type == "string" then . else "The migration RPC reported a failure" end' <<< "$RESULT")
      MIGRATION_ERRORS=1
      MIGRATION_OUTCOME_CERTAIN=false
    elif [ "$OUTCOME" = skipped ]; then
      # Nothing ran: another process recorded the last version after the status check.
      MIGRATION_CAUSE="The migration registry changed during the update"
      MIGRATION_ERRORS=1
      MIGRATION_OUTCOME_CERTAIN=false
    else
      log "Migrations applied: $LAST_MIGRATION"
    fi
    [ ! -s "$TMP_DIR/no-return" ] || RETURN_GAP="the database rejected the return point (SQLSTATE $(cat "$TMP_DIR/no-return"))"
  fi

  # An uncertain outcome is settled by the registry: all versions -> applied,
  # none (read twice) -> rolled back, anything else (unreadable, malformed,
  # partial) -> unknown.
  if [ "$MIGRATION_ERRORS" -gt 0 ] && [ "$MIGRATION_OUTCOME_CERTAIN" = false ]; then
    # Read the error before the registry request replaces the response files.
    RECHECK_SECONDS=70 # 50s statement, 10s connection pool, 10s margin
    if export_error >/dev/null && jq -se 'length==1' "$TMP_DIR/migration-response.json" >/dev/null; then RECHECK_SECONDS=15; fi
    MIGRATION_STATE=$(pending_registry_state)
    if [ "$MIGRATION_STATE" = none ]; then
      sleep "${MIGRATION_RECHECK_SECONDS:-$RECHECK_SECONDS}"
      MIGRATION_STATE=$(pending_registry_state)
    fi
    case "$MIGRATION_STATE" in
      all)
        log "WARNING: the migration response was not usable, but the registry shows all $MIGRATION_PENDING_COUNT migrations applied; continuing with the new version"
        MIGRATION_ERRORS=0 ;;
      none) ;;
      *) MIGRATION_UNKNOWN="$MIGRATION_STATE" ;;
    esac
  fi
  if [ -z "$MIGRATION_UNKNOWN" ]; then
    [ "$MIGRATION_ERRORS" -gt 0 ] || DB_MIGRATED=true
    DB_UNKNOWN=false
  fi
  MIGRATION_CAUSE=$(printf '%s' "$MIGRATION_CAUSE" | tr -d '\000-\037' | cut -c1-300)
  MIGRATION_FAILED_FILE=$(printf '%s' "$MIGRATION_CAUSE" | sed -n 's/^Migration \([0-9]\{14\}_[a-z0-9_]*\) failed: .*/\1/p')
  if [ "$MIGRATION_ERRORS" -eq 0 ]; then
    MIGRATION_COUNT=$MIGRATION_PENDING_COUNT
  else
    MIGRATION_COUNT=0
    if [ -n "$MIGRATION_UNKNOWN" ]; then
      log "ERROR: Migration outcome unknown: $MIGRATION_CAUSE"
    else
      log "ERROR: Migrations rolled back: $MIGRATION_CAUSE"
    fi
  fi
  log "Migrations complete: $MIGRATION_COUNT applied, $MIGRATION_SKIPPED already applied, $MIGRATION_ERRORS errors"
else
  MIGRATION_ERRORS=1
  MIGRATION_CAUSE="Supabase connection settings or the migration directory are missing"
  log "Migrations incomplete (missing Supabase config or migration directory)"
fi
# migration-batch:end

if [ -n "$MIGRATION_UNKNOWN" ]; then
  # Neither the old nor the new code may run against a database whose state is
  # not known; the application stays stopped (PM2 was stopped before the swap).
  if [ "$MIGRATION_UNKNOWN" = unreadable ]; then
    REGISTRY_TEXT="could not be read afterwards"
  else
    REGISTRY_TEXT="shows ${MIGRATION_UNKNOWN% *} of ${MIGRATION_UNKNOWN#* } migrations of this release applied"
  fi
  FIRST_PENDING="${PENDING_MIGRATIONS[0]%%_*}"
  LAST_PENDING="${LAST_MIGRATION%%_*}"
  log "ERROR: Migration outcome unknown; application left stopped"
  cancel_change migration_state_unknown "The result of the database migration is unknown: ${MIGRATION_CAUSE%.}. The migration registry $REGISTRY_TEXT. The application was left stopped so that neither the old nor the new version runs against a database in an unknown state. Check supabase_migrations.schema_migrations for versions $FIRST_PENDING to $LAST_PENDING: if all $MIGRATION_PENDING_COUNT are present, run the update again (it skips them and starts the new version); if none is present, run the update again or restore the previous code from $BACKUP_DIR; if only some are present, restore the database from your latest backup first. Maintenance mode stays on (file $MAINTENANCE_FILE), so the shop takes no orders even if the application is started; a successful update removes it, or delete it yourself once the database is checked: rm $MAINTENANCE_FILE" \
    cause "$MIGRATION_CAUSE"
fi

if [ "$MIGRATION_ERRORS" -gt 0 ]; then
  log "ERROR: Migrations failed; restoring previous code before restarting the shop"
  write_progress "rolling_back" 85 "Database migration failed. Restoring previous code..."
  MIGRATION_MESSAGE="Database migration failed: ${MIGRATION_CAUSE%.}."
  if [ "$MIGRATION_PENDING_COUNT" -gt 0 ]; then
    MIGRATION_MESSAGE="$MIGRATION_MESSAGE All $MIGRATION_PENDING_COUNT pending migrations of this release were rolled back together; the database is as it was before the update."
  else
    MIGRATION_MESSAGE="$MIGRATION_MESSAGE No migration of this release was applied."
  fi
  cancel_change migration_failed "$MIGRATION_MESSAGE" cause "$MIGRATION_CAUSE" migration "$MIGRATION_FAILED_FILE"
fi

# ===== STEP 9: START PM2 =====
# The shop is still stopped, so the share locks of the preview delay no request.
[ "${MIGRATION_PENDING_COUNT:-0}" -eq 0 ] || check_return_point

write_progress "restarting" 90 "Starting application..."
log "Starting PM2 process..."

SERVER_JS="$STANDALONE_DIR/server.js"
HEALTH_OK=false
START_ERROR="health check timeout"
if [ ! -f "$SERVER_JS" ]; then
  START_ERROR="server.js not found"
elif ! load_pm2_environment; then
  START_ERROR="could not load PM2 environment"
else
  "$PM2_BIN" delete "$PM2_NAME" >> "$LOG_FILE" 2>&1 || true
  cd "$STANDALONE_DIR"
  if start_app server.js "$PORT"; then HEALTH_OK=true; fi
fi

if [ "$HEALTH_OK" = "true" ]; then
  finish_change success
  save_code=""
  save_pm2 || save_code=pm2_save_failed
  done_message="Upgrade to ${TAG_NAME} completed successfully!"
  if [ "${MIGRATION_PENDING_COUNT:-0}" -gt 0 ] && [ -n "${RETURN_GAP:-}${RETURN_UNCONFIRMED:-}" ]; then
    if [ -n "${RETURN_GAP:-}" ]; then
      done_message+=" Automatic database return is not available: $RETURN_GAP."
    else
      done_message+=" Automatic database return was not confirmed."
    fi
    done_message+="${DB_FILE:+ Backup: $DB_FILE}${DB_EXPORT_STATE:+ No backup file (SQLSTATE $DB_EXPORT_STATE).}"
    log "$done_message"
  fi
  write_progress "done" 100 "$done_message" "$save_code"
  log "Upgrade complete! Version: $TAG_NAME"
else
  log "ERROR: $START_ERROR — rolling back!"
  write_progress "rolling_back" 95 "Error: $START_ERROR. Rolling back..."
  cancel_change start_failed "Upgrade failed: $START_ERROR."
fi

# firewall-check:start — extracted verbatim by tests/unit/scripts/upgrade-firewall-check.test.ts
# ===== FIREWALL CHECK =====
# Off loopback the port can be reached directly (:: is a dual-stack socket that
# accepts IPv6 and, via IPv4-mapped addresses, IPv4).
# Warn if EITHER iptables (v4) or ip6tables (v6) INPUT policy is not DROP —
# checking only one stack leaves the other one silently open.
# The check only warns: `|| true` keeps a missing policy line or a failing
# iptables (no permission, nftables-only, container) from ending the script
# under pipefail before the cleanup below.
if [ "${APP_BIND:-}" != 127.0.0.1 ] && command -v ip6tables >/dev/null 2>&1; then
  FW_POLICY_V6=$(ip6tables -S INPUT 2>/dev/null | grep '^-P INPUT' | awk '{print $3}' || true)
  if [ "$FW_POLICY_V6" != "DROP" ]; then
    log "WARN: ip6tables INPUT policy = ${FW_POLICY_V6:-UNKNOWN}. Port ${PORT} may be exposed directly over IPv6. Run: ./local/setup-firewall.sh <ssh_alias>"
  fi
fi
if [ "${APP_BIND:-}" != 127.0.0.1 ] && command -v iptables >/dev/null 2>&1; then
  FW_POLICY_V4=$(iptables -S INPUT 2>/dev/null | grep '^-P INPUT' | awk '{print $3}' || true)
  if [ "$FW_POLICY_V4" != "DROP" ]; then
    log "WARN: iptables INPUT policy = ${FW_POLICY_V4:-UNKNOWN}. Port ${PORT} may be exposed directly over IPv4. Run: ./local/setup-firewall.sh <ssh_alias>"
  fi
fi

# ===== CLEANUP =====

rm -rf "$TMP_DIR"
log "Temp files cleaned up. Backup preserved at $BACKUP_DIR"

if [ "$MIGRATION_ERRORS" -gt 0 ]; then
  exit 1
fi
# firewall-check:end

}
main "$@"
