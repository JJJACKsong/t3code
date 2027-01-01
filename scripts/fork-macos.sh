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

active_task_report() {
  local db_path="$T3_HOME/userdata/statev2.sqlite"
  local stale_age_sec="${IDLE_STALE_AGE_SEC:-3600}"
  local busy_timeout_ms="${IDLE_BUSY_TIMEOUT_MS:-5000}"
  /usr/bin/python3 -B - "$db_path" "$stale_age_sec" "$busy_timeout_ms" <<'PY'
import json, os, sqlite3, sys
from datetime import datetime, timezone

db_path = sys.argv[1]
stale_age_sec = int(sys.argv[2])
busy_timeout_ms = int(sys.argv[3])
if not os.path.exists(db_path):
    print(f"ERROR: statev2.sqlite missing: {db_path}", file=sys.stderr)
    raise SystemExit(3)

try:
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=busy_timeout_ms / 1000.0)
    con.execute(f"PRAGMA busy_timeout = {busy_timeout_ms}")
except sqlite3.Error as exc:
    print(f"ERROR: cannot open {db_path}: {exc}", file=sys.stderr)
    raise SystemExit(3)

TERMINAL_RUN = ("cancelled", "completed", "failed", "interrupted", "rolled_back", "superseded")
TERMINAL_ATTEMPT = ("cancelled", "completed", "failed", "interrupted", "rolled_back", "superseded")
TERMINAL_TURN = ("cancelled", "completed", "failed", "interrupted", "rolled_back", "superseded")
TERMINAL_WF = ("completed", "stopped", "skipped", "cancelled", "paused")
ACTIVE_PT_STATUS = ("running", "starting", "pending", "active")
TERMINAL_PT_STATUS = ("closed", "stopped", "terminated", "completed", "failed", "interrupted", "cancelled")

now_ts = datetime.now(timezone.utc).timestamp()

