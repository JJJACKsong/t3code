# Sourced by install-fork-macos.sh. Keep build-only variables out of launchd and verification.
guard_step() {
  local guard="$HOME/.local/lib/host-guard/guard.py"
  /usr/bin/python3 -B "$guard" status
  /usr/bin/python3 -B "$guard" check "$1"
}

build_fork() (
  cd "$REPO_ROOT"
  export PATH="$REPO_ROOT/node_modules/.bin:$PATH"
  local v archive base
  v=$(node -p "require('./package.json').engines.node")
  [[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
  if [ "$(node -p process.versions.node)" != "$v" ]; then
    guard_step 'Download and verify the pinned Node.js macOS arm64 toolchain'
    archive="node-v$v-darwin-arm64.tar.gz"
    base="https://nodejs.org/dist/v$v"
    (
      cd "$WORK"
      curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 180 "$base/$archive" -o "$archive"
      curl -fsSL --proto '=https' --proto-redir '=https' --max-time 45 "$base/SHASUMS256.txt" |
        awk -v file="$archive" '$2==file {print $1 "  " file}' > SHA256
      test "$(wc -l < SHA256)" -eq 1
      shasum -a 256 -c SHA256
      tar -xzf "$archive" "node-v$v-darwin-arm64/bin/node"
    )
    export PATH="$WORK/node-v$v-darwin-arm64/bin:$PATH"
  fi
  test "$(node -p process.versions.node)" = "$v"
  # Use only the four public defaults, including in child Node processes.
  unset VITE_WS_URL VITE_HTTP_URL T3CODE_CLI_MAC_SIGN_IDENTITY
  export T3CODE_TELEMETRY_CHANNEL=dev
  export NODE_OPTIONS="--import=$WORK/connect.mjs"
  guard_step 'vp run build:desktop:bundle'
  vp run build:desktop:bundle
  guard_step 'node scripts/build-desktop-artifact.ts --platform mac --target dir --arch arm64 --skip-build'
  if ! command -v cargo >/dev/null; then
    test -x native/resource-monitor/target/aarch64-apple-darwin/release/t3-resource-monitor
    export T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR=true
  fi
  node scripts/build-desktop-artifact.ts --platform mac --target dir --arch arm64 \
    --skip-build --build-version "$VERSION" --output-dir "$WORK/out"
  test -d "$APP_SRC"
  guard_step 'node apps/server/scripts/cli.ts build-exe'
  node apps/server/scripts/cli.ts build-exe
  # Package the new binary and its matching dependencies, never yesterday's node_modules.
  guard_step 'node scripts/build-cli-archive.ts --platform mac --arch arm64'
  node scripts/build-cli-archive.ts --platform mac --arch arm64 --version "$VERSION" \
    --resource-monitor-dir "$APP_SRC/Contents/Resources/resource-monitor" --output-dir "$WORK/cli"
  set -- "$WORK/cli/"*.tar.gz
  test "$#" -eq 1
  mkdir "$CLI_SRC"
  tar -xzf "$1" -C "$CLI_SRC" --strip-components=1
)

prepare_connect() {
  grep -E '^T3CODE_(CLERK_PUBLISHABLE_KEY|CLERK_JWT_TEMPLATE|CLERK_CLI_OAUTH_CLIENT_ID|RELAY_URL)=.+' \
    "$REPO_ROOT/.env.example" > "$WORK/connect.env"
  test "$(wc -l < "$WORK/connect.env")" -eq 4
  cat > "$WORK/connect.mjs" <<'JS'
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
const defaults = parseEnv(readFileSync(fileURLToPath(new URL('./connect.env', import.meta.url)), 'utf8'));
if (Object.keys(defaults).length !== 4) throw Error('Invalid Connect defaults');
Object.assign(process.env, defaults, {
  VITE_CLERK_PUBLISHABLE_KEY: defaults.T3CODE_CLERK_PUBLISHABLE_KEY,
  VITE_CLERK_JWT_TEMPLATE: defaults.T3CODE_CLERK_JWT_TEMPLATE,
  VITE_CLERK_CLI_OAUTH_CLIENT_ID: defaults.T3CODE_CLERK_CLI_OAUTH_CLIENT_ID,
  VITE_T3CODE_RELAY_URL: defaults.T3CODE_RELAY_URL,
  VITE_HTTP_URL: "", VITE_WS_URL: "",
});
JS
}

task_count() {
  sqlite3 -readonly -bail -cmd '.timeout 5000' "$T3_HOME/userdata/statev2.sqlite" "
    WITH held AS (
      SELECT run_id, thread_id FROM orchestration_v2_projection_runs
      WHERE status='queued' AND CASE WHEN json_valid(payload_json)
        THEN json_type(payload_json,'$.queueHeld')='true' ELSE 0 END
    )
    SELECT
      (SELECT count(*) FROM orchestration_v2_projection_runs r
       WHERE coalesce(status,'') NOT IN ('cancelled','completed','failed','interrupted','rolled_back','superseded')
         AND NOT EXISTS (SELECT 1 FROM held h WHERE h.run_id=r.run_id AND h.thread_id=r.thread_id)) +
      (SELECT count(*) FROM orchestration_v2_projection_run_attempts a
       WHERE coalesce(status,'') NOT IN ('cancelled','completed','failed','interrupted','rolled_back','superseded')
         AND NOT EXISTS (SELECT 1 FROM held h WHERE a.status='pending'
           AND h.run_id=a.run_id AND h.thread_id=a.thread_id)) +
      (SELECT count(*) FROM orchestration_v2_projection_provider_turns t
       WHERE coalesce(status,'') NOT IN ('cancelled','completed','failed','interrupted','superseded')
         AND NOT EXISTS (
           SELECT 1 FROM orchestration_v2_projection_run_attempts a
           JOIN orchestration_v2_projection_runs r ON r.run_id=a.run_id AND r.thread_id=a.thread_id
           WHERE t.status='running' AND a.attempt_id=t.run_attempt_id AND a.thread_id=t.thread_id
             AND a.status='failed' AND r.status='failed' AND r.completed_at IS NOT NULL
             AND EXISTS (SELECT 1 FROM orchestration_v2_projection_provider_sessions s
               WHERE s.thread_id=t.thread_id AND s.status='stopped')
             AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_provider_sessions s
               WHERE s.thread_id=t.thread_id AND coalesce(s.status,'')<>'stopped'))) +
      (SELECT count(*) FROM workflow_runs
       WHERE coalesce(status,'') NOT IN ('completed','stopped','skipped','cancelled','paused'));"
}

wait_idle() {
  local n consecutive=0
  while [ "$consecutive" -lt 2 ]; do
    n=$(task_count) || return 1
    [[ "$n" =~ ^[0-9]+$ ]] || return 1
    if [ "$n" = 0 ]; then
      consecutive=$((consecutive + 1))
    else
      if [ "$consecutive" != -1 ]; then echo "T3 tasks active, waiting for idle..."; fi
      consecutive=-1
    fi
    if [ "$consecutive" -lt 2 ]; then sleep 5; fi
  done
}

resolve_signer() {
  local fingerprint
  fingerprint=$(security find-identity -v -p codesigning |
    awk -F'"' '$2=="T3 Fork Local Signing" {split($1,a," "); print a[2]}')
  [[ "$fingerprint" =~ ^[a-fA-F0-9]{40}$ ]] || {
    echo "Missing or ambiguous T3 Fork Local Signing identity" >&2
    return 1
  }
  SIGN_ID="$fingerprint"
  REQUIREMENT="certificate leaf = H\"$fingerprint\""
  # A different key under the same name would reopen the Keychain prompts.
  codesign --verify --strict -R="$REQUIREMENT" "$APP_DEST"
}

verify_pair() {
  local app="$1" runtime="$2"
  codesign --verify --deep --strict -R="identifier \"com.jjjacksong.t3code.fork\" and $REQUIREMENT" "$app"
  codesign --verify --strict -R="$REQUIREMENT" "$runtime/t3"
  codesign --verify --strict -R="$REQUIREMENT" "$runtime/resource-monitor/t3-resource-monitor"
  test "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$VERSION"
  test "$("$runtime/t3" --version)" = "t3 v$VERSION"
  "$runtime/t3" connect status --help | grep -F -- '--json' >/dev/null
  /usr/bin/python3 -B "$SCRIPT_DIR/verify-fork-macos.py" bundles "$app" "$runtime" "$WORK/connect.env"
}

desktop_pid() {
  ps -ax -o pid=,comm= | awk -v app="$APP_DEST/Contents/MacOS/T3 Code Fork" '
    { pid=$1; sub(/^[[:space:]]*[0-9]+[[:space:]]+/, ""); if ($0==app) print pid }'
}

verify_desktop() {
  local info pid
  info=$(launchctl print "$SERVICE_TARGET") || return 1
  [[ "$info" == *"state = running"* && "$info" == *"program = $TARGET_DIR/t3"$'\n'* ]] || return 1
  curl --noproxy '*' -fsS --max-time 3 http://127.0.0.1:3773/ > "$WORK/live.html" || return 1
  cmp -s "$WORK/live.html" "$TARGET_DIR/client/index.html" || return 1
  pid=$(desktop_pid) || return 1
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  # Require a live desktop renderer, not just a healthy daemon.
  tail -n 100 "$T3_HOME/userdata/logs/renderer-history.ndjson" |
    grep -F "\"mainPid\":$pid," | grep -F '"surface":"main"' >/dev/null || return 1
  echo "$pid"
}

verify_live() {
  local wait_seconds=${1:-0} pid current deadline=$((SECONDS + 90)) result=0
  local verifier="$SCRIPT_DIR/verify-fork-macos.py"
  # Keep desktop startup separate from the Connect budget. --verify-only samples once.
  until pid=$(verify_desktop); do
    if [ "$wait_seconds" -eq 0 ] || [ "$SECONDS" -ge "$deadline" ]; then
      echo "Desktop/service: not ready. Connect: not checked." >&2
      /usr/bin/python3 -B "$verifier" keychain "$(desktop_pid)" || true
      return 1
    fi
    sleep 3
  done
  echo "Desktop/service: ready (PID $pid)."
  /usr/bin/python3 -B "$verifier" keychain "$pid" || true
  /usr/bin/python3 -B "$verifier" connect-pair "$wait_seconds" "$TARGET_DIR/t3" "$T3_HOME/bin/t3" || result=$?
  # A healthy Connect response must not mask a desktop exit during the wait.
  if [ "$wait_seconds" -gt 0 ]; then
    /usr/bin/python3 -B "$verifier" keychain "$pid" || true
    if ! current=$(verify_desktop) || [ "$current" != "$pid" ]; then
      echo "Desktop/service: stopped or changed during verification." >&2
      return 1
    fi
  fi
  return "$result"
}
