"""Check local build inputs and application contents, with explicit trust boundaries."""

import hashlib
import json
import plistlib
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out"
REVISION = "2d107f137191b2c89b36998034017627a48fbf34"
COMPILER = "32d3a8daea9302f9bef714a485a422583c6639af40398ab4aebd96c79e736ca8"
SHADERS = "88b75edff1bbd3e7ab13513fa88be6906eb5bca94f6bc284b01cfc59e54fe4dd"
SYSTEM = ("/usr/lib/", "/System/Library/")
APPLE = ("/Library/Developer/CommandLineTools/", "/Applications/Xcode.app/Contents/Developer/")
RUST = re.compile(r"rust_eh_personality|__rust_(alloc|dealloc|realloc)|_RN[vst]|rust_begin_unwind|\.rlib\b")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(*args):
    return subprocess.check_output(args, text=True)


def packages():
    hashes = {}
    lock = (ROOT / "package.lock").read_text()
    for block in re.findall(r"LockedDep \{([^}]+)\}", lock):
        fields = dict(re.findall(r'(\w+): "([^"]+)"', block))
        check(fields["commit"] == REVISION and fields["url"] == "https://github.com/anomalyco/blood.git",
              f"Unreviewed dependency: {fields['name']}")
        key = fields["hash"].removeprefix("blake3:")
        check(re.fullmatch("[0-9a-f]{64}", key) and fields["name"] not in hashes, "Invalid workspace lock")
        folder = ROOT / ".blood/pkgs" / key
        check(folder.is_dir(), f"Missing {fields['name']}; run tests and builds first")
        hashes[fields["name"]] = key
        manifest = (folder / "package.blood").read_text()
        if fields["name"] == "ui":
            check(digest(folder / "mac/shaders.metallib") == SHADERS, "Unreviewed Metal library")
            native = re.search(r"macos: Link \{([^}]+)\}", manifest)
            check(native and 'c_sources: ["mac/shell_mac.m", "mac/metal_mac.m", "mac/a11y_mac.m"]'
                  in native[1], "Unexpected macOS host sources")
        else:
            check("macos: Link" not in manifest and "common: Link" not in manifest,
                  f"Additional native package: {fields['name']}")
    check(set(hashes) == {"abi", "ui", "ui.authority", "ui.doc", "ui.handoff", "ui.render_plan",
                          "ui.tokens", "verify"}, "Dependency inventory changed")
    return hashes


def link_inputs(target):
    text = (OUT / f"{target}.map").read_text()
    objects = re.findall(r"^\[\s*\d+\] (.+)$", text.split("# Sections:")[0], re.M)
    check(objects and "# Arch: arm64" in text, f"{target}: missing arm64 map")
    swift = {"Model", "Policy", "Chrome", "SiteIcon", "Perf", "Session", "History", "main"}
    if target == "FishStatus":
        swift = {"Model", "Policy", "main"}
    found = set()
    blood = []
    native = {}
    expected = {"_fish_attach", "_blood_mac_nswindow", "_ui_metal_create", "_ui_mac_a11y_create", "_FishHostID"}
    for obj in objects:
        if obj == "linker synthesized":
            continue
        if obj.startswith(APPLE) and (obj.endswith(".tbd") or "/libclang_rt.osx.a(" in obj):
            continue
        if target == "FishWindow" and re.fullmatch(r"\.blood/store-main/k2-objects/c[0-9a-f]{64}\.o", obj):
            symbols = run("nm", "-gU", ROOT / "window" / obj)
            markers = [name for name in expected if f" T {name}\n" in symbols]
            check(len(markers) == 1 and markers[0] not in native and not RUST.search(symbols),
                  f"Unrecognized native object: {obj}")
            native[markers[0]] = obj
            continue
        if target != "FishWindow" and obj == "out/ShieldRules.o":
            symbols = run("nm", "-gU", ROOT / "out/ShieldRules.o")
            check(" T _FishHostID\n" in symbols and not RUST.search(symbols), f"Unrecognized shield object: {obj}")
            native["_FishHostID"] = obj
            continue
        if target == "FishWindow" and re.fullmatch(r"\.blood/store-main/k2-objects/o[0-9a-f]{64}\.o", obj):
            check((ROOT / "window" / obj).is_file(), f"Missing Blood input: {obj}")
            blood.append(obj)
            continue
        if target == "FishKitLab" and re.fullmatch(r"out/libfishcore\.a\(o[0-9a-f]+\.o\)", obj):
            blood.append(obj)
            continue
        name = re.fullmatch(r"(.+)-\d+\.o", Path(obj).name)
        if target != "FishWindow" and name and name[1] in swift and "/TemporaryDirectory." in obj:
            found.add(name[1])
            continue
        raise ValueError(f"{target}: unrecognized link input {obj}")
    check(target == "FishWindow" or found == swift, f"{target}: stale Swift source list")
    check(target != "FishWindow" or set(native) == expected, "Incomplete native host")
    check(bool(blood) == (target not in ("FishKitControl", "FishStatus")), f"{target}: unexpected Blood linkage")
    return {"swift": sorted(found), "blood": blood, "native": native}


