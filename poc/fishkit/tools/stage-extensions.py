"""Stage pinned local WebExtension fixtures for FishKit F5.

Bramble reuses the NSH staging directory when present. uBlock Origin Lite is
downloaded from its published Safari build because WebKit is the target host.
Artifacts stay under ignored out/; only this script and its pins are tracked.
"""

import hashlib
import io
import json
import subprocess
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out" / "extensions"
UBLOCK_TAG = "2026.1223.54"
UBLOCK_URL = (
    "https://github.com/uBlockOrigin/uBOL-home/releases/download/"
    f"{UBLOCK_TAG}/uBOLite_{UBLOCK_TAG}.safari.zip"
)


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def manifest(directory: Path) -> dict:
    path = directory / "manifest.json"
    if not path.is_file():
        raise SystemExit(f"missing manifest: {path}")
    return json.loads(path.read_text())


def stage_ublock() -> Path:
    target = OUT / "uBOLite"
    archive = OUT / f"uBOLite_{UBLOCK_TAG}.safari.zip"
    if not archive.is_file() or digest(archive) != UBLOCK_SHA256:
        request = urllib.request.Request(UBLOCK_URL, headers={"User-Agent": "fishkit-probe"})
        data = urllib.request.urlopen(request, timeout=90).read()
        archive.write_bytes(data)
    if not target.exists():
        with zipfile.ZipFile(io.BytesIO(archive.read_bytes())) as archive_file:
            archive_file.extractall(target)
    return target


UBLOCK_SHA256 = "53a276b05d2e1201ba235427c2ebbf4a0b55f6c15e63b390407fe751a00a075f"


def display_name(directory: Path, value: str) -> str:
    if not value.startswith("__MSG_") or not value.endswith("__"):
        return value
    key = value[6:-2]
    path = directory / "_locales" / "en" / "messages.json"
    if not path.is_file():
        return value
    messages = json.loads(path.read_text())
    entry = messages.get(key)
    return entry.get("message", value) if isinstance(entry, dict) else value


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    inventory: dict[str, object] = {}

    bramble = ROOT.parent / "nsh" / "extensions" / "bramble"
    if not (bramble / "manifest.json").is_file():
        subprocess.run(["bash", "get-bramble.sh"], cwd=ROOT.parent / "nsh", check=True)
    if (bramble / "manifest.json").is_file():
        b = manifest(bramble)
        inventory["bramble"] = {
            "path": str(bramble.relative_to(ROOT.parent)),
            "name": display_name(bramble, b.get("name")),
            "version": b.get("version"),
            "manifest_version": b.get("manifest_version"),
            "sha256": digest(bramble / "manifest.json"),
        }

    ublock = stage_ublock()
    u = manifest(ublock)
    inventory["uBOLite"] = {
        "path": str(ublock.relative_to(ROOT)),
        "name": display_name(ublock, u.get("name")),
        "version": u.get("version"),
        "manifest_version": u.get("manifest_version"),
        "source": UBLOCK_URL,
        "sha256": digest(ublock / "manifest.json"),
    }

    (OUT / "inventory.json").write_text(json.dumps(inventory, indent=2) + "\n")
    print(json.dumps(inventory, indent=2))


if __name__ == "__main__":
    main()
