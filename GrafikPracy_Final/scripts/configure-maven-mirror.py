from pathlib import Path

ANDROID = Path("android")
MIRROR_URL = "https://maven-central.storage-download.googleapis.com/maven2/"

if not ANDROID.is_dir():
    raise SystemExit("Generated Android project not found.")

changed = []
occurrences = 0

for path in ANDROID.rglob("*"):
    if not path.is_file() or path.suffix not in {".gradle", ".kts"}:
        continue

    original = path.read_text(encoding="utf-8")
    lines = original.splitlines(keepends=True)
    if path.suffix == ".kts":
        mirror = f'maven {{ url = uri("{MIRROR_URL}") }}'
    else:
        mirror = f"maven {{ url '{MIRROR_URL}' }}"

    updated = []
    previous_was_mirror = False
    file_occurrences = 0

    for line in lines:
        is_maven_central = "mavenCentral()" in line
        if is_maven_central and not previous_was_mirror and MIRROR_URL not in line:
            indent = line[:len(line) - len(line.lstrip(" \t"))]
            newline = "\n" if line.endswith("\n") else ""
            updated.append(f"{indent}{mirror}{newline}")
            file_occurrences += 1
        updated.append(line)
        previous_was_mirror = MIRROR_URL in line

    if file_occurrences:
        path.write_text("".join(updated), encoding="utf-8")
        changed.append(str(path))
        occurrences += file_occurrences

settings_candidates = [ANDROID / "settings.gradle", ANDROID / "settings.gradle.kts"]
settings = next((path for path in settings_candidates if path.exists()), None)
if settings is None:
    raise SystemExit("Generated Android settings.gradle file not found.")

settings_text = settings.read_text(encoding="utf-8")
if MIRROR_URL not in settings_text:
    raise SystemExit(
        "Maven Central mirror was not added to settings.gradle plugin/dependency repositories."
    )

print(
    f"Configured Google-hosted Maven Central mirror in {occurrences} repository entries "
    f"across {len(changed)} Gradle files."
)
for path in changed:
    print(f"Updated: {path}")
