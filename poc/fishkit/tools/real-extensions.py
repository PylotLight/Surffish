"""Stage pinned F5 fixtures, boot loopback pages, classify both extensions."""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

subprocess.run([sys.executable, "tools/stage-extensions.py"], cwd=ROOT, check=True)
inventory = __import__("json").loads((ROOT / "out/extensions/inventory.json").read_text())
bramble = ROOT.parent / inventory["bramble"]["path"]
ublock = ROOT / inventory["uBOLite"]["path"]

server = subprocess.Popen(
    ["bun", "tools/fixtures.ts"],
    cwd=ROOT,
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
)
try:
    base = None
    for line in server.stdout:
        match = re.search(r"http://127\.0\.0\.1:\d+", line)
        if match:
            base = match.group(0)
            break
        if server.poll() is not None:
            break
    if not base:
        sys.exit("Fixture server did not report a loopback URL")
    subprocess.run(
        [str(ROOT / "out/check-real-extensions"), base, str(bramble), str(ublock)],
        check=True,
        timeout=300,
    )
finally:
    server.terminate()
    try:
        server.wait(timeout=5)
    except subprocess.TimeoutExpired:
        server.kill()
