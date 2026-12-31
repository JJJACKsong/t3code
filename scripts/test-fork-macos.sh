#!/usr/bin/env bash
# Offline, isolated checks. Never pass the real home directory to test fixtures.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/fork-macos.sh"
guard_step 'bash scripts/test-fork-macos.sh'
WORK=$(mktemp -d "${TMPDIR:-/tmp}/t3-fork-test.XXXXXXXX")
trap 'rm -rf "$WORK"' EXIT
T3_HOME="$WORK"
mkdir "$WORK/userdata"
db="$WORK/userdata/statev2.sqlite"
if wait_idle 2>/dev/null; then exit 1; fi
test ! -e "$db"
sqlite3 "$db" "CREATE TABLE orchestration_v2_projection_provider_sessions(thread_id TEXT, status TEXT);"
for table in orchestration_v2_projection_runs orchestration_v2_projection_run_attempts \
    orchestration_v2_projection_provider_turns workflow_runs; do
  sqlite3 "$db" "CREATE TABLE $table(status TEXT, run_id TEXT, attempt_id TEXT, run_attempt_id TEXT, thread_id TEXT, completed_at TEXT, payload_json TEXT);"
done
test "$(task_count)" = 0
for table in orchestration_v2_projection_runs orchestration_v2_projection_run_attempts \
    orchestration_v2_projection_provider_turns workflow_runs; do
  sqlite3 "$db" "INSERT INTO $table(status) VALUES ('running'),('completed'),('unexpected');"
  test "$(task_count)" = 2
  sqlite3 "$db" "UPDATE $table SET status='completed';"
done
sqlite3 "$db" <<'SQL'
INSERT INTO orchestration_v2_projection_runs(status,run_id,thread_id,payload_json)
  VALUES ('queued','q','one','{"queueHeld":true}'),('queued','q2','other','{"queueHeld":false}');
INSERT INTO orchestration_v2_projection_runs(status,run_id,thread_id,completed_at)
  VALUES ('failed','r','two','done');
INSERT INTO orchestration_v2_projection_run_attempts(status,run_id,thread_id,attempt_id)
  VALUES ('pending','q','one','a'),('failed','r','two','b');
INSERT INTO orchestration_v2_projection_provider_turns(status,run_attempt_id,thread_id)
  VALUES ('running','b','two'),('running','orphan','two');
INSERT INTO orchestration_v2_projection_provider_sessions VALUES ('two','stopped');
SQL
test "$(task_count)" = 2
sqlite3 "$db" "UPDATE orchestration_v2_projection_provider_sessions SET status='running';
  UPDATE orchestration_v2_projection_runs SET payload_json='{}' WHERE run_id='q';"
test "$(task_count)" = 5
sqlite3 "$db" "UPDATE orchestration_v2_projection_runs SET status='completed';
  UPDATE orchestration_v2_projection_run_attempts SET status='completed';
  UPDATE orchestration_v2_projection_provider_turns SET status='completed';"
# A task starts between two samples. A single idle sample must never release the gate.
(
  samples=0
  sleep() {
    samples=$((samples+1))
    case "$samples" in
      1) sqlite3 "$db" "INSERT INTO workflow_runs(status) VALUES ('running');" ;;
      2) sqlite3 "$db" "UPDATE workflow_runs SET status='completed';" ;;
      3|4) ;;
      *) exit 1 ;;
    esac
  }
  wait_idle
  test "$samples" -ge 3
)
if (security() { return 1; }; resolve_signer) 2>/dev/null; then exit 1; fi
if (security() { printf '%s\n' '1) 0000000000000000000000000000000000000000 "T3 Fork Local Signing"' \
    '2) 1111111111111111111111111111111111111111 "T3 Fork Local Signing"'; }; resolve_signer) 2>/dev/null; then exit 1; fi
/usr/bin/python3 -B - "$SCRIPT_DIR/verify-fork-macos.py" "$WORK" <<'PY'
import json
import plistlib
import runpy
import struct
import sys
from pathlib import Path

checks = runpy.run_path(sys.argv[1])
ok = dict(authenticated=True, desired=True, linked=True, revoked=False,
          reachability={"status": "reachable"})
assert checks["authenticated"](ok)
for key in ok:
    assert not checks["authenticated"]({k: v for k, v in ok.items() if k != key})
for key, value in (("authenticated", False), ("revoked", True), ("linked", False),
                   ("reachability", {"status": "unreachable"})):
    assert not checks["authenticated"]({**ok, key: value})

root = Path(sys.argv[2])
env = root / "connect.env"
env.write_text("T3CODE_CLERK_PUBLISHABLE_KEY=one\nT3CODE_CLERK_JWT_TEMPLATE=two\nT3CODE_RELAY_URL=three\nT3CODE_CLERK_CLI_OAUTH_CLIENT_ID=four\n")
archive = root / "Contents/Resources/app.asar"
archive.parent.mkdir(parents=True)
(root / "Contents/Info.plist").write_bytes(plistlib.dumps({"CFBundleShortVersionString": "0.1.17"}))
assets = root / "client/assets"
assets.mkdir(parents=True)
html = b'<script src="assets/index-a.js"></script>'
(assets.parent / "index.html").write_bytes(html)


def fixture(login=True, config=True, preload=True, cli=True):
    (root / "t3").write_bytes(b"one two three four" if cli else b"one two three")
    files = {"index-a.js": b"ElectronManagedAuthShell-x.js one two three" +
             (b" four" if config else b""), "BrowserManagedAuthShell-x.js": b"browser"}
    if login:
        files["ElectronManagedAuthShell-x.js"] = b"desktop"
    data = html
    entries = {}
    for name, content in files.items():
        entries[name] = {"offset": str(len(data)), "size": len(content)}
        data += content
        (assets / name).write_bytes(content)
    obj = {"files": {"index.html": {"offset": "0", "size": len(html)},
                     "assets": {"files": entries}}}
    for name in ("client", "dist", "server", "apps"):
        obj = {"files": {name: obj}}
    bridge = b"one two three" if preload else b"one two"
    obj["files"]["apps"]["files"]["desktop"] = {"files": {"dist-electron": {"files": {
        "main.cjs": {"offset": str(len(data)), "size": 3},
        "preload.cjs": {"offset": str(len(data)), "size": len(bridge)},
    }}}}
    data += bridge
    header = json.dumps(obj).encode()
    archive.write_bytes(struct.pack("<IIII", 4, len(header)+8, len(header)+4, len(header))
                        + header + data)


fixture()
checks["bundles"](root, root, env)
for case in ("login", "config", "mismatch", "preload", "cli"):
    fixture(case != "login", case != "config", case != "preload", case != "cli")
    if case == "mismatch":
        (assets / "index-a.js").write_bytes(b"old")
    try:
        checks["bundles"](root, root, env)
    except SystemExit:
        continue
    raise AssertionError(case)
PY
echo "T3 fork update checks passed."
