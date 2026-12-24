"""E4 smoke test on an isolated Android emulator, never on a physical device."""
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = "pl.grafikpracy.threegf"
DB = f"/data/data/{PACKAGE}/databases/RKStorage"
EVIDENCE = Path(os.environ["E4_EVIDENCE"])
EVIDENCE.mkdir(parents=True, exist_ok=True)
PREF = "3gf-local-access-mode-v1"
KEY = "3gf-cached-user-v1"

def adb(*args, binary=False, check=True):
    p = subprocess.run(["adb", *args], capture_output=True, check=False, timeout=420 if args[0] == "install" else 90)
    if check and p.returncode:
        raise RuntimeError(f"adb {args}: {p.stderr.decode(errors='replace')}")
    return p.stdout if binary else p.stdout.decode(errors="replace").strip()

def dump():
    adb("shell", "uiautomator", "dump", "/sdcard/e3-window.xml")
    return ET.fromstring(adb("exec-out", "cat", "/sdcard/e3-window.xml"))

def find(root, text, *, clickable=False):
    for node in root.iter("node"):
        if clickable and (node.get("clickable") != "true" or node.get("enabled") != "true"):
            continue
        if text.casefold() in (node.get("text", "") + " " + node.get("content-desc", "")).casefold():
            bounds = [int(x) for x in re.findall(r"\d+", node.get("bounds", ""))]
            if len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]:
                return bounds
    return None

def wait(text, seconds=120):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            root = dump()
            if find(root, "BŁĄD APLIKACJI"):
                raise AssertionError("Application crash boundary visible")
            b = find(root, text)
            if b:
                return b
        except (RuntimeError, ET.ParseError):
            pass
        time.sleep(1)
    print([(n.get("package"),n.get("text"),n.get("content-desc")) for n in dump().iter("node")][:35])
    raise AssertionError(f"Missing visible UI: {text}")

