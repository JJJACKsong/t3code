#!/usr/bin/env bash
# Run from outside T3. Builds the checked-out source, never pulls or resets local edits.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/fork-macos.sh"
LABEL=com.t3tools.t3code.service
DOMAIN="gui/$(id -u)"
SERVICE_TARGET="$DOMAIN/$LABEL"
T3_HOME="$HOME/.t3"
PLIST_PATH="$HOME/Library/LaunchAgents/$LABEL.plist"
APP_DEST="/Applications/T3 Code Fork.app"
UV_POOL_SIZE="${T3_UV_THREADPOOL_SIZE:-32}"
VERSION=$(cd "$REPO_ROOT" && node -p "require('./apps/server/package.json').version")
APP_SRC="" CLI_SRC="" MODE="" DRY_RUN=0

is_inside_t3_process_tree() {
  if [ -n "${T3_BOOT_SERVICE_UNIT:-}" ] || [ -n "${T3_ACP_MCP_NODE:-}" ]; then
    return 0
  fi
  local pid="$$"
  local hops=0
  while [ -n "${pid}" ] && [ "${pid}" -gt 1 ] && [ "${hops}" -lt 32 ]; do
    local info ppid cmd
    info="$(ps -o ppid=,comm= -p "${pid}" 2>/dev/null || true)"
    [ -n "${info}" ] || return 0
    ppid="$(printf '%s' "${info}" | awk '{print $1}')"
    cmd="$(printf '%s' "${info}" | sed -E 's/^[[:space:]]*[0-9]+[[:space:]]+//')"
    case "${cmd}" in
      *"T3 Code Fork.app"*|*/t3|*/t3-acp-mcp-bridge)
        return 0
        ;;
    esac
    [ -n "${ppid}" ] && [ "${ppid}" != "${pid}" ] || break
    pid="${ppid}"
    hops=$((hops + 1))
  done
  [ "$pid" != 1 ]
}

usage() {
  echo "Usage: $0 --build | --build-only | --verify-only | --app APP --cli DIR_OR_ARCHIVE [--version VERSION] [--dry-run]"
  echo "  --build       Build current checkout, sign, wait for idle, install and verify."
  echo "  --build-only  Build, sign and validate temporary copies without installing."
  echo "  --verify-only Check the installed app, runtime, desktop and T3 Connect."
}
while [ "$#" -gt 0 ]; do
  case "$1" in
    --build|--build-only|--verify-only) test -z "$MODE"; MODE="$1"; shift ;;
    --app) APP_SRC="${2:?missing app}"; shift 2 ;;
    --cli) CLI_SRC="${2:?missing runtime}"; shift 2 ;;
    --version) VERSION="${2:?missing version}"; shift 2 ;;
    --sign) test "${2:-}" = "T3 Fork Local Signing" || exit 2; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
if [ -z "$MODE" ]; then
  [ -d "$APP_SRC" ] && [ -e "$CLI_SRC" ] || { usage >&2; exit 2; }
elif [ -n "$APP_SRC$CLI_SRC" ]; then
  usage >&2; exit 2
fi
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]] || exit 2
[[ "${T3CODE_HOME:-$T3_HOME}" == "$T3_HOME" && "$(uname -m)" == arm64 ]] || exit 2
VERSIONS_DIR="$T3_HOME/runtime/versions"
TARGET_DIR="$VERSIONS_DIR/$VERSION"
test -f "$PLIST_PATH"
resolve_signer
if [ "$DRY_RUN" = 1 ]; then
  echo "Plan: ${MODE:-paired artifacts} $VERSION / T3 Fork Local Signing / Connect checks"
  echo "Installation requires idle tasks and healthy resource checks."
  exit 0
fi
if [[ "$MODE" != --verify-only && "$MODE" != --build-only ]]; then
  if is_inside_t3_process_tree; then
    echo "Run from a terminal outside T3 to avoid stopping this session." >&2
    exit 1
  fi
