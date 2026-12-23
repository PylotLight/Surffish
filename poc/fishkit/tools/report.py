"""Summarize manual gates for the current binaries without inferring GUI success."""

from collections import Counter
import json
from pathlib import Path
import re
import sys

from audit import OUT, ROOT, check, digest


def report():
    inventory = json.loads((OUT / "audit.json").read_text())
    cases = re.findall(r"^\|\s*([A-Z]\d\d)\s*\|", (ROOT / "TESTS.md").read_text(), re.M)
    check(len(cases) == len(set(cases)) and len(cases) >= 32, "Duplicate or missing acceptance IDs")
    owners = inventory["targets"]
    check(set(owners) == {"FishWindow", "FishKitControl", "FishKitLab", "FishStatus"}, "Incomplete build inventory")
    for name, data in owners.items():
        binary = OUT / f"{name}.app" / "Contents/MacOS" / name
        check(data["sha256"] == digest(binary), "Binaries changed; rerun audit")

    path = OUT / "evidence"
    path.mkdir(exist_ok=True)
    results = {}
    for source in sorted(path.glob("*/checks.json")):
        record = json.loads(source.read_text())
        target = record["target"]
        check(target in owners, f"{source}: unknown target")
        if record["sha256"] != owners[target]["sha256"]:
            print(f"Historical evidence, excluded: {source.parent.name}")
            continue
        for key in ("reviewer", "os", "hardware"):
            check(isinstance(record[key], str) and record[key].strip(), f"{source}: missing {key}")
        for row in record["checks"]:
            code = row["case"]
            status = row["status"]
            check(code in cases and status in ("pass", "fail", "blocked", "unsupported", "manual pending"),
                  f"{source}: invalid case or status")
            check(isinstance(row["notes"], str) and row["notes"].strip(), f"{source}: no observations")
            if code.startswith("R") and status == "pass":
                image = (source.parent / row["capture"]).resolve()
                check(image.parent == source.parent.resolve() and image.is_file()
                      and image.suffix.lower() in (".png", ".jpeg", ".jpg", ".heic")
                      and image.stat().st_size > 0, f"{source}: missing local capture")
            key = (target, record["os"], record["hardware"], code)
            check(key not in results, f"Resolve duplicate verdict for {key}")
            results[key] = status

    browser_gates = [case for case in cases if case[0] in "BRWA"]
    status_gates = [case for case in cases if case[0] == "S"]
    for target in sorted(owners):
        gates = status_gates if target == "FishStatus" else browser_gates
        print(target, owners[target]["sha256"])
        cohorts = sorted({(os, hw) for name, os, hw, _ in results if name == target})
        if not cohorts:
            label = "F7 S01" if target == "FishStatus" else "F0–F3"
            print(f"  No manual evidence. {len(gates)} {label} checks open.")
        for os, hw in cohorts:
            statuses = {case: results.get((target, os, hw, case), "unrun") for case in gates}
            pending = [case for case, status in statuses.items() if status != "pass"]
            print(f"  {os} / {hw}: {dict(Counter(statuses.values()))}")
            print("  Open:", ", ".join(pending) or "none in this cohort; reviewer decision required")
    print("Report validation only. The command does not accept a host or advance to F4.")


if __name__ == "__main__":
    try:
        report()
    except (OSError, ValueError, KeyError, TypeError) as error:
        sys.exit(f"FishKit report failed: {error}")
