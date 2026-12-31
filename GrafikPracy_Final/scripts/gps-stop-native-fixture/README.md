# Test-only native STOP fixture — do not merge

Stacked over exact #169 source candidate 6df749995252c51266e26d9d8f6910be2a63cba4.
Only a disposable debug package `com.example.threegfstopfixture` is built and installed on a GitHub-hosted emulator.
The actual production GpsStopStore module and its registration are copied byte-for-byte, with pinned Git blob hashes checked before and after the copy. No production config, API, GPS, device token, app login, real records or signing keys.
No application source or release workflow changes.

The synthetic bridge only operates inside this disposable package sandbox (strict package check). The fixture uses actual Kotlin methods exposed by GpsStopStore and a private report per process. It simulates a deliberate foreground START with explicit activation, normal STOP, stale durable ACTIVE, durable mismatch/re-read latch, stable same-process authority/floor, and orphan cleanup/STOP fence overlap. It exercises actual native AtomicFile write failure by placing a nonempty directory at the exact fixture-private AtomicFile temporary name, preserving old ACTIVE. A second fixture-private AtomicFile (synthetic config, not production AsyncStorage) has the same fault and preserves old enabled state. The independent JS service tests separately prove both failures at the production service seam.

The runner requires successful actual phase1 report, matching private old durable files, force-stops only the fixture package, verifies process absence and unchanged durable files, launches a different process/PID, and requires cold rejection of old ACTIVE/old config, failed activation while faults persist, successful explicit activation only after removing the exact fixture-owned sentinel obstacles, and final durable STOP.

The clock test changes only two private clock snapshot fields in the synthetic companion through a fixed allowlisted fixture probe to represent drift/rollback. It invokes actual native check/disarm, restores only clock fields and proves no revival. It is not an OS clock mutation and does not prove a real handset clock discontinuity. Native network POST is not invoked. No real GPS task, positions, or physical phone test; same-process task repair remains covered by actual JS fixture tests. No merge, publication, release marker or deployment. Read-only evidence artifacts expire in seven days.

If a fixture file operation, process proof, Kotlin linker/reflection operation, or check fails, the workflow fails; no weakened gate or fabricated runtime PASS.
