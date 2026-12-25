package expo.modules.gpsstopstore

import android.util.AtomicFile
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.util.UUID

class GpsStopStoreModule : Module() {
  companion object {
    private val lock = Any()
  }

  private fun store(): AtomicFile {
    val context = appContext.reactContext ?: error("GPS_CONSENT_CONTEXT_UNAVAILABLE")
    // Separate from the JS SQLite store; never restore active consent from a device backup.
    return AtomicFile(File(context.noBackupFilesDir, "3gf-tracking-consent-v1.json"))
  }

  override fun definition() = ModuleDefinition {
    Name("GpsStopStore")

    Function("newGeneration") { UUID.randomUUID().toString() }

    AsyncFunction("read") {
      synchronized(lock) {
        try {
          String(store().readFully(), Charsets.UTF_8)
        } catch (_: FileNotFoundException) {
          null
        }
      }
    }

    AsyncFunction("revoke") {
      synchronized(lock) {
        val file = store()
        val base = file.baseFile
        file.delete()
        check(!base.exists() && !File(base.path + ".bak").exists() &&
          !File(base.path + ".new").exists()) { "GPS_CONSENT_REVOKE_NOT_CONFIRMED" }
      }
    }

    AsyncFunction("write") { generation: String, enabled: Boolean ->
      require(generation.isNotBlank() && generation.length <= 128)
      val bytes = JSONObject().put("version", 1).put("generation", generation)
        .put("enabled", enabled).toString().toByteArray(Charsets.UTF_8)
      synchronized(lock) {
        val file = store()
        val output = file.startWrite()
        try {
          output.write(bytes)
          output.fd.sync()
        } catch (error: Throwable) {
          file.failWrite(output)
          throw error
        }
        file.finishWrite(output)
        check(file.readFully().contentEquals(bytes)) { "GPS_CONSENT_WRITE_NOT_CONFIRMED" }
      }
    }
  }
}