def is_older_than_stale(ts_str):
    if not ts_str:
        return False
    try:
        dt = datetime.fromisoformat(str(ts_str).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return (now_ts - dt.timestamp()) >= stale_age_sec
    except ValueError:
        return False

def q_list(sql, params=()):
    return con.execute(sql, params).fetchall()

def q_count(sql, params=()):
    return int(con.execute(sql, params).fetchone()[0])

try:
    counts = {
        "runs": q_count("""    WITH held AS (
      SELECT run_id, thread_id FROM orchestration_v2_projection_runs
      WHERE status='queued' AND CASE WHEN json_valid(payload_json)
        THEN json_type(payload_json,'$.queueHeld')='true' ELSE 0 END
    )
SELECT count(*) FROM orchestration_v2_projection_runs r
       WHERE coalesce(status,'') NOT IN ('cancelled','completed','failed','interrupted','rolled_back','superseded')
         AND NOT EXISTS (SELECT 1 FROM held h WHERE h.run_id=r.run_id AND h.thread_id=r.thread_id)"""),
        "attempts": q_count("""    WITH held AS (
      SELECT run_id, thread_id FROM orchestration_v2_projection_runs
      WHERE status='queued' AND CASE WHEN json_valid(payload_json)
        THEN json_type(payload_json,'$.queueHeld')='true' ELSE 0 END
    )
SELECT count(*) FROM orchestration_v2_projection_run_attempts a
       WHERE coalesce(status,'') NOT IN ('cancelled','completed','failed','interrupted','rolled_back','superseded')
         AND NOT EXISTS (SELECT 1 FROM held h WHERE a.status='pending'
           AND h.run_id=a.run_id AND h.thread_id=a.thread_id)"""),
        "provider_turns": q_count("""    WITH held AS (
      SELECT run_id, thread_id FROM orchestration_v2_projection_runs
      WHERE status='queued' AND CASE WHEN json_valid(payload_json)
        THEN json_type(payload_json,'$.queueHeld')='true' ELSE 0 END
    )
SELECT count(*) FROM orchestration_v2_projection_provider_turns t
       WHERE coalesce(status,'') NOT IN ('cancelled','completed','failed','interrupted','superseded')
         AND NOT EXISTS (
           SELECT 1 FROM orchestration_v2_projection_run_attempts a
           JOIN orchestration_v2_projection_runs r ON r.run_id=a.run_id AND r.thread_id=a.thread_id
           WHERE t.status='running' AND a.attempt_id=t.run_attempt_id AND a.thread_id=t.thread_id
             AND a.status='failed' AND r.status='failed' AND r.completed_at IS NOT NULL
             AND EXISTS (SELECT 1 FROM orchestration_v2_projection_provider_sessions s
               WHERE s.thread_id=t.thread_id AND s.status='stopped')
             AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_provider_sessions s
               WHERE s.thread_id=t.thread_id AND coalesce(s.status,'')<>'stopped'))"""),
        "workflows": q_count(
            f"SELECT count(*) FROM workflow_runs "
            f"WHERE coalesce(status,'') NOT IN ({','.join('?' * len(TERMINAL_WF))})",
            TERMINAL_WF,
        ),
        "subagents": 0,
        "background_items": 0,
        "provider_pending_tasks": 0,
    }
    stale = []

    sub_rows = q_list(
        "SELECT s.subagent_id, s.thread_id, s.run_id, s.child_thread_id, s.status, s.updated_at, "
        "       r.status AS parent_run_status, "
        "       EXISTS (SELECT 1 FROM orchestration_v2_projection_runs cr "
        "               WHERE cr.thread_id = s.child_thread_id "
        "                 AND coalesce(cr.status,'') NOT IN ('cancelled','completed','failed','interrupted','rolled_back','superseded')) AS child_active "
        "FROM orchestration_v2_projection_subagents s "
        "LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = s.run_id "
        "WHERE coalesce(s.status,'') IN ('pending','starting','running','waiting')"
    )
    for row in sub_rows:
        sid, tid, rid, ctid, st, upd, pstat, child_active = row
        parent_done = (pstat is None) or (pstat in TERMINAL_RUN)
        if parent_done and not child_active and is_older_than_stale(upd):
            stale.append({"kind": "subagent", "id": sid, "thread_id": tid, "parent_run_status": pstat, "updated_at": upd})
        else:
            counts["subagents"] += 1

    item_rows = q_list(
        "SELECT ti.turn_item_id, ti.thread_id, ti.run_id, ti.type, ti.status, ti.updated_at, "
        "       r.status AS run_status, pt.status AS pt_status, "
        "       CASE WHEN pt.payload_json IS NOT NULL AND json_valid(pt.payload_json) "
        "            THEN coalesce(json_array_length(pt.payload_json, '$.pendingBackgroundTasks'), 0) ELSE 0 END AS pt_bg "
        "FROM orchestration_v2_projection_turn_items ti "
        "LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = ti.run_id "
        "LEFT JOIN orchestration_v2_projection_provider_threads pt ON pt.provider_thread_id = ti.provider_thread_id "
        "WHERE ti.type IN ('command_execution', 'dynamic_tool', 'subagent') "
        "  AND ti.status IN ('pending', 'running', 'waiting')"
    )
    for row in item_rows:
        iid, tid, rid, typ, st, upd, rstat, pt_stat, pt_bg = row
        parent_done = (rstat is None) or (rstat in TERMINAL_RUN)
        pt_idle = (pt_stat not in ACTIVE_PT_STATUS) and (int(pt_bg or 0) == 0)
        if parent_done and pt_idle and is_older_than_stale(upd):
            stale.append({"kind": "turn_item", "id": iid, "type": typ, "thread_id": tid, "parent_run_status": rstat, "pt_status": pt_stat, "updated_at": upd})
        else:
            counts["background_items"] += 1

    pt_rows = q_list(
        "SELECT pt.provider_thread_id, pt.thread_id, pt.status, pt.updated_at, "
        "       json_array_length(pt.payload_json, '$.pendingBackgroundTasks') AS bg_len, "
        "       EXISTS (SELECT 1 FROM orchestration_v2_projection_runs ar "
        "               WHERE ar.thread_id = pt.thread_id "
        "                 AND coalesce(ar.status,'') NOT IN ('cancelled','completed','failed','interrupted','rolled_back','superseded')) AS thread_active "
        "FROM orchestration_v2_projection_provider_threads pt "
        "WHERE CASE WHEN json_valid(pt.payload_json) "
        "           THEN json_array_length(pt.payload_json, '$.pendingBackgroundTasks') > 0 "
        "           ELSE 0 END"
    )
    for row in pt_rows:
        ptid, tid, st, upd, bg_len, thread_active = row
        if (st in TERMINAL_PT_STATUS) and not thread_active and is_older_than_stale(upd):
            stale.append({"kind": "provider_pending_task", "id": ptid, "thread_id": tid, "pt_status": st, "bg_len": bg_len, "updated_at": upd})
        else:
            counts["provider_pending_tasks"] += 1

    total = sum(counts.values())
    print(json.dumps({"total": total, "counts": counts, "stale_skipped": stale}, ensure_ascii=False))
except sqlite3.Error as exc:
    print(f"ERROR: idle query failed on {db_path}: {exc}", file=sys.stderr)
    raise SystemExit(3)
finally:
    con.close()
PY
}

