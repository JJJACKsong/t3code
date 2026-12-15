#!/usr/bin/env bash
set -euo pipefail

# Minimal safe macOS installer for a locally built T3 Code Fork (.app + CLI runtime).
# Safety invariants:
#   1. Rejects execution from inside any T3 Code ancestor process (PPID chain + env check).
#   2. Stages, extracts, signs, and verifies candidate artifacts BEFORE stopping the live service.
#   3. Confirms launchd bootout truly unloaded the service before touching live binaries.
#   4. Keeps previous App, CLI, and plist aside and automatically rolls back on any failure.
#
# Usage (run from an external terminal such as Ghostty, NOT inside T3 Code):
#   scripts/install-fork-macos.sh [--app <path-to-.app>] [--cli <path-to-tar.gz-or-dir>] \
#     [--version 0.1.12] [--sign "T3 Fork Local Signing"] [--dry-run]

LABEL="com.t3tools.t3code.service"
UID_NUM="$(id -u)"
DOMAIN="gui/${UID_NUM}"
SERVICE_TARGET="${DOMAIN}/${LABEL}"
T3_HOME="${T3CODE_HOME:-${HOME}/.t3}"
PLIST_PATH="${HOME}/Library/LaunchAgents/${LABEL}.plist"
APP_DEST="/Applications/T3 Code Fork.app"
UV_POOL_SIZE="${T3_UV_THREADPOOL_SIZE:-32}"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
DEFAULT_VERSION="$(node -e 'const fs=require("fs"); try { console.log(JSON.parse(fs.readFileSync(process.argv[1],"utf8")).version||"0.1.12"); } catch { console.log("0.1.12"); }' "${REPO_ROOT}/apps/server/package.json" 2>/dev/null || echo "0.1.12")"

APP_SRC=""
CLI_SRC=""
VERSION="${DEFAULT_VERSION}"
SIGN_ID="${T3_FORK_SIGN_IDENTITY:-}"
EXPLICIT_SIGN=0
DRY_RUN=0
FORCE_INSIDE=0

usage() {
  cat <<EOF
Usage: $(basename "$0") [options]

Options:
  --app <path>       Path to built "T3 Code Fork.app" to install into /Applications
  --cli <path>       Path to built CLI runtime (.tar.gz archive or extracted directory containing t3)
  --version <ver>    Runtime version directory name (default: ${DEFAULT_VERSION})
  --sign <identity>  macOS codesign identity (or set T3_FORK_SIGN_IDENTITY; auto-detects "T3 Fork Local Signing")
  --dry-run          Print planned actions without stopping services or modifying files
  --force-inside     Bypass the guard against running inside a T3 Code session (not recommended)
  -h, --help         Show this help
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --app) APP_SRC="${2:?missing value for --app}"; shift 2 ;;
    --cli) CLI_SRC="${2:?missing value for --cli}"; shift 2 ;;
    --version) VERSION="${2:?missing value for --version}"; shift 2 ;;
    --sign) SIGN_ID="${2:?missing value for --sign}"; EXPLICIT_SIGN=1; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --force-inside) FORCE_INSIDE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ -z "${APP_SRC}" ] && [ -z "${CLI_SRC}" ]; then
  echo "Error: specify at least one of --app or --cli." >&2
  usage >&2
  exit 2
fi

