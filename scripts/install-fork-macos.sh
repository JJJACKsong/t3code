#!/usr/bin/env bash
set -euo pipefail

# Minimal safe macOS installer for a locally built T3 Code Fork (.app + CLI runtime).
# Why this exists:
#   1. Replacing ~/.t3/runtime/versions/<ver>/t3 while launchd still tracks the old binary
#      triggers LWCR mismatch (EX_CONFIG 78) on restart.
#   2. Ad-hoc signing changes CDHash every build, invalidating macOS TCC ~/Documents grants.
#   3. Running bootout from inside a T3-hosted terminal kills the caller mid-install.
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
    --sign) SIGN_ID="${2:?missing value for --sign}"; shift 2 ;;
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

if [ "${FORCE_INSIDE}" -eq 0 ] && [ "${DRY_RUN}" -eq 0 ]; then
  if [ -n "${T3_BOOT_SERVICE_UNIT:-}" ] || [ -n "${T3_ACP_MCP_NODE:-}" ]; then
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

# Auto-detect local signing certificate if not explicitly passed.
if [ -z "${SIGN_ID}" ]; then
  if security find-identity -v -p codesigning 2>/dev/null | grep -Fq '"T3 Fork Local Signing"'; then
    SIGN_ID="T3 Fork Local Signing"
  fi
fi

run() {
  if [ "${DRY_RUN}" -eq 1 ]; then
    printf '[dry-run]'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}

echo "Plan:"
echo "  version     : ${VERSION}"
echo "  app         : ${APP_SRC:-<skip>} -> ${APP_DEST}"
echo "  cli         : ${CLI_SRC:-<skip>} -> ${T3_HOME}/runtime/versions/${VERSION}"
echo "  codesign    : ${SIGN_ID:-<none (ad-hoc kept; create 'T3 Fork Local Signing' cert to persist TCC)>}"
echo "  plist       : ${PLIST_PATH} (UV_THREADPOOL_SIZE=${UV_POOL_SIZE})"

# 1. Stop desktop app (if replacing) and cleanly bootout LaunchAgent BEFORE modifying binaries.
if [ -n "${APP_SRC}" ]; then
  echo "[1/5] Quitting T3 Code Fork desktop app..."
  run osascript -e 'tell application "T3 Code Fork" to quit' 2>/dev/null || true
  [ "${DRY_RUN}" -eq 1 ] || sleep 1
fi

echo "[2/5] Unloading LaunchAgent (${SERVICE_TARGET})..."
if [ "${DRY_RUN}" -eq 1 ]; then
  echo "[dry-run] launchctl bootout --wait ${SERVICE_TARGET}"
else
  launchctl bootout --wait "${SERVICE_TARGET}" 2>/dev/null || launchctl bootout "${SERVICE_TARGET}" 2>/dev/null || true
fi

# 2. Replace desktop app and/or CLI runtime via staging + atomic rename.
echo "[3/5] Installing binaries..."
if [ -n "${APP_SRC}" ]; then
  APP_STAGE="/Applications/.T3-Code-Fork.staging.$$"
  run rm -rf "${APP_STAGE}"
  run ditto "${APP_SRC}" "${APP_STAGE}"
  if [ -n "${SIGN_ID}" ]; then
    run codesign --force --deep --sign "${SIGN_ID}" "${APP_STAGE}"
  fi
  run rm -rf "${APP_DEST}"
  run mv "${APP_STAGE}" "${APP_DEST}"
fi

if [ -n "${CLI_SRC}" ]; then
  VERSIONS_DIR="${T3_HOME}/runtime/versions"
  TARGET_DIR="${VERSIONS_DIR}/${VERSION}"
  run mkdir -p "${VERSIONS_DIR}"
  if [ "${DRY_RUN}" -eq 1 ]; then
    echo "[dry-run] stage ${CLI_SRC} -> ${TARGET_DIR} and write .install-complete"
    [ -n "${SIGN_ID}" ] && echo "[dry-run] codesign --force --sign \"${SIGN_ID}\" ${TARGET_DIR}/t3"
  else
    CLI_STAGE="$(mktemp -d "${VERSIONS_DIR}/.staging-fork-XXXXXX")"
    trap 'rm -rf "${CLI_STAGE}"' EXIT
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
      if [ -x "${CLI_STAGE}/resource-monitor/t3-resource-monitor" ]; then
        codesign --force --sign "${SIGN_ID}" "${CLI_STAGE}/resource-monitor/t3-resource-monitor"
      fi
    fi
    "${CLI_STAGE}/t3" --version >/dev/null
    printf '%s\n' "${VERSION}" > "${CLI_STAGE}/.install-complete"
    rm -rf "${TARGET_DIR}"
    mv "${CLI_STAGE}" "${TARGET_DIR}"
    trap - EXIT
  fi
fi

# 3. Ensure plist points to target version and preserves UV_THREADPOOL_SIZE.
echo "[4/5] Updating LaunchAgent plist (${PLIST_PATH})..."
if [ -f "${PLIST_PATH}" ]; then
  if [ "${DRY_RUN}" -eq 1 ]; then
    echo "[dry-run] update ProgramArguments[0]=${T3_HOME}/runtime/versions/${VERSION}/t3 and UV_THREADPOOL_SIZE=${UV_POOL_SIZE}"
  else
    python3 - "${PLIST_PATH}" "${T3_HOME}/runtime/versions/${VERSION}/t3" "${UV_POOL_SIZE}" <<'PY'
import plistlib, sys
plist_path, bin_path, pool_size = sys.argv[1:4]
with open(plist_path, "rb") as f:
    data = plistlib.load(f)
args = list(data.get("ProgramArguments") or [])
if args:
    args[0] = bin_path
else:
    args = [bin_path, "__service-launcher"]
data["ProgramArguments"] = args
env = dict(data.get("EnvironmentVariables") or {})
env["UV_THREADPOOL_SIZE"] = str(pool_size)
data["EnvironmentVariables"] = env
with open(plist_path, "wb") as f:
    plistlib.dump(data, f)
PY
  fi
else
  echo "WARN: ${PLIST_PATH} not found; run 't3 service install' once first." >&2
fi

# 4. Re-register LaunchAgent cleanly and verify health.
echo "[5/5] Bootstrapping LaunchAgent and verifying..."
if [ -f "${PLIST_PATH}" ]; then
  run launchctl enable "${SERVICE_TARGET}" || true
  run launchctl bootstrap "${DOMAIN}" "${PLIST_PATH}"
fi

if [ "${DRY_RUN}" -eq 0 ]; then
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS --max-time 2 http://127.0.0.1:3773/ >/dev/null 2>&1; then
      echo "OK: T3 server is responding on http://127.0.0.1:3773/"
      exit 0
    fi
    sleep 1
  done
  echo "WARN: T3 server did not answer on http://127.0.0.1:3773/ within 10s; check ${T3_HOME}/userdata/logs/boot-service.log" >&2
  exit 1
fi
