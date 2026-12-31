"""Mandatory release readiness gate. No production endpoint override or cached fallback."""
import datetime
import email.utils
import json
import math
import os
import subprocess
import time

BASE = "https://grafik-pracy-api-fra.onrender.com"
URL = BASE + "/api/health"
MAX_ATTEMPTS = 6
CONNECT_SECONDS = 8
TRANSFER_SECONDS = 20
BUDGET_SECONDS = 155
DELAY_SECONDS = 5
MAX_BYTES = 16384
TRANSIENT_HTTP = {408, 429, 500, 502, 503, 504}
TRANSIENT_CURL = {5, 6, 7, 28, 52, 55, 56}


def curl_command(remaining):
    transfer = min(TRANSFER_SECONDS, remaining)
    return [
        "curl", "-q", "--silent", "--proto", "=https",
        "--connect-timeout", f"{min(CONNECT_SECONDS, transfer):.3f}",
        "--max-time", f"{transfer:.3f}", "--max-filesize", str(MAX_BYTES),
        "--header", "Cache-Control: no-cache, no-store",
        "--header", "Pragma: no-cache",
        "--write-out", "%{stderr}%{http_code}\\n%header{retry-after}\\n%header{age}\\n",
        URL,
    ]


def request(remaining):
    try:
        # Curl owns connect/transfer timeouts; the parent bounds process lifetime too.
        result = subprocess.run(
            curl_command(remaining), capture_output=True, check=False,
            timeout=min(remaining, TRANSFER_SECONDS + 1),
        )
    except subprocess.TimeoutExpired as exc:
        # A partial response must not be interpreted as readiness.
        return ("partial" if exc.stdout else "timeout", 0, b"", "", "")
    except OSError:
        return ("client-error", 0, b"", "", "")
    if result.returncode:
        if result.returncode in TRANSIENT_CURL and not result.stdout:
            return ("timeout" if result.returncode == 28 else "network-error", 0, b"", "", "")
        return ("transfer-error", 0, b"", "", "")
    try:
        status, retry_after, age = result.stderr.decode("ascii").splitlines()
        if len(status) != 3 or not status.isascii() or not status.isdecimal():
            raise ValueError("invalid status")
        return ("http", int(status), result.stdout, retry_after, age)
    except (UnicodeError, ValueError):
        return ("metadata-error", 0, b"", "", "")


def object_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate key")
        result[key] = value
    return result


def invalid_constant(_):
    raise ValueError("nonfinite JSON value")


def valid_body(body, age):
    if len(body) > MAX_BYTES or age not in ("", "0"):
        return False
    try:
        value = json.loads(body.decode("utf-8"), object_pairs_hook=object_pairs,
                           parse_constant=invalid_constant)
    except (UnicodeError, ValueError, RecursionError):
        return False
    return (isinstance(value, dict) and value.get("ok") is True
            and value.get("backend") == "central-api")


def retry_delay(header, now):
    if not header:
        return DELAY_SECONDS
    if header.isascii() and header.isdecimal():
        if len(header) > 10:
            return math.inf
        return max(DELAY_SECONDS, int(header))
    try:
        date = email.utils.parsedate_to_datetime(header)
        if date is None or date.tzinfo is None:
            return math.inf
        return max(DELAY_SECONDS, math.ceil(date.timestamp() - now()))
    except (ValueError, TypeError, OverflowError):
        return math.inf


def verify(request_fn=request, monotonic=time.monotonic, sleep=time.sleep,
           wall_time=time.time, log=print):
    started = monotonic()
    for attempt in range(1, MAX_ATTEMPTS + 1):
        remaining = BUDGET_SECONDS - (monotonic() - started)
        if remaining < 1:
            break
        before = monotonic()
        kind, status, body, retry_after, age = request_fn(remaining)
        elapsed = monotonic() - before
        # Never log response bodies, headers, URLs or subprocess stderr.
        timestamp = datetime.datetime.now(datetime.timezone.utc).isoformat()
        log(f"{timestamp} health attempt={attempt}/{MAX_ATTEMPTS} "
            f"result={kind} http={status or '-'} elapsed={elapsed:.2f}s")
        if monotonic() - started >= BUDGET_SECONDS:
            break
        if kind == "http" and status == 200:
            if valid_body(body, age):
                log("Central API health verified (HTTP 200, ok:true, central-api).")
                return True
            log("::error::Central API HTTP 200 readiness payload invalid or stale. Publication blocked.")
            return False
        retry = kind in {"timeout", "network-error"} or (
            kind == "http" and status in TRANSIENT_HTTP)
        if not retry:
            log("::error::Central API readiness not confirmed; non-retryable response. Publication blocked.")
            return False
        if attempt == MAX_ATTEMPTS:
            break
        delay = retry_delay(retry_after, wall_time)
        if delay + 1 > BUDGET_SECONDS - (monotonic() - started):
            break
        sleep(delay)
    log("::error::Central API readiness not confirmed within retry/time budget. Publication blocked.")
    return False


if __name__ == "__main__":
    if os.environ.get("EXPO_PUBLIC_API_URL") != BASE:
        print("::error::Unexpected central API configuration. Publication blocked.")
        raise SystemExit(1)
    raise SystemExit(0 if verify() else 1)
