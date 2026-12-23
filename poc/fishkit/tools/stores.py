"""Use a fresh WebKit store per run. Never accept an app profile ID."""

from pathlib import Path
import subprocess
import uuid

probe = Path(__file__).resolve().parents[1] / "out/check-stores"
subprocess.run([probe], check=True, timeout=20)
identifier = "f15c0000" + str(uuid.uuid4())[8:]
try:
    for phase in ("write", "reopen", "confirm"):
        subprocess.run([probe, phase, identifier], check=True, timeout=20)
finally:
    subprocess.run([probe, "cleanup", identifier], check=True, timeout=20)
print("Passed persistent WebKit cookie relaunch, clear, second relaunch and removal")
