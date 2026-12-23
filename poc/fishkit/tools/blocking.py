"""Boot the loopback fixture server, run the WebKit blocking probe, stop it."""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
probe = ROOT / "out/check-blocking"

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
    alternate = base.replace("127.0.0.1", "localhost")
    subprocess.run([str(probe), base, alternate], check=True, timeout=180)
finally:
    server.terminate()
    try:
        server.wait(timeout=5)
    except subprocess.TimeoutExpired:
        server.kill()
