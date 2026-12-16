from pathlib import Path
import re

ANDROID = Path("android")
MIRROR_URL = "https://maven-central.storage-download.googleapis.com/maven2/"

if not ANDROID.is_dir():
    raise SystemExit("Generated Android project not found.")

changed = []
occurrences = 0

for path in ANDROID.rglob("*"):
    if not path.is_file() or path.suffix not in {".gradle", ".kts"}:
        continue
    text = path.read_text(encoding="utf-8")
    if MIRROR_URL in text:
        continue

    if path.suffix == ".kts":
        mirror = f'maven {{ url = uri("{MIRROR_URL}") }}'
    else:
        mirror = f"maven {{ url '{MIRROR_URL}' }}"

    def add_mirror(match):
        indent = match.group(1)
        return f"{indent}{mirror}\n{indent}mavenCentral()"

    updated, count = re.subn(r"(?m)^(\\s*)mavenCentral\\(\\)", add_mirror, text)
    if count:
        path.write_text(updated, encoding="utf-8")
        changed.append(str(path))
        occurrences += count

settings = ANDROID / "settings.gradle"
if not settings.exists():
    settings = ANDROID / "settings.gradle.kts"
if not settings.exists():
    raise SystemExit("Generated Android settings.gradle file not found.")
settings_text = settings.read_text(encoding="utf-8")
if MIRROR_URL not in settings_text:
    raise SystemExit("Maven Central mirror was not added to settings.gradle plugin/dependency repositories.")

print(f"Configured Google-hosted Maven Central mirror in {occurrences} repository entries across {len(changed)} Gradle files.")
for path in changed:
    print(f"Updated: {path}")
