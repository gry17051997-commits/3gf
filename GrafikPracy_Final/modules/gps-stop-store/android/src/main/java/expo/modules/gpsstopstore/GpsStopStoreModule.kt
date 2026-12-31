package expo.modules.gpsstopstore

import android.util.AtomicFile
import android.os.SystemClock
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit

class GpsStopStoreModule : Module() {
  companion object {
    // Shared by foreground and headless Expo module instances in this process.
    private val lock = Any()
    private val client = OkHttpClient.Builder().retryOnConnectionFailure(false)
      .followRedirects(false).callTimeout(12, TimeUnit.SECONDS).build()
    private var epoch = UUID.randomUUID().toString()
    private var stopping = false
    private var orphanCleanup: String? = null
    private var veto = true
    // Deliberately never initialized from disk. A native process restart
    // always requires a new explicit foreground START, even with matching files.
    private var admittedGeneration: String? = null
    private var admittedAtMs: Long? = null
    private var admittedElapsedMs: Long? = null
    private var flight: Call? = null
  }

  private fun file() = AtomicFile(File(requireNotNull(appContext.reactContext).noBackupFilesDir, "gps-consent-v1"))
  private fun read() = runCatching { file().readFully().decodeToString() }.getOrNull()
  // Called only while holding lock; disk alone cannot authorize recovery.
  private fun active(): String? {
    val id = admittedGeneration ?: return null
    if (veto || stopping || orphanCleanup != null) return null
    if (read() == id && clockValid()) return id
    // Uncertain or mismatched durable proof is latched off, not resurrected by a later read.
    disarm()
    return null
  }
  private fun clockValid(): Boolean {
    val floor = admittedAtMs ?: return false
    val elapsed = admittedElapsedMs ?: return false
    val now = System.currentTimeMillis()
    val nowElapsed = SystemClock.elapsedRealtime()
    // Expo provides observation wall time, not registration identity. A
    // significant wall-clock discontinuity makes the current floor uncertain.
    return floor > 0L && now >= floor && nowElapsed >= elapsed &&
      kotlin.math.abs((now - floor) - (nowElapsed - elapsed)) <= 2000L
  }
  private fun disarm() {
    admittedGeneration = null
    admittedAtMs = null
    admittedElapsedMs = null
    veto = true
    epoch = UUID.randomUUID().toString()
  }

  private fun persist(value: String): Boolean = runCatching {
    val store = file()
    val out = store.startWrite()
    try {
      out.write(value.toByteArray())
      out.fd.sync()
      store.finishWrite(out)
    } catch (e: Exception) {
      store.failWrite(out)
      throw e
    }
    read() == value
  }.getOrDefault(false)

  override fun definition() = ModuleDefinition {
    Name("GpsStopStore")
    Function("active") { synchronized(lock) { active() } }
    Function("observationFloor") { id: String ->
      synchronized(lock) { if (active() == id) admittedAtMs else null }
    }
    Function("fence") { synchronized(lock) { if (stopping || orphanCleanup != null) null else epoch } }
    Function("generation") { UUID.randomUUID().toString() }
    Function("invalidate") {
      synchronized(lock) {
        disarm()
        stopping = true
        epoch
      }
    }
    Function("disarmIfCurrent") { id: String ->
      synchronized(lock) {
        if (admittedGeneration == id) disarm()
      }
    }
    Function("beginOrphanCleanup") {
      synchronized(lock) {
        // No unconsented native task should remain registered after cold restart.
        // Fence a concurrent explicit START while cancellation is in progress.
        if (stopping || orphanCleanup != null || active() != null) null else {
          disarm()
          // Keep this separate from STOP epoch: a superseding STOP cannot
          // release START admission while old asynchronous cleanup remains.
          orphanCleanup = epoch
          epoch
        }
      }
    }
    Function("finishOrphanCleanup") { ticket: String ->
      synchronized(lock) { if (orphanCleanup == ticket) orphanCleanup = null }
    }
    AsyncFunction("stop") { ticket: String ->
      synchronized(lock) { stopping && epoch == ticket && persist("STOP") }
    }
    Function("finishStop") { ticket: String ->
      synchronized(lock) { if (epoch == ticket) stopping = false }
    }
    AsyncFunction("activate") { ticket: String, id: String ->
      synchronized(lock) {
        if (stopping || orphanCleanup != null || epoch != ticket) false else {
          disarm()
          if (runCatching { UUID.fromString(id).toString() }.getOrNull() != id || !persist(id)) false else {
            val now = System.currentTimeMillis()
            if (now <= 0L) false else {
              admittedAtMs = now
              admittedElapsedMs = SystemClock.elapsedRealtime()
              admittedGeneration = id
              veto = false
              epoch = id
              true
            }
          }
        }
      }
    }
    AsyncFunction("post") { id: String, url: String, token: String, body: String, deadline: Double, promise: Promise ->
      val request = Request.Builder().url(url).header("X-Device-Token", token)
        .post(body.toRequestBody("application/json".toMediaType())).build()
      val call = client.newCall(request)
      fun clear() { synchronized(lock) { if (flight === call) flight = null } }
      val callback = object : Callback {
        override fun onFailure(call: Call, e: IOException) {
          clear()
          promise.reject("GPS_NETWORK", "GPS_NETWORK", null)
        }
        override fun onResponse(call: Call, response: Response) {
          try {
            val text = response.use { it.body?.string().orEmpty() }
            clear()
            promise.resolve(mapOf("status" to response.code, "text" to text))
          } catch (e: IOException) { onFailure(call, e) }
        }
      }
      synchronized(lock) {
        val remaining = deadline.toLong() - System.currentTimeMillis()
        check(flight == null && remaining > 0 && active() == id) { "GPS_NOT_ADMITTED" }
        call.timeout().timeout(remaining.coerceAtMost(12000L), TimeUnit.MILLISECONDS)
        flight = call
        try { call.enqueue(callback) } catch (e: Exception) { clear(); throw e }
      }
    }
  }
}
