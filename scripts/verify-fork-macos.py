"""Read-only validation for the local macOS fork. Never print credential values."""
import json
import plistlib
import re
import struct
import subprocess
import sys
import time
from pathlib import Path


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def bundles(app, runtime, env):
    defaults = dict(line.split("=", 1) for line in env.read_text().splitlines())
    values = {k: v.strip().strip("'\"").encode() for k, v in defaults.items()}
    required = set(values.values())
    require(len(required) == 4 and all(required), "Invalid public Connect defaults")
    with (app / "Contents/Info.plist").open("rb") as info:
        version = plistlib.load(info)["CFBundleShortVersionString"]
    with (runtime / "t3").open("rb") as binary:
        missing = required.copy()
        previous = b""
        while missing and (block := binary.read(512 * 1024)):
            window = previous + block
            missing = {v for v in missing if v not in window}
            previous = window[-512:]
        require(not missing, "Missing CLI Connect configuration")
    client = runtime / "client"
    with (app / "Contents/Resources/app.asar").open("rb") as archive:
        _, header_size, _, length = struct.unpack("<IIII", archive.read(16))
        require(0 < length < 16_000_000, "Invalid ASAR header")
        folder = json.loads(archive.read(length))
        desktop = folder["files"]["apps"]["files"]["desktop"]["files"]["dist-electron"]["files"]
        for key in ("apps", "server", "dist", "client"):
            folder = folder["files"][key]

        def chunks(meta):
            archive.seek(8 + header_size + int(meta["offset"]))
            remaining = meta["size"]
            while remaining:
                data = archive.read(min(remaining, 512 * 1024))
                require(data, "Truncated app bundle")
                remaining -= len(data)
                yield data

        public_key = values["T3CODE_CLERK_PUBLISHABLE_KEY"]
        require(public_key in b"".join(chunks(desktop["main.cjs"])), "Missing desktop Clerk key")
        # The installed 0.1.12 baseline predates desktopBridge.connectConfig.
        if version != "0.1.12":
            preload = b"".join(chunks(desktop["preload.cjs"]))
            require(all(values[k] in preload for k in (
                "T3CODE_CLERK_PUBLISHABLE_KEY", "T3CODE_CLERK_JWT_TEMPLATE", "T3CODE_RELAY_URL"
            )), "Missing desktop bridge Connect configuration")
        found = set()
        for name, meta in folder["files"]["assets"]["files"].items():
            if not name.endswith(".js"):
                continue
            require(Path(name).name == name, "Invalid asset path")
            with (client / "assets" / name).open("rb") as source:
                previous = b""
                for block in chunks(meta):
                    require(source.read(len(block)) == block, "App and runtime JS differ")
                    window = previous + block
                    found.update(value for value in required if value in window)
                    if b"ElectronManagedAuthShell-" in window:
                        found.add(b"desktop-entry")
                    previous = window[-512:]
                require(not source.read(1), "Runtime asset size mismatch")
        require(required <= found, "Missing packaged Connect configuration")
        require(b"desktop-entry" in found, "Desktop sign-in not referenced")
        for kind in ("Electron", "Browser"):
            require(any(name.startswith(kind + "ManagedAuthShell-") and
                        name.endswith(".js") and meta["size"] > 0
                        for name, meta in folder["files"]["assets"]["files"].items()),
                    "Missing " + kind + " login module")
        html = b"".join(chunks(folder["files"]["index.html"]))
        entry = re.search(rb'assets/index-[\w-]+\.js', html)
        require(entry and entry[0] in (client / "index.html").read_bytes(),
                "App and runtime entry points differ")


def connect_state(status):
    if not isinstance(status, dict):
        return "unknown", "unknown"
    auth = "ready"
    for field, expected, label in (("revoked", False, "revoked"), ("desired", True, "disabled"),
                                   ("authenticated", True, "signed out"), ("linked", True, "unlinked")):
        if status.get(field) is not expected:
            auth = label if isinstance(status.get(field), bool) else "unknown"
            break
    reach = status.get("reachability")
    if not isinstance(reach, dict):
        return auth, "unknown"
    network = reach.get("status")
    if network not in ("reachable", "unreachable"):
        return auth, "unknown"
    cause = reach.get("cause")
    if network == "unreachable" and cause in (
        "no_connector", "connector_not_running", "connector_not_ready", "timeout",
        "edge_unreachable", "origin_unreachable", "dns_failed", "not_linked",
    ):
        network += " (" + cause + ")"
    return auth, network


def authenticated(status):
    return connect_state(status) == ("ready", "reachable")


def probe(executable, timeout):
    try:
        result = subprocess.run([executable, "connect", "status", "--json"], timeout=timeout,
                                capture_output=True, check=True)
        return connect_state(json.loads(result.stdout))
    except subprocess.TimeoutExpired:
        return "unknown", "unknown (status command timed out)"
    except (subprocess.SubprocessError, ValueError, OSError):
        return "unknown", "unknown (status command failed)"


def verify_connect(seconds, executables):
    deadline = time.monotonic() + seconds
    if seconds:
        print(f"Connect: waiting up to {seconds}s.", flush=True)
    previous = {}
    while True:
        for name, executable in zip(("runtime", "launcher"), executables):
            remaining = deadline - time.monotonic()
            if seconds and remaining <= 0:
                break
            state = probe(executable, min(15, remaining) if seconds else 15)
            if previous.get(name) != state:
                print(f"Connect {name}: account={state[0]}, network={state[1]}", flush=True)
                previous[name] = state
            if state != ("ready", "reachable"):
                break
        else:
            return True
        if not seconds:
            return False
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            print(f"Connect: verification timed out after {seconds}s.", flush=True)
            return False
        time.sleep(min(3, remaining))


def keychain_status(pid):
    # Read only prompt outcomes for this desktop process. Never query a stored item.
    if not re.fullmatch(r"[1-9][0-9]*", pid):
        return "unknown (no desktop PID)"
    predicate = (f'process == "securityd" AND eventMessage CONTAINS "T3 Code Fork.app({pid})" '
                 'AND (eventMessage CONTAINS "keychain prompt" OR eventMessage CONTAINS "user approved" '
                 'OR eventMessage CONTAINS "user denied")')
    try:
        events = subprocess.run(["/usr/bin/log", "show", "--last", "10m", "--info", "--style",
                                 "compact", "--predicate", predicate], capture_output=True,
                                text=True, check=True, timeout=5).stdout
    except (subprocess.SubprocessError, OSError, UnicodeError):
        return "unknown (system log unavailable)"
    outcome = "unknown (no recent prompt recorded)"
    for event in events.splitlines():
        if "displaying keychain prompt" in event:
            outcome = "prompt shown (outcome unknown)"
        elif "user approved" in event:
            outcome = "approved"
        elif "user denied" in event:
            outcome = "denied"
    return outcome


if __name__ == "__main__":
    if sys.argv[1] == "bundles":
        bundles(*map(Path, sys.argv[2:]))
    elif sys.argv[1] == "connect":
        sys.exit(0 if probe(sys.argv[2], 15) == ("ready", "reachable") else 1)
    elif sys.argv[1] == "connect-pair" and len(sys.argv) == 5:
        sys.exit(0 if verify_connect(int(sys.argv[2]), sys.argv[3:]) else 1)
    elif sys.argv[1] == "keychain":
        print("Keychain:", keychain_status(sys.argv[2]))
    else:
        raise SystemExit("Unknown verification mode")