# Strictly validate --version so TARGET_DIR can never escape runtime/versions.
if [[ ! "${VERSION}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]] || [ "${VERSION}" = "." ] || [ "${VERSION}" = ".." ]; then
  echo "Error: invalid --version '${VERSION}' (allowed: [A-Za-z0-9][A-Za-z0-9._-]{0,63})." >&2
  exit 2
fi

is_inside_t3_process_tree() {
  if [ -n "${T3_BOOT_SERVICE_UNIT:-}" ] || [ -n "${T3_ACP_MCP_NODE:-}" ]; then
    return 0
  fi
  local pid="$$"
  local hops=0
  while [ -n "${pid}" ] && [ "${pid}" -gt 1 ] && [ "${hops}" -lt 32 ]; do
    local info ppid cmd
    info="$(ps -o ppid=,command= -p "${pid}" 2>/dev/null || true)"
    [ -n "${info}" ] || break
    ppid="$(printf '%s' "${info}" | awk '{print $1}')"
    cmd="$(printf '%s' "${info}" | sed -E 's/^[[:space:]]*[0-9]+[[:space:]]+//')"
    case "${cmd}" in
      *"T3 Code Fork.app"*|*"t3 __service-launcher"*|*"/t3 serve"*|*"t3 acp-mcp-bridge"*)
        return 0
        ;;
    esac
    [ -n "${ppid}" ] && [ "${ppid}" != "${pid}" ] || break
    pid="${ppid}"
    hops=$((hops + 1))
  done
  return 1
}

if [ "${FORCE_INSIDE}" -eq 0 ] && [ "${DRY_RUN}" -eq 0 ]; then
  if is_inside_t3_process_tree; then
    echo "Refusing to run from inside T3 Code: stopping ${LABEL} would terminate this session." >&2
    echo "Open an external terminal (e.g. Ghostty) and re-run this script." >&2
    exit 1
  fi
fi

if [ -n "${APP_SRC}" ] && [ ! -d "${APP_SRC}" ]; then
  echo "Error: --app path not found or not a directory: ${APP_SRC}" >&2
  exit 1
fi
if [ -n "${CLI_SRC}" ] && [ ! -e "${CLI_SRC}" ]; then
  echo "Error: --cli path not found: ${CLI_SRC}" >&2
  exit 1
fi

# Auto-detect persistent local signing certificate if not explicitly passed.
if [ -z "${SIGN_ID}" ]; then
  if security find-identity -v -p codesigning 2>/dev/null | grep -Fq '"T3 Fork Local Signing"'; then
    SIGN_ID="T3 Fork Local Signing"
  fi
elif [ "${EXPLICIT_SIGN}" -eq 1 ] && [ "${DRY_RUN}" -eq 0 ]; then
  if ! security find-identity -v -p codesigning 2>/dev/null | grep -Fq "\"${SIGN_ID}\""; then
    echo "Error: signing identity '${SIGN_ID}' not found in keychain." >&2
    exit 1
  fi
fi

VERSIONS_DIR="${T3_HOME}/runtime/versions"
TARGET_DIR="${VERSIONS_DIR}/${VERSION}"

echo "Plan:"
echo "  version     : ${VERSION}"
echo "  app         : ${APP_SRC:-<skip>} -> ${APP_DEST}"
echo "  cli         : ${CLI_SRC:-<skip>} -> ${TARGET_DIR}"
echo "  codesign    : ${SIGN_ID:-<none (ad-hoc kept; create 'T3 Fork Local Signing' cert to persist TCC)>}"
echo "  plist       : ${PLIST_PATH} (UV_THREADPOOL_SIZE=${UV_POOL_SIZE}; update ProgramArguments=$([ -n "${CLI_SRC}" ] && echo yes || echo no))"

if [ "${DRY_RUN}" -eq 1 ]; then
  echo "[dry-run] 1. Stage, sign, and verify candidate artifacts before stopping live service"
  echo "[dry-run] 2. Quit app (if --app) and launchctl bootout --wait ${SERVICE_TARGET} + confirm unloaded"
  echo "[dry-run] 3. Swap staged artifacts into place while keeping .prev backups for rollback"
  echo "[dry-run] 4. Atomically update plist (plutil -lint validated) and bootstrap ${SERVICE_TARGET}"
  echo "[dry-run] 5. Verify running PID, expected binary path, and HTTP 200 on 127.0.0.1:3773"
  exit 0
fi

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
      launchctl bootstrap "${DOMAIN}" "${PLIST_PATH}" 2>/dev/null || true
    fi
  fi
  [ -n "${APP_STAGE}" ] && rm -rf "${APP_STAGE}" 2>/dev/null || true
  [ -n "${CLI_STAGE}" ] && rm -rf "${CLI_STAGE}" 2>/dev/null || true
  [ -n "${PLIST_STAGE}" ] && rm -f "${PLIST_STAGE}" 2>/dev/null || true
  exit "${rc}"
}
trap rollback EXIT

# 1. Stage, sign, and verify ALL candidate artifacts BEFORE stopping the running service.
echo "[1/5] Staging and verifying candidate artifacts (service still running)..."
if [ -n "${APP_SRC}" ]; then
  APP_STAGE="/Applications/.T3-Code-Fork.staging.$$"
  rm -rf "${APP_STAGE}"
  ditto "${APP_SRC}" "${APP_STAGE}"
  if [ -n "${SIGN_ID}" ]; then
    sign_app_bundle "${APP_STAGE}" "${SIGN_ID}"
  fi
fi