fi
guard_step "Verify local T3 macOS fork release"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/t3-fork.XXXXXXXX")
LOCK="$T3_HOME/runtime/.fork-update-lock"
LOCKED=0
cleanup() {
  rm -rf "$WORK"
  if [ "$LOCKED" = 1 ]; then rmdir "$LOCK"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
prepare_connect
if [ "$MODE" = --verify-only ]; then
  verify_pair "$APP_DEST" "$TARGET_DIR"
  verify_live || exit 1
  echo "Verified installed signature, desktop, Connect authentication and reachability."
  exit 0
fi
mkdir "$LOCK" || { echo "Another update may be running: $LOCK" >&2; exit 1; }
LOCKED=1
if [ -n "$MODE" ]; then
  APP_SRC="$WORK/out/mac-arm64/T3 Code Fork.app"
  CLI_SRC="$WORK/runtime"
  build_fork
fi
guard_step "Stage and codesign T3 macOS app and runtime"

# Track staging & backup paths for deterministic cleanup / rollback.
APP_STAGE=""
CLI_STAGE=""
PLIST_STAGE=""
APP_BACKUP=""
CLI_BACKUP=""
PLIST_BACKUP=""
SWAPPED=0
STOPPED_SERVICE=0

sign_app_bundle() {
  local bundle="$1"
  local identity="$2"
  # Sign nested Mach-O helpers/frameworks inside-out before signing the outer .app bundle
  # so existing entitlements on nested helpers are preserved where applicable.
  if [ -d "${bundle}/Contents/Frameworks" ]; then
    while IFS= read -r -d '' item; do
      codesign --force --preserve-metadata=entitlements --sign "${identity}" "${item}"
    done < <(find "${bundle}/Contents/Frameworks" -maxdepth 2 \( -name '*.app' -o -name '*.framework' -o -name '*.dylib' \) -print0 | sort -rz)
  fi
  codesign --force --preserve-metadata=entitlements --sign "${identity}" "${bundle}"
  codesign --verify --deep --strict "${bundle}"
}

rollback() {
  local rc=$?
  trap - EXIT
  if [ "${rc}" -ne 0 ]; then
    set +e
    echo "ERROR: install failed (exit ${rc}); rolling back..." >&2
    if [ "${SWAPPED}" -eq 1 ]; then
      launchctl bootout --wait "${SERVICE_TARGET}" 2>/dev/null || launchctl bootout "${SERVICE_TARGET}" 2>/dev/null || true
      if [ -n "${CLI_BACKUP}" ] && [ -e "${CLI_BACKUP}" ]; then
        rm -rf "${TARGET_DIR}"
        mv "${CLI_BACKUP}" "${TARGET_DIR}" || true
      fi
      if [ -n "${APP_BACKUP}" ] && [ -e "${APP_BACKUP}" ]; then
        rm -rf "${APP_DEST}"
        mv "${APP_BACKUP}" "${APP_DEST}" || true
      fi
      if [ -n "${PLIST_BACKUP}" ] && [ -f "${PLIST_BACKUP}" ]; then
        mv "${PLIST_BACKUP}" "${PLIST_PATH}" || true
      fi
    fi
    if [ "${STOPPED_SERVICE}" -eq 1 ] && [ -f "${PLIST_PATH}" ]; then
      echo "Restoring previous LaunchAgent..." >&2
      launchctl enable "${SERVICE_TARGET}" 2>/dev/null || true
      launchctl bootstrap "${DOMAIN}" "${PLIST_PATH}" || echo "Check LaunchAgent restoration" >&2
      open "$APP_DEST"
    fi
  fi
  [ -n "${APP_STAGE}" ] && rm -rf "${APP_STAGE}" 2>/dev/null || true
  [ -n "${CLI_STAGE}" ] && rm -rf "${CLI_STAGE}" 2>/dev/null || true
  [ -n "${PLIST_STAGE}" ] && rm -f "${PLIST_STAGE}" 2>/dev/null || true
  cleanup
  exit "${rc}"
}
trap rollback EXIT

# 1. Stage, sign, and verify ALL candidate artifacts BEFORE stopping the running service.
echo "[1/5] Staging and verifying candidate artifacts (service still running)..."
if [ -n "${APP_SRC}" ]; then
  if [ "$MODE" = --build-only ]; then
    APP_STAGE="$WORK/test.app"
  else
    APP_STAGE=$(mktemp -d "/Applications/.T3-Code-Fork.staging.XXXXXXXX")
  fi
  ditto "${APP_SRC}" "${APP_STAGE}"
  if [ -n "${SIGN_ID}" ]; then
    sign_app_bundle "${APP_STAGE}" "${SIGN_ID}"
  fi
fi

if [ -n "${CLI_SRC}" ]; then
  if [ "$MODE" = --build-only ]; then
    CLI_STAGE="$WORK/test-runtime"
    mkdir "$CLI_STAGE"
  else
    CLI_STAGE="$(mktemp -d "${VERSIONS_DIR}/.staging-fork-XXXXXX")"
  fi
  if [ -f "${CLI_SRC}" ]; then
    tar -xzf "${CLI_SRC}" -C "${CLI_STAGE}" --strip-components=1
  else
    ditto "${CLI_SRC}" "${CLI_STAGE}"
  fi
  if [ ! -x "${CLI_STAGE}/t3" ]; then
    echo "Error: staged runtime missing executable 't3' in ${CLI_STAGE}" >&2
    exit 1
  fi
  if [ -n "${SIGN_ID}" ]; then
    codesign --force --sign "${SIGN_ID}" "${CLI_STAGE}/t3"
    codesign --verify --strict "${CLI_STAGE}/t3"
    if [ -x "${CLI_STAGE}/resource-monitor/t3-resource-monitor" ]; then
      codesign --force --sign "${SIGN_ID}" "${CLI_STAGE}/resource-monitor/t3-resource-monitor"
      codesign --verify --strict "${CLI_STAGE}/resource-monitor/t3-resource-monitor"
    fi
  fi
  printf '%s\n' "${VERSION}" > "${CLI_STAGE}/.install-complete"
fi

if [ -f "${PLIST_PATH}" ]; then
  verify_pair "$APP_STAGE" "$CLI_STAGE"
  if [ "$MODE" = --build-only ]; then
    if [ -n "${T3_FORK_EXPORT_DIR:-}" ]; then
      mkdir -m 700 "$T3_FORK_EXPORT_DIR"
      mv "$APP_STAGE" "$T3_FORK_EXPORT_DIR/T3 Code Fork.app"
      mv "$CLI_STAGE" "$T3_FORK_EXPORT_DIR/runtime"
    fi
    echo "Build-only checks passed. Live install unchanged."
    exit 0
  fi
  plutil -lint "${PLIST_PATH}" >/dev/null
  PLIST_STAGE="$(mktemp "${PLIST_PATH}.staging.XXXXXX")"
  cp -p "$PLIST_PATH" "$WORK/original.plist"
  /usr/bin/python3 -B - "$WORK/original.plist" "${PLIST_STAGE}" "${TARGET_DIR}/t3" "${UV_POOL_SIZE}" "$([ -n "${CLI_SRC}" ] && echo 1 || echo 0)" <<'PY'
import plistlib, sys
src, dst, bin_path, pool_size, update_prog = sys.argv[1:6]
with open(src, "rb") as f:
    data = plistlib.load(f)
if update_prog == "1":
    if "Program" in data:
        data["Program"] = bin_path
    args = list(data.get("ProgramArguments") or [])
    if args:
        args[0] = bin_path
    else:
        args = [bin_path, "__service-launcher"]
    data["ProgramArguments"] = args
env = dict(data.get("EnvironmentVariables") or {})
env["UV_THREADPOOL_SIZE"] = str(pool_size)
env["T3CODE_FORK_PAIRED"] = "1"
data["EnvironmentVariables"] = env
with open(dst, "wb") as f:
    plistlib.dump(data, f)
PY
  plutil -lint "${PLIST_STAGE}" >/dev/null
fi

test -f "$PLIST_STAGE"
while true; do
  wait_idle
  guard_step "Install signed T3 app and runtime after idle"
  # A long wait may have spanned another install or a new task.
  cmp -s "$PLIST_PATH" "$WORK/original.plist" || { echo "LaunchAgent changed, retry." >&2; exit 1; }
  n=$(task_count)
  [ "$n" = 0 ] || continue
  echo "[2/5] Closing the desktop after idle checks..."
  pid=$(desktop_pid)
  if [ -n "$pid" ]; then
    osascript -e 'tell application "/Applications/T3 Code Fork.app" to quit'
    for _ in {1..20}; do
      pid=$(desktop_pid)
      [ -n "$pid" ] || break
      sleep 1
    done
    [ -z "$pid" ] || { echo "T3 is still running" >&2; exit 1; }
  fi
  # Recheck while the daemon is still serving remote devices.
  if ! n=$(task_count); then
    open "$APP_DEST"
    exit 1
  fi
  [ "$n" = 0 ] && break
  open "$APP_DEST"
done

if launchctl print "${SERVICE_TARGET}" >/dev/null 2>&1; then
  STOPPED_SERVICE=1
  launchctl bootout --wait "${SERVICE_TARGET}" 2>/dev/null || launchctl bootout "${SERVICE_TARGET}" 2>/dev/null || true
  unloaded=0
  for _ in $(seq 1 15); do
    if ! launchctl print "${SERVICE_TARGET}" >/dev/null 2>&1; then
      unloaded=1
      break
    fi
    sleep 1
  done
  if [ "${unloaded}" -ne 1 ]; then
    echo "Error: ${SERVICE_TARGET} is still loaded after bootout; aborting without modifying live files." >&2
    exit 1
  fi
fi

# 3. Swap staged artifacts into place, preserving backups for automatic rollback.
echo "[3/5] Swapping artifacts into place (with rollback backups)..."
SWAPPED=1
if [ -n "${APP_STAGE}" ]; then
  if [ -e "${APP_DEST}" ]; then
    test ! -e "/Applications/.T3-Code-Fork.prev.$$"
    APP_BACKUP="/Applications/.T3-Code-Fork.prev.$$"
    mv "${APP_DEST}" "${APP_BACKUP}"
  fi
  mv "${APP_STAGE}" "${APP_DEST}"
  APP_STAGE=""
fi

if [ -n "${CLI_STAGE}" ]; then
  if [ -e "${TARGET_DIR}" ]; then
    test ! -e "${VERSIONS_DIR}/.prev-${VERSION}-$$"
    CLI_BACKUP="${VERSIONS_DIR}/.prev-${VERSION}-$$"
    mv "${TARGET_DIR}" "${CLI_BACKUP}"
  fi
  mv "${CLI_STAGE}" "${TARGET_DIR}"
  CLI_STAGE=""
fi

if [ -n "${PLIST_STAGE}" ]; then
  test ! -e "${PLIST_PATH}.prev.$$"
  cp -p "$PLIST_PATH" "$PLIST_PATH.prev.$$"
  PLIST_BACKUP="$PLIST_PATH.prev.$$"
  mv "${PLIST_STAGE}" "${PLIST_PATH}"
  PLIST_STAGE=""
fi

# 4. Re-register LaunchAgent cleanly.
echo "[4/5] Bootstrapping LaunchAgent..."
if [ -f "${PLIST_PATH}" ]; then
  launchctl enable "${SERVICE_TARGET}" || true
  launchctl bootstrap "${DOMAIN}" "${PLIST_PATH}"
else
  echo "LaunchAgent missing" >&2
  exit 1
fi

# 5. Verify process identity, binary path, and HTTP health before discarding backups.
echo "[5/5] Verifying running service..."
if [ -f "${PLIST_PATH}" ]; then
  healthy=0
  for _ in $(seq 1 15); do
    info="$(launchctl print "${SERVICE_TARGET}" 2>/dev/null || true)"
    if [[ "$info" == *"state = running"* ]] \
      && curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:3773/ >/dev/null 2>&1; then
      if [ -z "${CLI_SRC}" ] || [[ "$info" == *"program = $TARGET_DIR/t3"$'\n'* ]]; then
        healthy=1
        break
      fi
    fi
    sleep 1
  done
  if [ "${healthy}" -ne 1 ]; then
    echo "Error: T3 service failed post-install health check on http://127.0.0.1:3773/." >&2
    exit 1
  fi
fi

# Never restart a newly healthy service just because the keychain or relay is slow.
# Structural failures above roll back. Keep recovery copies on postflight failure.
trap cleanup EXIT
verify_pair "$APP_DEST" "$TARGET_DIR"
open "$APP_DEST"
if verify_live 300; then
  [ -z "$APP_BACKUP" ] || rm -rf "$APP_BACKUP"
  [ -z "$CLI_BACKUP" ] || rm -rf "$CLI_BACKUP"
  [ -z "$PLIST_BACKUP" ] || rm -f "$PLIST_BACKUP"
  echo "Installed and verified fixed signature, desktop, Connect authentication and reachability."
  exit 0
fi
echo "Installed, but verification incomplete. Retry with --verify-only." >&2
echo "Recovery copies retained: $APP_BACKUP $CLI_BACKUP $PLIST_BACKUP" >&2
# Exit 75 (EX_TEMPFAIL) signals the outer detached wrapper: service IS healthy, do not roll back.
exit 75
