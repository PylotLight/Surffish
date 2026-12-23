"""Five fresh launches per browser build; report FISHKIT_PERF samples."""

import os
import re
import statistics
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out"
TARGETS = ["FishWindow", "FishKitLab", "FishKitControl"]
NSH = ROOT.parent / "nsh/.nsh/out/Surffish NSH Frame.app/Contents/MacOS/SurffishNSHFrame"
SAMPLES = 5
TIMEOUT = 10
PATTERN = re.compile(r"^FISHKIT_PERF ([a-z-]+)=([0-9.]+)$")


def run(target: Path, env: dict[str, str]) -> dict[str, list[float]]:
    process = subprocess.Popen(
        [str(target)],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        env=env,
    )
    try:
        output, _ = process.communicate(timeout=TIMEOUT)
    except subprocess.TimeoutExpired:
        process.terminate()
        try:
            output, _ = process.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            output, _ = process.communicate()
    marks: dict[str, list[float]] = {}
    for line in output.splitlines():
        match = PATTERN.match(line)
        if match:
            marks.setdefault(match.group(1), []).append(float(match.group(2)))
    return marks


def main() -> None:
    env = dict(os.environ, FISHKIT_PERF="1")
    rows = []
    for name in TARGETS:
        target = OUT / f"{name}.app/Contents/MacOS/{name}"
        if not target.is_file():
            sys.exit(f"missing build: {target}; run bash lab.sh verify first")
        samples = [run(target, env) for _ in range(SAMPLES)]
        keys = sorted({key for sample in samples for key in sample})
        row = {"target": name, "samples": len(samples)}
        for key in keys:
            values = [sample[key][0] for sample in samples if key in sample and sample[key]]
            row[key] = {"count": len(values), "values": values, "median": statistics.median(values) if values else None}
        rows.append(row)
    if NSH.is_file():
        samples = [run(NSH, env) for _ in range(SAMPLES)]
        keys = sorted({key for sample in samples for key in sample})
        row = {"target": "SurffishNSHFrame", "samples": len(samples)}
        for key in keys:
            values = [sample[key][0] for sample in samples if key in sample and sample[key]]
            row[key] = {"count": len(values), "values": values, "median": statistics.median(values) if values else None}
        rows.append(row)
    else:
        print(f"NSH reference absent; skipped: {NSH}")
    (OUT / "perf.json").write_text(__import__("json").dumps(rows, indent=2) + "\n")
    for row in rows:
        print(f"{row['target']}: {row['samples']} samples")
        for key, value in row.items():
            if key in ("target", "samples"):
                continue
            median = value["median"]
            print(f"  {key}: {value['count']}/{row['samples']} median={median if median is not None else 'n/a'}")
            print(f"    {value['values']}")


if __name__ == "__main__":
    main()
