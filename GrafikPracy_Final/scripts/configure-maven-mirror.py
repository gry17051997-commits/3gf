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


def mirror_line(path: Path) -> str:
    if path.suffix == ".kts":
        return f'maven {{ url = uri("{MIRROR_URL}") }}'
    return f"maven {{ url '{MIRROR_URL}' }}"


def matching_brace(source: str, opening: int) -> int:
    depth = 0
    quote = None
    escaped = False
    for index in range(opening, len(source)):
        char = source[index]
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
            continue
        if char in ("'", '"'):
            quote = char
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return index
    raise SystemExit("Unbalanced braces in generated Gradle settings.")


def inject_repository(source: str, block_name: str, mirror: str) -> str:
    match = re.search(r"\b" + re.escape(block_name) + r"\s*\{", source)
    if not match:
        if block_name == "dependencyResolutionManagement":
            repositories = (
                "\\n    repositories {\\n"
                "        " + mirror + "\\n"
                "        google()\\n"
                "        mavenCentral()\\n"
                "    }\\n"
            )
        elif block_name == "pluginManagement":
            repositories = (
                "\\n    repositories {\\n"
                "        " + mirror + "\\n"
                "        google()\\n"
                "        gradlePluginPortal()\\n"
                "        mavenCentral()\\n"
                "    }\\n"
            )
        else:
            raise SystemExit(f"Expected {block_name} block is missing from settings.gradle.")
        return source.rstrip() + "\\n\\n" + block_name + " {" + repositories + "}\\n"

    block_open = source.find("{", match.start())
    block_close = matching_brace(source, block_open)
    block = source[block_open + 1:block_close]
    if MIRROR_URL in block:
        return source

    repositories = re.search(r"\brepositories\s*\{", block)
    if repositories:
        repo_open = block_open + 1 + repositories.end() - 1
        insertion = repo_open + 1
        return source[:insertion] + "\n        " + mirror + source[insertion:]

    insertion = block_open + 1
    repo_block = "\n    repositories {\n        " + mirror + "\n    }"
    return source[:insertion] + repo_block + source[insertion:]


changed = []
occurrences = 0
settings_text = settings.read_text(encoding="utf-8")

for block_name in ("pluginManagement", "dependencyResolutionManagement"):
    before = settings_text
    settings_text = inject_repository(settings_text, block_name, mirror_line(settings))
    if settings_text != before:
        occurrences += 1
        changed.append(str(settings))

if settings_text != settings.read_text(encoding="utf-8"):
    settings.write_text(settings_text, encoding="utf-8")

for path in ANDROID.rglob("*"):
    if not path.is_file() or path.suffix not in {".gradle", ".kts"} or path == settings:
        continue
    original = path.read_text(encoding="utf-8")
    if MIRROR_URL in original:
        continue
    mirror = mirror_line(path)
    pattern = re.compile(r"(\brepositories\s*\{)")
    updated, count = pattern.subn(lambda match: match.group(1) + "\n        " + mirror, original)
    if count:
        path.write_text(updated, encoding="utf-8")
        changed.append(str(path))
        occurrences += count

verified = settings.read_text(encoding="utf-8")
for block_name in ("pluginManagement", "dependencyResolutionManagement"):
    match = re.search(r"\b" + re.escape(block_name) + r"\s*\{", verified)
    if not match:
        raise SystemExit(f"Missing {block_name} after Maven mirror configuration.")
    opening = verified.find("{", match.start())
    closing = matching_brace(verified, opening)
    if MIRROR_URL not in verified[opening:closing]:
        raise SystemExit(f"Maven mirror missing from {block_name} repositories.")

print(f"Configured Google-hosted Maven Central mirror in {occurrences} Gradle repository locations.")
for path in sorted(set(changed)):
    print(f"Updated: {path}")
