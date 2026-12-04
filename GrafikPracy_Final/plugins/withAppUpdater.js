const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withMainApplication,
  withDangerousMod
} = require('@expo/config-plugins');

function withUpdaterPermission(config) {
  return withAndroidManifest(config, mod => {
    const permissions = mod.modResults.manifest['uses-permission'] || [];
    const permission = 'android.permission.REQUEST_INSTALL_PACKAGES';
    if (!permissions.some(item => item.$ && item.$['android:name'] === permission)) {
      permissions.push({ $: { 'android:name': permission } });
    }
    mod.modResults.manifest['uses-permission'] = permissions;
    return mod;
  });
}

function withUpdaterPackage(config) {
  return withMainApplication(config, mod => {
    let source = mod.modResults.contents;
    const importLine = 'import pl.grafikpracy.updater.AppUpdaterPackage';
    if (!source.includes(importLine)) {
      const lineEnd = source.indexOf('\n');
      if (lineEnd < 0) throw new Error('AppUpdater: brak deklaracji package w MainApplication.kt');
      source = source.slice(0, lineEnd + 1) + '\n' + importLine + '\n' + source.slice(lineEnd + 1);
    }
    const marker = 'PackageList(this).packages.apply {';
    if (!source.includes('add(AppUpdaterPackage())')) {
      if (!source.includes(marker)) {
        throw new Error('AppUpdater: nie znaleziono PackageList w MainApplication.kt');
      }
      source = source.replace(marker, marker + '\\n        add(AppUpdaterPackage())');
    }
    mod.modResults.contents = source;
    return mod;
  });
}

function withUpdaterNativeFiles(config) {
  return withDangerousMod(config, ['android', async mod => {
    const root = mod.modRequest.platformProjectRoot;
    const dir = path.join(root, 'app/src/main/java/pl/grafikpracy/updater');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'AppUpdaterPackage.kt'), `package pl.grafikpracy.updater

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class AppUpdaterPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(AppUpdaterModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`);
    fs.writeFileSync(path.join(dir, 'AppUpdaterModule.kt'), `package pl.grafikpracy.updater

import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class AppUpdaterModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val prefs = context.getSharedPreferences("threegf-updater", Context.MODE_PRIVATE)
  private val downloads = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
  private var activeDownloadId: Long = -1L
  private var downloadPromise: Promise? = null
  private var receiverRegistered = false

  private val downloadReceiver = object : BroadcastReceiver() {
    override fun onReceive(receiverContext: Context?, intent: Intent?) {
      if (intent?.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
      val completedId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
      if (completedId != activeDownloadId) return
      val query = DownloadManager.Query().setFilterById(completedId)
      downloads.query(query)?.use { cursor ->
        if (!cursor.moveToFirst()) {
          downloadPromise?.reject("DOWNLOAD_FAILED", "Nie udało się odczytać pobranego pliku APK.")
          downloadPromise = null
          return
        }
        val status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
        if (status == DownloadManager.STATUS_SUCCESSFUL) {
          prefs.edit().putLong("download_id", completedId).apply()
          downloadPromise?.resolve("downloaded")
        } else {
          val reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))
          downloadPromise?.reject("DOWNLOAD_FAILED", "Pobieranie APK nie powiodło się. Kod: " + reason)
        }
        downloadPromise = null
      }
    }
  }

  override fun getName(): String = "AppUpdater"

  override fun initialize() {
    super.initialize()
    val filter = IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE)
    if (Build.VERSION.SDK_INT >= 33) {
      context.registerReceiver(downloadReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("DEPRECATION")
      context.registerReceiver(downloadReceiver, filter)
    }
    receiverRegistered = true
  }

  override fun invalidate() {
    if (receiverRegistered) {
      try { context.unregisterReceiver(downloadReceiver) } catch (_: Exception) {}
      receiverRegistered = false
    }
    super.invalidate()
  }

  @ReactMethod
  fun downloadAndInstall(url: String, promise: Promise) {
    try {
      val uri = Uri.parse(url)
      if (uri.scheme != "https" || uri.host != "github.com") {
        promise.reject("INVALID_UPDATE_URL", "Aktualizacja musi pochodzić z oficjalnego repozytorium 3gf.")
        return
      }
      if (downloadPromise != null) {
        promise.reject("DOWNLOAD_BUSY", "Pobieranie aktualizacji już trwa.")
        return
      }
      val request = DownloadManager.Request(uri)
        .setTitle("Aktualizacja 3gf")
        .setDescription("Pobieranie nowej wersji aplikacji")
        .setMimeType("application/vnd.android.package-archive")
        .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        .setAllowedOverMetered(true)
        .setAllowedOverRoaming(false)
        .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, "3gf-update.apk")
      activeDownloadId = downloads.enqueue(request)
      downloadPromise = promise
    } catch (error: Exception) {
      promise.reject("DOWNLOAD_FAILED", error.message ?: "Nie udało się rozpocząć pobierania APK.", error)
    }
  }

  @ReactMethod
  fun installDownloaded(promise: Promise) {
    try {
      val downloadId = prefs.getLong("download_id", -1L)
      if (downloadId < 0L) {
        promise.reject("NO_UPDATE_FILE", "Najpierw pobierz aktualizację.")
        return
      }
      val uri = downloads.getUriForDownloadedFile(downloadId)
      if (uri == null) {
        promise.reject("UPDATE_FILE_MISSING", "Pobrany plik APK nie jest już dostępny. Pobierz go ponownie.")
        return
      }
      if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
        val settingsIntent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:" + context.packageName)
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(settingsIntent)
        promise.resolve("permission_required")
        return
      }
      val installIntent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(installIntent)
      promise.resolve("installer_opened")
    } catch (error: Exception) {
      promise.reject("INSTALL_FAILED", error.message ?: "Nie udało się otworzyć instalatora Androida.", error)
    }
  }
}
`);
    return mod;
  }]);
}

module.exports = function withAppUpdater(config) {
  return withUpdaterNativeFiles(withUpdaterPackage(withUpdaterPermission(config)));
};