def bundle(target):
    app = OUT / f"{target}.app"
    contents = app / "Contents"
    exe = contents / "MacOS" / target
    resources = contents / "Resources"
    files = {"Info.plist", "_CodeSignature/CodeResources", f"MacOS/{target}"}
    if target != "FishStatus":
        files.add("Resources/page.html")
    if target not in ("FishKitControl", "FishStatus"):
        for name in ("LICENSE", "THIRD-PARTY-NOTICES.md", "UNICODE-LICENSE.txt"):
            files.add(f"Resources/Blood/{name}")
            check(digest(resources / "Blood" / name) == digest(OUT / "blood" / name), f"Wrong {name}")
    entries = list(app.rglob("*"))
    check(not any(p.is_symlink() for p in entries), f"{target}: bundle symlink")
    check({str(p.relative_to(app)) for p in entries if p.is_file()} ==
          {"Contents/" + name for name in files}, f"{target}: unexpected bundle contents")
    if target != "FishStatus":
        check(digest(resources / "page.html") == digest(ROOT / "fixtures/page.html"), "Stale HTML fixture")
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    check(info["CFBundleIdentifier"] == f"com.pylotlight.fishkit.{target}" and
          info["CFBundleExecutable"] == target, f"{target}: wrong identity")
    run("codesign", "--verify", "--strict", app)
    check(run("lipo", "-archs", exe).strip() == "arm64", f"{target}: unexpected architecture")
    libs = [line.strip().split(" (compatibility")[0] for line in run("otool", "-L", exe).splitlines()[1:]]
    check(all(lib.startswith(SYSTEM) for lib in libs), f"{target}: non-system dynamic dependency")
    check(any("/WebKit.framework/" in lib for lib in libs) == (target != "FishStatus"),
          f"{target}: wrong WebKit dependency")
    symbols = run("nm", exe)
    check(not RUST.search(symbols), f"{target}: Rust symbol detected")
    check((" _fish_step\n" in symbols) == (target == "FishKitLab"), f"{target}: wrong reducer")
    if target == "FishWindow":
        for symbol in ("_blood_mac_nswindow", "_fish_attach", "_fish_detach", "_fish_layout", "_fish_navigate", "_blood_ui_set_glass"):
            check(f" {symbol}\n" in symbols, f"Missing native integration: {symbol}")
    inventory = link_inputs(target)
    print(f"{target}: signed arm64, {len(libs)} system libraries, {len(inventory['blood'])} Blood objects")
    return {"sha256": digest(exe), "libraries": libs, "objects": inventory}


def main():
    check(digest(OUT / "blood/blood") == COMPILER, "Unreviewed Blood executable")
    for p in ROOT.rglob("*"):
        if {"out", ".blood"}.intersection(p.relative_to(ROOT).parts):
            continue
        check(p.name not in ("Cargo.toml", "Cargo.lock") and p.suffix not in (".rs", ".rlib", ".a", ".o", ".dylib"),
              f"Unexpected project input: {p}")
    report = {"compiler": COMPILER, "shader": SHADERS, "revision": REVISION,
              "packages": packages(), "archive": digest(OUT / "libfishcore.a"),
              "targets": {name: bundle(name) for name in ("FishKitControl", "FishKitLab", "FishWindow", "FishStatus")}}
    (OUT / "audit.json").write_text(json.dumps(report, indent=2) + "\n")
    print("Inventory passed. Trust boundary: Apple SDK, pinned Blood compiler/runtime and bundled shaders.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(f"FishKit audit failed: {error}")
