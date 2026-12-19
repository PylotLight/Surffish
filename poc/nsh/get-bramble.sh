#!/bin/sh
# Stage Bramble's Firefox build (a WebExtension) into extensions/bramble,
# the directory the app's "Load Bramble" button loads.
#
# python3 rather than curl: this machine's curl (LibreSSL + the custom
# CA_CERT_LOCATION bundle) fails TLS against api.github.com with
# "cert already in hash table"; urllib uses the system trust store.
set -eu
cd "$(dirname "$0")"

python3 - <<'PY'
import io
import json
import shutil
import urllib.request
import zipfile
from pathlib import Path

API = "https://api.github.com/repos/bramble-sh/bramble/releases?per_page=10"
request = urllib.request.Request(API, headers={"User-Agent": "surffish-get-bramble"})
releases = json.load(urllib.request.urlopen(request))

asset_url = None
for release in releases:
    for asset in release.get("assets", []):
        name = asset.get("name", "")
        if name.startswith("bramble_firefox_") and name.endswith(".zip"):
            asset_url = asset["browser_download_url"]
            break
    if asset_url:
        break
if asset_url is None:
    raise SystemExit("no bramble_firefox_*.zip asset found in the newest releases")

download = urllib.request.Request(
    asset_url, headers={"User-Agent": "surffish-get-bramble"}
)
archive = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(download).read()))

root = Path("extensions")
shutil.rmtree(root / "bramble", ignore_errors=True)
(root / "bramble").mkdir(parents=True, exist_ok=True)
archive.extractall(root / "bramble")

# Some archives nest the extension one directory down; hoist it so
# extensions/bramble/manifest.json exists.
manifest = root / "bramble" / "manifest.json"
if not manifest.exists():
    nested = [
        p
        for p in (root / "bramble").rglob("manifest.json")
        if p.parent != root / "bramble"
    ]
    if not nested:
        raise SystemExit("staged archive has no manifest.json")
    inner = nested[0].parent
    staging = root / "bramble-tmp"
    shutil.move(str(inner), str(staging))
    shutil.rmtree(root / "bramble")
    shutil.move(str(staging), str(root / "bramble"))
    manifest = root / "bramble" / "manifest.json"

version = json.loads(manifest.read_text()).get("version", "?")
print(f"Bramble {version} staged at extensions/bramble ({asset_url})")
PY