task_count() {
  local report
  report=$(active_task_report) || return $?
  /usr/bin/python3 -B - "$report" <<'PY'
import json, sys
d = json.loads(sys.argv[1])
if d.get("stale_skipped"):
    print(f"NOTE: skipped {len(d['stale_skipped'])} stale historical background row(s): {json.dumps(d['stale_skipped'], ensure_ascii=False)}", file=sys.stderr)
print(int(d["total"]))
PY
}

# Wait until 2 consecutive checks report 0 active tasks.
# Args: [timeout_sec=0 (unbounded)] [poll_sec=5] [max_query_retries=5]
# Exit codes: 0 = idle, 1 = query/DB error after retries, 2 = timeout waiting for idle.
wait_idle() {
  local timeout_sec="${1:-0}"
  local poll_sec="${2:-5}"
  local max_retries="${3:-5}"
  local deadline=0
  if [ "$timeout_sec" -gt 0 ]; then
    deadline=$((SECONDS + timeout_sec))
  fi
  local consecutive=0
  local query_failures=0
  local report=""
  local n=0
  while [ "$consecutive" -lt 2 ]; do
    if report=$(active_task_report); then
      query_failures=0
      n=$(/usr/bin/python3 -B - "$report" <<'PY'
import json, sys
print(int(json.loads(sys.argv[1])["total"]))
PY
)
      [[ "$n" =~ ^[0-9]+$ ]] || return 1
    else
      query_failures=$((query_failures + 1))
      consecutive=0
      echo "Idle query failed (attempt $query_failures/$max_retries)." >&2
      if [ "$query_failures" -ge "$max_retries" ]; then
        echo "ERROR: idle query failed $max_retries times (DB locked or unreadable); aborting without stopping T3." >&2
        return 1
      fi
      sleep "$poll_sec"
      continue
    fi
    if [ "$n" = 0 ]; then
      consecutive=$((consecutive + 1))
    else
      if [ "$consecutive" != -1 ]; then
        echo "T3 tasks active, waiting for idle: $report"
      fi
      consecutive=-1
      if [ "$timeout_sec" -gt 0 ] && [ "$SECONDS" -ge "$deadline" ]; then
        echo "ERROR: timed out after ${timeout_sec}s waiting for idle ($report)." >&2
        return 2
      fi
    fi
    if [ "$consecutive" -lt 2 ]; then sleep "$poll_sec"; fi
  done
  /usr/bin/python3 -B - "$report" <<'PY'
import json, sys
d = json.loads(sys.argv[1])
if d.get("stale_skipped"):
    print(f"NOTE: idle confirmed after skipping {len(d['stale_skipped'])} stale historical row(s): {json.dumps(d['stale_skipped'], ensure_ascii=False)}")
PY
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
