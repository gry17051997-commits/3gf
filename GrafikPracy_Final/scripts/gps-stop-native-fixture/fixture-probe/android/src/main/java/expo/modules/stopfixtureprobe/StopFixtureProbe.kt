package expo.modules.stopfixtureprobe

import android.os.Process
import android.util.AtomicFile
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

// Test-only probe. Every operation requires the disposable package's own sandbox.
// Never included in production. No location, API, socket or credential operations.
class StopFixtureProbe : Module() {
  private val actualName = "expo.modules.gpsstopstore.GpsStopStoreModule"
  private var oldWall: Long? = null
  private var oldElapsed: Long? = null
  private fun ctx() = requireNotNull(appContext.reactContext).also {
    check(it.packageName == "com.example.threegfstopfixture") { "FIXTURE_PACKAGE_ONLY" }
  }
  private fun privateFile(name: String): File {
    check(name == "gps-consent-v1" || name == "fixture-config")
    return File(ctx().noBackupFilesDir, name)
  }
  private fun write(file: File, value: String): Boolean {
    val atomic = AtomicFile(file)
    return runCatching {
      val out = atomic.startWrite()
      try {
        out.write(value.toByteArray())
        out.fd.sync()
        atomic.finishWrite(out)
      } catch (e: Exception) {
        atomic.failWrite(out)
        throw e
      }
      atomic.readFully().decodeToString() == value
    }.getOrDefault(false)
  }
  private fun raw(file: File) = runCatching { file.readText() }.getOrNull()
  private fun obstacle(name: String): File {
    val base = privateFile(name)
    return File(base.parentFile, base.name + ".new")
  }
  private fun addObstacle(name: String) {
    val node = obstacle(name)
    check(!node.exists() && node.mkdir()) { "FIXTURE_OBSTACLE_CREATE_FAILED" }
    File(node, "fixture-sentinel").writeText("synthetic")
    check(node.isDirectory && File(node, "fixture-sentinel").isFile)
  }
  private fun clearObstacle(name: String) {
    val node = obstacle(name)
    val marker = File(node, "fixture-sentinel")
    check(node.isDirectory && marker.isFile && marker.readText() == "synthetic" &&
      node.list()?.contentEquals(arrayOf("fixture-sentinel")) == true) { "FIXTURE_OBSTACLE_NOT_OWNED" }
    check(marker.delete() && node.delete()) { "FIXTURE_OBSTACLE_REMOVE_FAILED" }
  }
  // Strictly fixed test-only clock snapshot fields; no arbitrary reflection API.
  // This simulates discontinuity of state in a disposable process and never changes OS clock.
  private fun clockField(name: String) = Class.forName(actualName).getDeclaredField(name).also {
    check(name == "admittedAtMs" || name == "admittedElapsedMs" || name == "lock")
    it.isAccessible = true
  }
  private fun lock() = requireNotNull(clockField("lock").get(null))
  private fun reportFile(stage: String): File {
    check(stage in setOf("phase1", "phase2", "failure"))
    return File(ctx().filesDir, "stop-fixture-" + stage + ".json")
  }
  override fun definition() = ModuleDefinition {
    Name("StopFixtureProbe")
    Function("pid") { ctx(); Process.myPid() }
    Function("phase") { if (reportFile("phase1").isFile) 2 else 1 }
    Function("record") { stage: String, data: String ->
      check(data.length < 20000)
      check(write(reportFile(stage), data))
      true
    }
    Function("seed") { id: String ->
      check(id.matches(Regex("[0-9a-f-]{36}")))
      check(write(privateFile("gps-consent-v1"), id))
      true
    }
    Function("nativeBytes") { raw(privateFile("gps-consent-v1")) }
    Function("configBytes") { raw(privateFile("fixture-config")) }
    Function("seedConfig") { value: String ->
      check(value.length < 256)
      check(write(privateFile("fixture-config"), value))
      true
    }
    Function("replaceNative") { id: String ->
      check(id.matches(Regex("[0-9a-f-]{36}")))
      check(write(privateFile("gps-consent-v1"), id))
      true
    }
    Function("faultBoth") {
      addObstacle("gps-consent-v1")
      addObstacle("fixture-config")
      true
    }
    Function("tryDisableFixtureConfig") {
      write(privateFile("fixture-config"), "{\"enabled\":false}")
    }
    Function("faultPresent") {
      obstacle("gps-consent-v1").isDirectory && obstacle("fixture-config").isDirectory
    }
    Function("clearFault") {
      clearObstacle("gps-consent-v1")
      clearObstacle("fixture-config")
      true
    }
    Function("simulateClock") { mode: String ->
      ctx()
      synchronized(lock()) {
        val wall = clockField("admittedAtMs")
        val elapsed = clockField("admittedElapsedMs")
        oldWall = wall.get(null) as? Long
        oldElapsed = elapsed.get(null) as? Long
        check(oldWall != null && oldElapsed != null)
        when (mode) {
          "drift" -> elapsed.set(null, requireNotNull(oldElapsed) - 10000L)
          "rollback" -> wall.set(null, System.currentTimeMillis() + 10000L)
          else -> error("UNKNOWN_FIXTURE_MODE")
        }
      }
      true
    }
    Function("restoreClockState") {
      ctx()
      synchronized(lock()) {
        // Restore only the two clock fields, never consent ID, veto or epoch.
        clockField("admittedAtMs").set(null, oldWall)
        clockField("admittedElapsedMs").set(null, oldElapsed)
        oldWall = null
        oldElapsed = null
      }
      true
    }
  }
}
