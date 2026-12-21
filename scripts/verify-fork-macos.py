"""Read-only validation for the local macOS fork. Never print credential values."""
import json
import plistlib
import re
import struct
import subprocess
import sys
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


def authenticated(status):
    return (status.get("authenticated") is True and status.get("desired") is True
            and status.get("linked") is True and status.get("revoked") is False
            and (status.get("reachability") or {}).get("status") == "reachable")


def check_connect(executable):
    try:
        result = subprocess.run([executable, "connect", "status", "--json"], timeout=15,
                                capture_output=True, check=True)
        return authenticated(json.loads(result.stdout))
    except (subprocess.SubprocessError, ValueError, OSError, AttributeError):
        return False


if __name__ == "__main__":
    if sys.argv[1] == "bundles":
        bundles(*map(Path, sys.argv[2:]))
    elif sys.argv[1] == "connect":
        sys.exit(0 if check_connect(sys.argv[2]) else 1)
    else:
        raise SystemExit("Unknown verification mode")
