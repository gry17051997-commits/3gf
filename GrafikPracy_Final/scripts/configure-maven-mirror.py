from pathlib import Path
import re

ANDROID = Path("android")
MIRROR_URL = "https://maven-central.storage-download.googleapis.com/maven2/"

if not ANDROID.is_dir():
    raise SystemExit("Generated Android project not found.")

changed = []
occurrences = 0


def configure_file(path: Path) -> int:
    text = path.read_text(encoding="utf-8")
    if MIRROR_URL in text:
        return 0

    if path.suffix == ".kts":
        mirror = f'maven {{ url = uri("{MIRROR_URL}") }}'
    else:
        mirror = f"maven {{ url '{MIRROR_URL}' }}"

    # Handle both standalone and inline forms such as:
    # google(); mavenCentral(); gradlePluginPortal()
    pattern = re.compile(r"\bmavenCentral\b\s*(?:\(\s*\))?")
    updated, count = pattern.subn(lambda match: mirror + "\n" + match.group(0), text)

    # Some Expo/Gradle templates omit mavenCentral() from settings.gradle.
    # In that case, add the mirror to each declared repositories block.
    if count == 0:
        block_pattern = re.compile(r"(?m)^(\s*)repositories\s*\{")
        def add_to_block(match):
            indent = match.group(1) + "    "
            return match.group(0) + "\n" + indent + mirror
        updated, count = block_pattern.subn(add_to_block, text)

    if count:
        path.write_text(updated, encoding="utf-8")
    return count


for path in ANDROID.rglob("*"):
    if not path.is_file() or path.suffix not in {".gradle", ".kts"}:
        continue
    count = configure_file(path)
    if count:
        changed.append(str(path))
        occurrences += count

settings_candidates = [ANDROID / "settings.gradle", ANDROID / "settings.gradle.kts"]
settings = next((path for path in settings_candidates if path.exists()), None)
if settings is None:
    raise SystemExit("Generated Android settings.gradle file not found.")

settings_text = settings.read_text(encoding="utf-8")
if MIRROR_URL not in settings_text:
    raise SystemExit(
        "Could not add Maven Central mirror to generated settings.gradle. "
        "The file has no supported repositories block."
    )

print(
    f"Configured Google-hosted Maven Central mirror in {occurrences} repository entries "
    f"across {len(changed)} Gradle files."
)
for path in changed:
    print(f"Updated: {path}")