if [ -n "${CLI_SRC}" ]; then
  mkdir -p "${VERSIONS_DIR}"
  CLI_STAGE="$(mktemp -d "${VERSIONS_DIR}/.staging-fork-XXXXXX")"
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
  "${CLI_STAGE}/t3" --version >/dev/null
  printf '%s\n' "${VERSION}" > "${CLI_STAGE}/.install-complete"
fi

if [ -f "${PLIST_PATH}" ]; then
  plutil -lint "${PLIST_PATH}" >/dev/null
  PLIST_STAGE="$(mktemp "${PLIST_PATH}.staging.XXXXXX")"
  python3 - "${PLIST_PATH}" "${PLIST_STAGE}" "${TARGET_DIR}/t3" "${UV_POOL_SIZE}" "$([ -n "${CLI_SRC}" ] && echo 1 || echo 0)" <<'PY'
import plistlib, sys
src, dst, bin_path, pool_size, update_prog = sys.argv[1:6]
with open(src, "rb") as f:
    data = plistlib.load(f)
if update_prog == "1":
    args = list(data.get("ProgramArguments") or [])
    if args:
        args[0] = bin_path
    else:
        args = [bin_path, "__service-launcher"]
    data["ProgramArguments"] = args
env = dict(data.get("EnvironmentVariables") or {})
env["UV_THREADPOOL_SIZE"] = str(pool_size)
data["EnvironmentVariables"] = env
with open(dst, "wb") as f:
    plistlib.dump(data, f)
PY
  plutil -lint "${PLIST_STAGE}" >/dev/null
fi

# 2. Stop app (if replacing) and bootout LaunchAgent; verify truly unloaded before touching live files.
echo "[2/5] Stopping service cleanly (${SERVICE_TARGET})..."
if [ -n "${APP_SRC}" ]; then
  osascript -e 'tell application "T3 Code Fork" to quit' 2>/dev/null || true
  sleep 1
fi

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
    APP_BACKUP="/Applications/.T3-Code-Fork.prev.$$"
    rm -rf "${APP_BACKUP}"
    mv "${APP_DEST}" "${APP_BACKUP}"
  fi
  mv "${APP_STAGE}" "${APP_DEST}"
  APP_STAGE=""
fi

if [ -n "${CLI_STAGE}" ]; then
  if [ -e "${TARGET_DIR}" ]; then
    CLI_BACKUP="${VERSIONS_DIR}/.prev-${VERSION}-$$"
    rm -rf "${CLI_BACKUP}"
    mv "${TARGET_DIR}" "${CLI_BACKUP}"
  fi
  mv "${CLI_STAGE}" "${TARGET_DIR}"
  CLI_STAGE=""
fi

if [ -n "${PLIST_STAGE}" ]; then
  PLIST_BACKUP="${PLIST_PATH}.prev.$$"
  cp -p "${PLIST_PATH}" "${PLIST_BACKUP}"
  mv "${PLIST_STAGE}" "${PLIST_PATH}"
  PLIST_STAGE=""
fi

# 4. Re-register LaunchAgent cleanly.
echo "[4/5] Bootstrapping LaunchAgent..."
if [ -f "${PLIST_PATH}" ]; then
  launchctl enable "${SERVICE_TARGET}" || true
  launchctl bootstrap "${DOMAIN}" "${PLIST_PATH}"
else
  echo "WARN: ${PLIST_PATH} not found; run 't3 service install' once first." >&2
fi

# 5. Verify process identity, binary path, and HTTP health before discarding backups.
echo "[5/5] Verifying running service..."
if [ -f "${PLIST_PATH}" ]; then
  healthy=0
  for _ in $(seq 1 15); do
    info="$(launchctl print "${SERVICE_TARGET}" 2>/dev/null || true)"
    if printf '%s' "${info}" | grep -q 'state = running' \
      && curl -fsS --max-time 2 http://127.0.0.1:3773/ >/dev/null 2>&1; then
      if [ -z "${CLI_SRC}" ] || printf '%s' "${info}" | grep -Fq "program = ${TARGET_DIR}/t3"; then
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

# Verification succeeded: remove rollback backups.
[ -n "${APP_BACKUP}" ] && rm -rf "${APP_BACKUP}" 2>/dev/null || true
[ -n "${CLI_BACKUP}" ] && rm -rf "${CLI_BACKUP}" 2>/dev/null || true
[ -n "${PLIST_BACKUP}" ] && rm -f "${PLIST_BACKUP}" 2>/dev/null || true
echo "OK: installed cleanly and verified running on http://127.0.0.1:3773/."
