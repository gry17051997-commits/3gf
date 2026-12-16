from pathlib import Path
import re

ANDROID = Path("android")
MIRROR_URL = "https://maven-central.storage-download.googleapis.com/maven2/"

if not ANDROID.is_dir():
    raise SystemExit("Generated Android project not found.")

settings_candidates = [ANDROID / "settings.gradle", ANDROID / "settings.gradle.kts"]
settings = next((path for path in settings_candidates if path.exists()), None)
if settings is None:
    raise SystemExit("Generated Android settings.gradle file not found.")

changed = []
occurrences = 0


def mirror_line(path: Path) -> str:
    if path.suffix == ".kts":
        return f'maven {{ url = uri("{MIRROR_URL}") }}'
    return f"maven {{ url '{MIRROR_URL}' }}"


for path in ANDROID.rglob("*"):
    if not path.is_file() or path.suffix not in {".gradle", ".kts"}:
        continue

    original = path.read_text(encoding="utf-8")
    if MIRROR_URL in original:
        continue

    mirror = mirror_line(path)
    # Match repositories blocks regardless of whether the opening brace is
    # on its own line or appears inline with another Gradle declaration.
    pattern = re.compile(r"(\brepositories\s*\{)")
    updated, count = pattern.subn(lambda match: match.group(1) + "\n        " + mirror, original)

    if count:
        path.write_text(updated, encoding="utf-8")
        changed.append(str(path))
        occurrences += count

# Expo SDK templates can omit repositories blocks in settings.gradle.
# In that case explicitly define both plugin and dependency repositories.
settings_text = settings.read_text(encoding="utf-8")
if MIRROR_URL not in settings_text:
    mirror = mirror_line(settings)
    additions = []
    if not re.search(r"\bpluginManagement\s*\{", settings_text):
        additions.append(
            "pluginManagement {\n"
            "    repositories {\n"
            f"        {mirror}\n"
            "        gradlePluginPortal()\n"
            "        google()\n"
            "        mavenCentral()\n"
            "    }\n"
            "}"
        )
    else:
        # pluginManagement exists but has no repositories block.
        if not re.search(r"\bpluginManagement\s*\{[\s\S]*?\brepositories\s*\{", settings_text):
            additions.append(
                "pluginManagement {\n"
                "    repositories {\n"
                f"        {mirror}\n"
                "        gradlePluginPortal()\n"
                "        google()\n"
                "        mavenCentral()\n"
                "    }\n"
                "}"
            )

    if not re.search(r"\bdependencyResolutionManagement\s*\{", settings_text):
        additions.append(
            "dependencyResolutionManagement {\n"
            "    repositories {\n"
            f"        {mirror}\n"
            "        google()\n"
            "        mavenCentral()\n"
            "    }\n"
            "}"
        )
    elif not re.search(r"\bdependencyResolutionManagement\s*\{[\s\S]*?\brepositories\s*\{", settings_text):
        additions.append(
            "dependencyResolutionManagement {\n"
            "    repositories {\n"
            f"        {mirror}\n"
            "        google()\n"
            "        mavenCentral()\n"
            "    }\n"
            "}"
        )

    if additions:
        settings_text = settings_text.rstrip() + "\n\n" + "\n\n".join(additions) + "\n"
        settings.write_text(settings_text, encoding="utf-8")
        changed.append(str(settings))
        occurrences += len(additions)

if MIRROR_URL not in settings.read_text(encoding="utf-8"):
    raise SystemExit("Maven Central mirror could not be configured in settings.gradle.")

print(
    f"Configured Google-hosted Maven Central mirror in {occurrences} Gradle repository locations."
)
for path in sorted(set(changed)):
    print(f"Updated: {path}")