def tap(bounds):
    x1, y1, x2, y2 = bounds
    adb("shell", "input", "tap", str((x1+x2)//2), str((y1+y2)//2))

def launch():
    adb("shell", "am", "force-stop", PACKAGE)
    adb("shell", "monkey", "-p", PACKAGE, "1")


def capture(name):
    (EVIDENCE / (name + ".png")).write_bytes(adb("exec-out", "screencap", "-p", binary=True))
    root = dump()
    (EVIDENCE / (name + ".xml")).write_text(ET.tostring(root, encoding="unicode"))
    return root

def stop_and_copy(directory):
    adb("shell", "am", "force-stop", PACKAGE)
    local = Path(directory) / "RKStorage"
    adb("pull", DB, str(local))
    for suffix in ("-wal", "-shm"):
        if adb("shell", f"test -f {DB}{suffix} && echo yes", check=False) == "yes":
            adb("pull", DB + suffix, str(local) + suffix)
    return local

def read_values(path):
    with sqlite3.connect(path) as con:
        rows = dict(con.execute("select key, value from catalystLocalStorage where key in (?,?)", (KEY, PREF)))
    return {key: json.loads(rows[key]) for key in (KEY, PREF)}

def seed(prefs):
    with tempfile.TemporaryDirectory() as temp:
        path = stop_and_copy(temp)
        with sqlite3.connect(path) as con:
            state = {"uid":"fixture","role":"employee","email":"fixture@example.invalid"}
            for key, value in ((KEY, state), (PREF, prefs)):
                con.execute("insert or replace into catalystLocalStorage(key, value) values(?,?)", (key, json.dumps(value)))
            con.commit()
            con.execute("pragma wal_checkpoint(TRUNCATE)")
            con.execute("pragma journal_mode=DELETE")
        upload = "/data/local/tmp/grafik-e3-fixture.db"
        adb("push", str(path), upload)
        # Existing destination file is owned by the app. Preserve the inode and SELinux context.
        adb("shell", f"cat {upload} > {DB} && rm -f {DB}-wal {DB}-shm {upload}")
        return state, prefs

def snapshot():
    with tempfile.TemporaryDirectory() as temp:
        state = read_values(stop_and_copy(temp))
    return state[KEY], state[PREF]

def isolation_checks(airplane, wifi, routes, routes6, connectivity, dummy_link=""):
    defaults = re.findall(r"(?m)^[ \t]*Active default network:[ \t]*([^\r\n]+)", connectivity, re.I)
    networks = re.findall(r"(?m)^[ \t]*Current Networks:[ \t]*\r?\n([\s\S]*?)(?=^[ \t]*Status for known UIDs:)", connectivity)
    dummy_verified = bool(re.search(r"(?m)^[ \t]+dummy(?:[ \t]+[^\r\n]*)?$", dummy_link)
                          and re.search(r"(?m)^\d+:[ \t]+dummy0:", dummy_link))
    rejected = []
    for line in (routes + "\n" + routes6).splitlines():
        line = line.strip()
        if not line:
            continue
        devs = re.findall(r"\bdev[ \t]+(\S+)", line)
        safe = False
        if not re.search(r"\b(?:via|nexthop|encap)\b", line):
            if devs == ["lo"]:
                safe = bool(re.match(r"^(?:local|broadcast) (?:127\.[0-9.]+(?:/8)?|::1)(?: |$)", line))
            elif devs == ["dummy0"] and dummy_verified:
                if line.startswith("default "):
                    safe = bool(re.fullmatch(r"default dev dummy0 table dummy0 proto static(?: scope link)?(?: metric \d+)?(?: pref medium)?", line))
                else:
                    safe = bool(re.match(r"^(?:(?:local|multicast) )?(?:fe80:[0-9a-f:]+(?:/64)?|ff00::/8) dev dummy0(?: |$)", line, re.I))
        if not safe:
            rejected.append(line)
    return {
        "airplane": airplane == "1", "wifi": wifi == "0",
        "default_network": len(defaults) == 1 and defaults[0].strip().lower() in ("none", "null"),
        "current_networks": len(networks) == 1 and not networks[0].strip(),
        "routes": not rejected, "rejected_routes": rejected,
        "dummy_verified": dummy_verified,
    }

def isolated(airplane, wifi, routes, routes6, connectivity, dummy_link=""):
    checks = isolation_checks(airplane, wifi, routes, routes6, connectivity, dummy_link)
    return all(checks[key] for key in ("airplane", "wifi", "default_network", "current_networks", "routes"))

def test_isolation():
    good = "Active default network: none\nCurrent Networks:\n\nStatus for known UIDs:\nmDefaultNetwork=null"
    dummy = "3: dummy0: <BROADCAST,NOARP,UP> mtu 1500\n    dummy addrgenmode eui64 numtxqueues 1 numrxqueues 1 gso_max_size 65536 gso_max_segs 65535"
    v4 = "default dev dummy0 table dummy0 proto static scope link\nlocal 127.0.0.0/8 dev lo\nlocal 127.0.0.1 dev lo\nbroadcast 127.255.255.255 dev lo"
    v6 = "fe80::/64 dev dummy0 table dummy0 proto kernel metric 256 pref medium\ndefault dev dummy0 table dummy0 proto static metric 1024 pref medium\nlocal ::1 dev lo\nlocal fe80::1846:51ff:fe43:abc1 dev dummy0\nmulticast ff00::/8 dev dummy0"
    assert isolated("1", "0", "", "", good)
    assert isolated("1", "0", v4, v6, good, dummy)
    for bad in ("tun", "dummy_fake"):
        assert not isolated("1", "0", v4, v6, good, dummy.replace("    dummy ", "    " + bad + " "))
    assert not isolated("1", "0", v4, v6, good)
    for bad in ("default dev eth0", "10.0.2.0/24 dev eth0", "192.168.1.0/24 dev wlan0", "default via 10.0.2.2 dev dummy0", "default dev dummy0 table main"):
        assert not isolated("1", "0", v4 + "\n" + bad, v6, good, dummy)
    assert not isolated("1", "0", v4, v6 + "\ndefault via fe80::1", good, dummy)
    assert not isolated("1", "0", v4, v6, good.replace("none", "100"), dummy)
    assert not isolated("1", "0", v4, v6, good.replace("Current Networks:\n", "Current Networks:\n  NetworkAgentInfo wlan0\n"), dummy)
    assert not isolated("1", "0", "", "", "Active default network: none")
    assert not isolated("1", "0", "", "", good + "\nActive default network: 100")
    assert not isolated("0", "0", "", "", good)
    assert not isolated("1", "1", "", "", good)

if __name__ == "__main__":
    test_isolation()
    assert adb("shell", "getprop", "ro.kernel.qemu") == "1", "Refuse to run on a real device"
    adb("root")
    # adbd restarts after root; boot_completed alone does not imply service readiness.
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        try:
            if (adb("get-state") == "device"
                    and adb("shell", "id", "-u") == "0"
                    and adb("shell", "getprop", "sys.boot_completed") == "1"
                    and all("found" in adb("shell", "service", "check", name)
                            and "not found" not in adb("shell", "service", "check", name)
                            for name in ("package", "activity", "connectivity", "wifi"))):
                break
        except (RuntimeError, subprocess.TimeoutExpired):
            pass
        time.sleep(2)
    else:
        raise RuntimeError("Emulator root/boot/system services not ready")
    # All requests, including GPS/auth, must stay off the live services.
    adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
    adb("shell", "svc", "wifi", "disable")
    phone = adb("shell", "service", "check", "phone")
    if phone.endswith(": found"):
        adb("shell", "svc", "data", "disable")
    elif not phone.endswith(": not found"):
        raise RuntimeError(f"Unknown telephony service status: {phone}")
    else:
        print("Emulator has no phone service; verifying isolation independently", flush=True)
    # Fail closed: verify airplane mode, Wi-Fi and routes before installing any app.
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        airplane = adb("shell", "settings", "get", "global", "airplane_mode_on")
        wifi = adb("shell", "settings", "get", "global", "wifi_on")
        if wifi != "0":
            adb("shell","cmd","wifi","set-wifi-enabled","disabled")
            adb("shell","svc","wifi","disable")
        routes = adb("shell", "ip", "-4", "route", "show", "table", "all")
        routes6 = adb("shell", "ip", "-6", "route", "show", "table", "all")
        connectivity = adb("shell", "dumpsys", "connectivity")
        dummy_link = adb("shell", "ip", "-details", "link", "show", "dev", "dummy0", check=False)
        if isolated(airplane, wifi, routes, routes6, connectivity, dummy_link):
            print("Emulator network isolation verified", flush=True)
            break
        time.sleep(2)
    else:
        (EVIDENCE / "android-isolation.txt").write_text(repr((airplane, wifi, routes, routes6, connectivity, dummy_link)))
        print(json.dumps(isolation_checks(airplane, wifi, routes, routes6, connectivity, dummy_link)), flush=True)
        raise RuntimeError("Cannot verify emulator network isolation; refusing APK installation")
    adb("shell","wm","size","720x1600")
    adb("shell","wm","density","240")
    adb("install", "-g", sys.argv[1])
    launch()
    wait("Adres e-mail")
    if not find(dump(), "ZALOGUJ SIĘ"):
        adb("shell","input","swipe","300","850","300","250","500")
    wait("ZALOGUJ SIĘ")
    capture("login")
    seed(False)
    launch()
    wait("OCHRONA APLIKACJI")
    capture("pin")
    expected = seed(True)
    launch()
    wait("Aktualizacje")
    assert snapshot() == expected
    adb("install", "-r", sys.argv[2])
    assert snapshot() == expected
    for width in (320, 360):
        adb("shell", "wm", "size", f"{width}x{width*2}")
        adb("shell", "wm", "density", "160")
        launch()
        wait("Aktualizacje")
        for attempt in range(6):
            if find(dump(), "Lokalizacja na żywo"):
                break
            adb("shell","input","swipe","150","480","150","210","450")
        wait("Lokalizacja na żywo")
        tap(wait("ODŚWIEŻ"))
        wait("Brak przypisanego pojazdu")
        capture(f"live-{width}")
        tap(wait("Aktualizacje"))
        wait("SPRAWDŹ AKTUALIZACJE")
        capture(f"updates-{width}")
    assert snapshot() == expected
    print("E4 upgrade and offline UI passed")
