"""Synthetic loopback HTTPS only. Never operate on a real device."""
import collections
import http.server
import json
import os
from pathlib import Path
import ssl
import subprocess
import sys
import threading
import time
from urllib.parse import urlparse

ROOT = Path(os.environ["QA_EXPO_ROOT"]).resolve()
CERT = Path(os.environ["RUNNER_TEMP"]) / "qa-expo-cert.pem"
KEY = Path(os.environ["RUNNER_TEMP"]) / "qa-expo-key.pem"
PORTS = (18443, 18444)
PKG = "pl.grafikpracy.threegf.fixture"
COUNTS = collections.Counter()
LOCK = threading.Lock()
BODY = b'{"fixture":"synthetic-only"}'
COOKIE = "qa_fixture=1"
AUTH = "Bearer fixture-only"

def command(*args):
    subprocess.run(args, check=True, timeout=120)

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / "web"), **kwargs)
    def log_message(self, *_):
        pass
    def reply(self, status, value, headers=()):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type","application/json")
        self.send_header("Content-Length", str(len(body)))
        for k,v in headers: self.send_header(k,v)
        self.end_headers()
        try: self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ssl.SSLError): pass
    def record(self, body):
        with LOCK:
            COUNTS[(self.server.server_port, self.command, urlparse(self.path).path,
                    COOKIE in self.headers.get("Cookie",""), body == BODY,
                    self.headers.get("Authorization") == AUTH,
                    "Authorization" in self.headers, "Referer" in self.headers if self.command == "POST" else False)] += 1
    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/seed","/cookie-positive","/canary") or path.startswith("/destination/"):
            self.record(b"")
            if path == "/canary":
                self.reply(200, {"port": self.server.server_port}, [("Access-Control-Allow-Origin", "https://127.0.0.1:18443")])
            elif path == "/seed":
                self.reply(200, {"ok": True}, [("Set-Cookie", COOKIE + "; Path=/; Secure; SameSite=Lax")])
            else: self.reply(200, {"cookie": COOKIE in self.headers.get("Cookie","")})
        elif self.server.server_port == PORTS[0]:
            super().do_GET()
        else: self.reply(404, {})
    def do_OPTIONS(self):
        self.record(b"")
        self.reply(204, {})
    def do_POST(self):
        size = int(self.headers.get("Content-Length","0"))
        if size > 4096:
            self.reply(413,{})
            return
        body = self.rfile.read(size)
        self.record(body)
        path = urlparse(self.path).path
        if path.startswith("/redirect/"):
            _, _, scope, code = path.split("/")
            port = PORTS[0] if scope == "same" else PORTS[1]
            self.reply(int(code), {}, [("Location",f"https://127.0.0.1:{port}/destination/{scope}/{code}")])
        else:
            if path == "/slow": time.sleep(2.5)
            self.reply(200, {"ok": True})

def verify_counters():
    expected = collections.Counter({
        (18443,"GET","/canary",False,False,False,False,False):1,
        (18444,"GET","/canary",False,False,False,False,False):1,
        (18443,"GET","/seed",False,False,False,False,False):1,
        (18443,"GET","/cookie-positive",True,False,False,False,False):1,
        **{(18443,"POST",p,False,True,True,True,False):1 for p in ("/ok","/slow","/done")},
        **{(18443,"POST",f"/redirect/{scope}/{status}",False,True,True,True,False):1
           for status in (301,302,303,307,308) for scope in ("same","cross")}
    })
    with LOCK: actual = COUNTS.copy()
    # Print only synthetic evidence (boolean body and cookie, never actual header data).
    print("SYNTHETIC COUNTERS", json.dumps([[*k,v] for k,v in sorted(actual.items())]), flush=True)
    assert actual == expected, "Unexpected wire events, cookie, retry or redirect destination"
    print("QA EXPO FETCH COUNTERS PASS (10 redirects; destination count zero)", flush=True)

def android():
    from e4 import adb, test_isolation, isolated, wait, isolation_checks, dump
    test_isolation()
    assert adb("shell","getprop","ro.kernel.qemu") == "1"
    adb("root")
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        try:
            if (adb("get-state") == "device" and adb("shell","id","-u") == "0"
                and adb("shell","getprop","sys.boot_completed") == "1"
                and all("found" in adb("shell","service","check",name)
                and "not found" not in adb("shell","service","check",name)
                for name in ("package","activity","connectivity","wifi"))): break
        except (RuntimeError, subprocess.TimeoutExpired): pass
        time.sleep(2)
    else: raise RuntimeError("Emulator root/boot/services unavailable")
    adb("shell","cmd","connectivity","airplane-mode","enable")
    adb("shell","svc","wifi","disable")
    phone = adb("shell","service","check","phone")
    if phone.endswith(": found"): adb("shell","svc","data","disable")
    elif not phone.endswith(": not found"): raise RuntimeError("Unknown phone status")
    def check_isolation():
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            airplane = adb("shell","settings","get","global","airplane_mode_on")
            wifi = adb("shell","settings","get","global","wifi_on")
            if wifi != "0":
                adb("shell","cmd","wifi","set-wifi-enabled","disabled")
                adb("shell","svc","wifi","disable")
            args = (airplane,wifi,adb("shell","ip","-4","route","show","table","all"),
                adb("shell","ip","-6","route","show","table","all"),
                adb("shell","dumpsys","connectivity"),
                adb("shell","ip","-details","link","show","dev","dummy0",check=False))
            if isolated(*args): return
            time.sleep(2)
        print(json.dumps(isolation_checks(*args)), flush=True)
        raise RuntimeError("E4 isolation failed")
    check_isolation()
    try:
        assert not adb("reverse","--list")
        for port in PORTS: adb("reverse",f"tcp:{port}",f"tcp:{port}")
        assert {tuple(line.split()[-2:]) for line in adb("reverse","--list").splitlines()} == {
            (f"tcp:{p}",f"tcp:{p}") for p in PORTS}
        check_isolation()
        adb("install", str(ROOT / "app/android/app/build/outputs/apk/debug/app-debug.apk"))
        adb("shell","monkey","-p",PKG,"1")
        wait("QA EXPO FETCH PASS",seconds=90)
        time.sleep(4)
        verify_counters()
        check_isolation()
    finally:
        adb("shell","am","force-stop",PKG,check=False)
        for port in PORTS: adb("reverse","--remove",f"tcp:{port}",check=False)

def main():
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(CERT, KEY)
    servers = []
    try:
        for port in PORTS:
            server = http.server.ThreadingHTTPServer(("127.0.0.1",port),Handler)
            server.socket = context.wrap_socket(server.socket,server_side=True)
            servers.append(server)
            threading.Thread(target=server.serve_forever,daemon=True).start()
        if sys.argv[1] == "android": android()
        elif sys.argv[1] == "web":
            command("node", str(Path(__file__).with_suffix(".cjs")))
            time.sleep(4)
            verify_counters()
        else: raise ValueError("invalid test mode")
    finally:
        for server in servers:
            server.shutdown()
            server.server_close()
if __name__ == "__main__": main()
