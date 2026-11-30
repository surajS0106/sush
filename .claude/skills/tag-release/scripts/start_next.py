"""Move main on to the next version after a release.

Bumps every version file (only the sush / sush-core entries in Cargo.lock) and moves
UNRELEASED + UNRELEASED_SUMMARY in changelog.ts into RELEASED under the released version.
Usage: python3 -I start_next.py [next]   (default: next minor). Run from the repo root.
"""
import datetime, json, re, sys
from pathlib import Path

CONF = Path("apps/desktop/src-tauri/tauri.conf.json")
JSONS = [CONF, Path("apps/desktop/package.json"), Path("apps/server/package.json"), Path("apps/viewer/package.json")]
CHANGELOG = Path("apps/desktop/src/lib/changelog.ts")

cur = json.loads(CONF.read_text())["version"]
if len(sys.argv) > 1:
    nxt = sys.argv[1].removeprefix("v")
else:
    major, minor, _ = cur.split(".")
    nxt = f"{major}.{int(minor) + 1}.0"
print(f"{cur} -> {nxt}")


def sub_once(text, pattern, repl, what):
    new, n = re.subn(pattern, repl, text, count=1, flags=re.M)
    if n != 1:
        sys.exit(f"could not find {what}")
    return new


for p in JSONS:
    p.write_text(sub_once(p.read_text(), rf'^(\s*"version": )"{re.escape(cur)}"', rf'\1"{nxt}"', f"version in {p}"))

cargo = Path("Cargo.toml")
cargo.write_text(sub_once(cargo.read_text(), rf'^version = "{re.escape(cur)}"$', f'version = "{nxt}"', "version in Cargo.toml"))

lock = Path("Cargo.lock")
text = lock.read_text()
for name in ("sush", "sush-core"):
    text = sub_once(text, rf'^(name = "{name}"\nversion = )"{re.escape(cur)}"$', rf'\1"{nxt}"', f"{name} in Cargo.lock")
lock.write_text(text)

# Notes: UNRELEASED -> a new RELEASED entry.
s = CHANGELOG.read_text()
summary = re.search(r'^export const UNRELEASED_SUMMARY = (".*");$', s, re.M)
items = re.search(r'^export const UNRELEASED: Change\[\] = \[\n(.*?)^\];\n', s, re.M | re.S)
if not summary or not items:
    sys.exit("could not find UNRELEASED / UNRELEASED_SUMMARY in changelog.ts")
lines = [l.strip() for l in items.group(1).splitlines() if l.strip()]
if not lines:
    sys.exit("UNRELEASED is empty: nothing to move")
s = s.replace(items.group(0), "export const UNRELEASED: Change[] = [];\n", 1)
s = s.replace(summary.group(0), 'export const UNRELEASED_SUMMARY = "";', 1)
entry = (
    "const RELEASED: Release[] = [\n  {\n"
    f'    version: "{cur}",\n'
    f'    date: "{datetime.date.today().isoformat()}",\n'
    + (f"    summary: {summary.group(1)},\n" if summary.group(1) != '""' else "")
    + "    changes: [\n"
    + "".join(f"      {l}\n" for l in lines)
    + "    ],\n  },\n"
)
s = sub_once(s, r"^const RELEASED: Release\[\] = \[\n", lambda _: entry, "RELEASED in changelog.ts")
CHANGELOG.write_text(s)
print(f"moved {len(lines)} notes into RELEASED {cur}")
