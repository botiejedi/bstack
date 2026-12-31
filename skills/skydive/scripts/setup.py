"""Install a new local bridge without changing T3 settings or launching Skydive."""
import argparse
import hashlib
import json
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = Path.home() / ".local/share/t3-skydive"
RELEASE = "https://github.com/Wangnov/skydive-cli/releases/download/v0.3.1/"
FILES = {
    "Windows": ("skydive-windows-x64.zip", "7676d9b48b0ab16a82ef7407117db228c2ccdc7e1905a46015ff5db935903591"),
    "Darwin": ("skydive-macos-universal.tar.gz", "2027d3abe10cf6e6ea75a0cfd7b7291191412e041983912e04e0bd819840b3d2"),
}


def run(*args):
    output = subprocess.run(args, check=True, capture_output=True, text=True, timeout=120,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return output.stdout.strip()


def unpack(os_name, archive, dest):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != FILES[os_name][1]:
        raise ValueError("Release checksum mismatch")
    if os_name == "Windows":
        with zipfile.ZipFile(archive) as z:
            exe = z.read("skydive.exe")
    else:
        with tarfile.open(archive) as tar:
            binary, = [m for m in tar if m.isfile() and Path(m.name).name == "skydive"]
            exe = tar.extractfile(binary).read()
    dest.write_bytes(exe)
    dest.chmod(0o700)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Test in a temporary folder only")
    args = parser.parse_args()
    os_name = platform.system()
    win = os_name == "Windows"
    if os_name not in FILES or (win and platform.machine().lower() not in ("amd64", "x86_64")):
        sys.exit("Requires Windows x64 or macOS with ChatGPT Skydive")
    if not win:
        try:
            run("/usr/bin/xcode-select", "-p")
        except (OSError, subprocess.CalledProcessError):
            sys.exit("Install the Xcode Command Line Tools for Swift first")
    node = shutil.which("node.exe" if win else "node")
    if not node or int(run(node, "-p", "process.versions.node.split('.')[0]")) < 20:
        sys.exit("Install Node.js 20 or newer first")
    node = run(node, "-p", "process.execPath")
    if not args.check and (BASE.exists() or BASE.is_symlink()):
        sys.exit(f"Existing installation at {BASE}. Inspect it before upgrading.")
    if not args.check:
        BASE.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=None if args.check else BASE.parent) as tmp:
        stage = Path(tmp) / "bridge"
        (stage / "v0.3.1").mkdir(parents=True)
        filename = FILES[os_name][0]
        stage.chmod(0o700)
        archive = Path(tmp) / filename
        with urllib.request.urlopen(RELEASE + filename, timeout=45) as response:
            archive.write_bytes(response.read())
        cli = stage / "v0.3.1" / ("skydive.exe" if win else "skydive")
        unpack(os_name, archive, cli)
        print(run(cli, "--version"))
        shutil.copyfile(HERE / "server.cjs", stage / "server.cjs")
        shutil.copyfile(HERE / ("windows.cjs" if win else "mac.cjs"), stage / "lifecycle.cjs")
        if not win:
            run("/usr/bin/swiftc", HERE / "mac-lifecycle.swift", "-o", stage / "mac-lifecycle")
        for script in ("server.cjs", "lifecycle.cjs"):
            run(node, "--check", stage / script)
        for test in ("test.cjs", "watcher-test.cjs"):
            print(run(node, HERE / test))
        if not args.check:
            stage.rename(BASE)
            print(json.dumps({"command": node, "args": [str(BASE / "server.cjs")]}))


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as e:
        sys.exit(e.stderr or e.stdout or str(e))
