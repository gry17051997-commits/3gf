"""Offline-only readiness-gate tests; every transport response is synthetic."""
import subprocess
import unittest
from unittest.mock import patch
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "verify_central_health", Path(__file__).with_name("verify-central-health.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

OK = b'{"ok":true,"backend":"central-api"}'


def http(status=200, body=OK, retry="", age=""):
    return ("http", status, body, retry, age)


class SyntheticClock:
    def __init__(self):
        self.elapsed = 0
        self.sleeps = []
        self.calls = []
        self.logs = []

    def now(self):
        return self.elapsed

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.elapsed += seconds

    def run(self, responses, duration=0):
        responses = iter(responses)

        def request(remaining):
            self.calls.append(remaining)
            self.elapsed += duration
            return next(responses)

        return gate.verify(request, self.now, self.sleep, lambda: 1000, self.logs.append)


class HealthGateTests(unittest.TestCase):
    def test_strict_success(self):
        clock = SyntheticClock()
        self.assertTrue(clock.run([http()]))
        self.assertEqual(len(clock.calls), 1)
        self.assertEqual(clock.sleeps, [])

    def test_invalid_200_fails_without_retry(self):
        cases = [
            b'{"ok":false,"backend":"central-api"}',
            b'{"ok":1,"backend":"central-api"}',
            b'{"ok":"true","backend":"central-api"}',
            b'{"ok":true,"backend":"other"}',
            b'{"ok":true}',
            b'{"ok":true,"backend":"central-api"',
            OK + b"{}",
            b"[true]",
            b'{"ok":false,"ok":true,"backend":"central-api"}',
            b'{"ok":true,"backend":"central-api","extra":NaN}',
            b'\xff',
            OK + b" " * gate.MAX_BYTES,
        ]
        for body in cases:
            with self.subTest(body=body[:40]):
                clock = SyntheticClock()
                self.assertFalse(clock.run([http(body=body)]))
                self.assertEqual(len(clock.calls), 1)
                self.assertFalse(clock.sleeps)

    def test_stale_age_fails(self):
        for age in ("1", "12", "invalid"):
            with self.subTest(age=age):
                self.assertFalse(SyntheticClock().run([http(age=age)]))
        self.assertTrue(SyntheticClock().run([http(age="0")]))

    def test_503_then_recovery(self):
        clock = SyntheticClock()
        self.assertTrue(clock.run([http(503, b"secret synthetic error"), http()]))
        self.assertEqual(clock.sleeps, [5])
        self.assertNotIn("secret", "\n".join(clock.logs))

    def test_transient_timeout_then_recovery(self):
        clock = SyntheticClock()
        self.assertTrue(clock.run([("timeout", 0, b"", "", ""), http()]))
        self.assertEqual(clock.sleeps, [5])

    def test_auth_redirect_wrong_status_never_retried(self):
        for status in (201, 202, 204, 301, 302, 304, 400, 401, 403, 404):
            with self.subTest(status=status):
                clock = SyntheticClock()
                self.assertFalse(clock.run([http(status)]))
                self.assertEqual(len(clock.calls), 1)

    def test_non_retryable_transport_errors(self):
        for kind in ("partial", "transfer-error", "metadata-error", "client-error", "process-timeout"):
            with self.subTest(kind=kind):
                self.assertFalse(SyntheticClock().run([(kind, 0, b"", "", "")]))

    def test_six_attempts_max_and_155_second_clock(self):
        clock = SyntheticClock()
        self.assertFalse(clock.run([http(503)] * 6, duration=20))
        self.assertEqual(len(clock.calls), 6)
        self.assertEqual(clock.elapsed, 145)
        self.assertEqual(clock.sleeps, [5] * 5)

    def test_short_remaining_budget_is_propagated(self):
        clock = SyntheticClock()
        self.assertFalse(clock.run([http(429, retry="140"), http()], duration=10))
        self.assertEqual(clock.calls, [155, 5])
        # Synthetic transport intentionally exceeded its remaining budget.
        # A late HTTP 200 must be rejected, never accepted.
        self.assertEqual(clock.elapsed, 160)

    def test_retry_after_seconds_and_http_date(self):
        for header in ("12", "Thu, 01 Jan 1970 00:16:52 GMT"):
            with self.subTest(header=header):
                clock = SyntheticClock()
                self.assertTrue(clock.run([http(429, retry=header), http()]))
                self.assertEqual(clock.sleeps, [12])

    def test_retry_after_beyond_budget_or_invalid(self):
        for header in ("160", "999999999999999999", "invalid"):
            with self.subTest(header=header):
                clock = SyntheticClock()
                self.assertFalse(clock.run([http(429, retry=header)]))
                self.assertEqual(len(clock.calls), 1)
                self.assertFalse(clock.sleeps)

    def test_curl_command_fixed_endpoint_protocol_and_limits(self):
        args = gate.curl_command(155)
        self.assertEqual(args[:2], ["curl", "-q"])
        self.assertEqual(args[-1], gate.URL)
        self.assertEqual(args[args.index("--proto") + 1], "=https")
        self.assertEqual(float(args[args.index("--connect-timeout") + 1]), 8)
        self.assertEqual(float(args[args.index("--max-time") + 1]), 20)
        self.assertNotIn("--location", args)
        self.assertNotIn("--retry", args)
        self.assertNotIn("--insecure", args)
        self.assertIn("Cache-Control: no-cache, no-store", args)
        short = gate.curl_command(2.5)
        self.assertEqual(float(short[short.index("--connect-timeout") + 1]), 2.5)
        self.assertEqual(float(short[short.index("--max-time") + 1]), 2.5)

    @patch.object(gate.subprocess, "run")
    def test_real_request_parser_complete_headers_and_body(self, run):
        run.return_value = subprocess.CompletedProcess([], 0, OK, b"200\n\n0\n")
        self.assertEqual(gate.request(100), http(age="0"))
        self.assertEqual(run.call_args.kwargs["timeout"], 21)
        run.return_value = subprocess.CompletedProcess([], 0, b"unavailable", b"503\n12\n\n")
        self.assertEqual(gate.request(3), http(503, b"unavailable", "12"))
        self.assertEqual(run.call_args.kwargs["timeout"], 3)
        args = run.call_args.args[0]
        self.assertEqual(float(args[args.index("--max-time") + 1]), 2.9)

    @patch.object(gate.subprocess, "run")
    def test_request_parser_rejects_partial_and_tls_and_bad_metadata(self, run):
        for code, body in [(18, OK), (28, OK), (60, b""), (63, OK)]:
            run.return_value = subprocess.CompletedProcess([], code, body, b"200\n\n\n")
            self.assertEqual(gate.request(100)[0], "transfer-error")
        for code in (5, 6, 7, 28, 52, 55, 56):
            run.return_value = subprocess.CompletedProcess([], code, b"", b"000\n\n\n")
            self.assertIn(gate.request(100)[0], ("timeout", "network-error"))
        run.return_value = subprocess.CompletedProcess([], 0, OK, b"200\n")
        self.assertEqual(gate.request(100)[0], "metadata-error")

    @patch.object(gate.subprocess, "run")
    def test_known_http_status_with_failed_transfer_never_retries(self, run):
        for status in (200, 301, 401, 403, 429, 503):
            with self.subTest(status=status):
                run.reset_mock()
                # curl timed out after response headers. A status is known,
                # but the complete response is not available.
                run.return_value = subprocess.CompletedProcess(
                    [], 28, b"", f"{status}\n12\n\n".encode())
                result = gate.request(100)
                self.assertEqual(result, ("transfer-error", status, b"", "", ""))
                clock = SyntheticClock()
                self.assertFalse(clock.run([result]))
                self.assertEqual(len(clock.calls), 1)
                self.assertFalse(clock.sleeps)

    @patch.object(gate.subprocess, "run")
    def test_killed_curl_known_or_partial_metadata_never_retries(self, run):
        for raw in (b"401\n\n\n", b"429\n120\n\n", b"403\n"):
            with self.subTest(raw=raw):
                run.side_effect = subprocess.TimeoutExpired("curl", 3, stderr=raw)
                result = gate.request(3)
                self.assertIn(result[0], ("transfer-error", "metadata-error"))
                self.assertFalse(SyntheticClock().run([result]))

    @patch.object(gate.subprocess, "run")
    def test_subprocess_timeout_partial_body_never_success(self, run):
        run.side_effect = subprocess.TimeoutExpired("curl", 3, output=OK)
        self.assertEqual(gate.request(3)[0], "partial")
        run.side_effect = subprocess.TimeoutExpired("curl", 3)
        self.assertEqual(gate.request(3)[0], "process-timeout")


if __name__ == "__main__":
    unittest.main(verbosity=2)
