package com.nexora.store

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileInputStream

@InvokeArg
class PathArgs {
  lateinit var path: String
}

@InvokeArg
class PackageArgs {
  lateinit var packageName: String
}

@InvokeArg
class PackagesArgs {
  var packageNames: Array<String> = arrayOf()
}

@InvokeArg
class ShortcutArgs {
  lateinit var appId: String
  lateinit var packageName: String
  lateinit var label: String
}

/** Extra carried by the home screen shortcuts that go through the store. */
const val LAUNCH_EXTRA = "nexora.launch"

/**
 * Installs, opens and removes the apps of the catalog (APK files), and the store itself.
 * Installs go through a PackageInstaller session: on Android 12+ an update of an app the store
 * installed (or of the store itself) needs no confirmation; anything else shows the system dialog.
 */
@TauriPlugin
class AppsPlugin(private val activity: Activity) : Plugin(activity) {
  private var pendingLaunch: String? = null

  override fun load(webView: WebView) {
    pendingLaunch = activity.intent?.getStringExtra(LAUNCH_EXTRA)
  }

  override fun onNewIntent(intent: Intent) {
    intent.getStringExtra(LAUNCH_EXTRA)?.let { pendingLaunch = it }
  }

  /** Back button on the home page: leaves the store in the background, like other apps. */
  @Command
  fun moveToBack(invoke: Invoke) {
    activity.moveTaskToBack(true)
    invoke.resolve()
  }

  /** The app id of the shortcut the store was opened from, once. */
  @Command
  fun takeLaunchRequest(invoke: Invoke) {
    val ret = JSObject()
    pendingLaunch?.let { ret.put("appId", it) }
    pendingLaunch = null
    invoke.resolve(ret)
  }

  // -------------------------------------------------------------------------------------------
  // Install
  // -------------------------------------------------------------------------------------------

  @Command
  fun installApk(invoke: Invoke) {
    val args = invoke.parseArgs(PathArgs::class.java)
    if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
      // First install: the user has to allow the store once, then the install goes on by itself.
      val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
      startActivityForResult(invoke, intent, "afterInstallPermission")
      return
    }
    install(invoke, args.path)
  }

  @ActivityCallback
  fun afterInstallPermission(invoke: Invoke, result: ActivityResult) {
    val args = invoke.parseArgs(PathArgs::class.java)
    if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
      invoke.reject("Autorise Nexora Store à installer des applications, puis réessaie.", "PERMISSION")
      return
    }
    install(invoke, args.path)
  }

  private fun install(invoke: Invoke, path: String) {
    try {
      val file = File(path)
      val pm = activity.packageManager
      val archive = pm.getPackageArchiveInfo(path, 0)
      if (archive == null) {
        invoke.reject("Ce fichier n'est pas une application Android valide (.apk).", "INVALID")
        return
      }
      val installer = pm.packageInstaller
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
      params.setAppPackageName(archive.packageName)
      params.setSize(file.length())
      if (Build.VERSION.SDK_INT >= 31) {
        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
      }
      val sessionId = installer.createSession(params)
      val context = activity.applicationContext
      val action = "${activity.packageName}.INSTALL_RESULT.$sessionId"

      val receiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context, intent: Intent) {
          when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
              @Suppress("DEPRECATION")
              val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
              if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                activity.startActivity(confirm)
              }
            }
            PackageInstaller.STATUS_SUCCESS -> {
              ctx.unregisterReceiver(this)
              val ret = JSObject()
              ret.put("packageName", archive.packageName)
              ret.put("versionName", archive.versionName ?: "")
              invoke.resolve(ret)
            }
            else -> {
              ctx.unregisterReceiver(this)
              invoke.reject(failureMessage(status, intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)), "FAILED")
            }
          }
        }
      }
      ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)

      installer.openSession(sessionId).use { session ->
        FileInputStream(file).use { input ->
          session.openWrite("base.apk", 0, file.length()).use { output ->
            input.copyTo(output)
            session.fsync(output)
          }
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
        val pending = PendingIntent.getBroadcast(context, sessionId, Intent(action).setPackage(activity.packageName), flags)
        session.commit(pending.intentSender)
      }
    } catch (ex: Exception) {
      invoke.reject(ex.message ?: "Installation impossible", "FAILED")
    }
  }

  private fun failureMessage(status: Int, detail: String?): String = when (status) {
    PackageInstaller.STATUS_FAILURE_ABORTED -> "Installation annulée."
    PackageInstaller.STATUS_FAILURE_BLOCKED -> "Le téléphone a bloqué l'installation."
    PackageInstaller.STATUS_FAILURE_CONFLICT ->
      "Une autre version de cette application, signée différemment, est déjà installée. Désinstalle-la puis réessaie."
    PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "Cette application n'est pas compatible avec ce téléphone."
    PackageInstaller.STATUS_FAILURE_INVALID -> "Le fichier de l'application est invalide ou abîmé."
    PackageInstaller.STATUS_FAILURE_STORAGE -> "Pas assez d'espace libre sur le téléphone."
    else -> detail ?: "Installation impossible."
  }

  // -------------------------------------------------------------------------------------------
  // Installed apps
  // -------------------------------------------------------------------------------------------

  private fun packageInfo(name: String): PackageInfo? = try {
    activity.packageManager.getPackageInfo(name, 0)
  } catch (_: PackageManager.NameNotFoundException) {
    null
  }

  /** `{ "<package>": { versionName, versionCode } }` for the packages that are installed. */
  @Command
  fun packages(invoke: Invoke) {
    val args = invoke.parseArgs(PackagesArgs::class.java)
    val ret = JSObject()
    for (name in args.packageNames) {
      val info = packageInfo(name) ?: continue
      val entry = JSObject()
      entry.put("versionName", info.versionName ?: "")
      @Suppress("DEPRECATION")
      entry.put("versionCode", if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong())
      ret.put(name, entry)
    }
    invoke.resolve(ret)
  }

  @Command
  fun launch(invoke: Invoke) {
    val args = invoke.parseArgs(PackageArgs::class.java)
    val intent = activity.packageManager.getLaunchIntentForPackage(args.packageName)
    if (intent == null) {
      invoke.reject("Cette application ne peut pas être ouverte (elle n'est peut-être plus installée).")
      return
    }
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    activity.startActivity(intent)
    invoke.resolve()
  }

  @Command
  fun uninstall(invoke: Invoke) {
    val args = invoke.parseArgs(PackageArgs::class.java)
    @Suppress("DEPRECATION")
    val intent = Intent(Intent.ACTION_UNINSTALL_PACKAGE, Uri.parse("package:${args.packageName}"))
    startActivityForResult(invoke, intent, "afterUninstall")
  }

  @ActivityCallback
  fun afterUninstall(invoke: Invoke, result: ActivityResult) {
    val args = invoke.parseArgs(PackageArgs::class.java)
    // The removal may end a moment after the system dialog closes.
    Thread {
      var installed = packageInfo(args.packageName) != null
      var tries = 0
      while (installed && tries++ < 10) {
        Thread.sleep(200)
        installed = packageInfo(args.packageName) != null
      }
      val ret = JSObject()
      ret.put("removed", !installed)
      invoke.resolve(ret)
    }.start()
  }

  // -------------------------------------------------------------------------------------------
  // Home screen shortcut that checks for an update before opening the app
  // -------------------------------------------------------------------------------------------

  @Command
  fun pinShortcut(invoke: Invoke) {
    val args = invoke.parseArgs(ShortcutArgs::class.java)
    if (Build.VERSION.SDK_INT < 26) {
      invoke.reject("Il faut Android 8 ou plus récent pour ajouter ce raccourci.")
      return
    }
    val manager = activity.getSystemService(ShortcutManager::class.java)
    if (manager == null || !manager.isRequestPinShortcutSupported) {
      invoke.reject("Ton écran d'accueil ne permet pas d'ajouter de raccourci.")
      return
    }
    try {
      val drawable = activity.packageManager.getApplicationIcon(args.packageName)
      val size = 192
      val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
      drawable.setBounds(0, 0, size, size)
      drawable.draw(Canvas(bitmap))

      val intent = Intent(Intent.ACTION_VIEW)
        .setClassName(activity.packageName, activity.javaClass.name)
        .putExtra(LAUNCH_EXTRA, args.appId)
      val shortcut = ShortcutInfo.Builder(activity, "launch-${args.appId}")
        .setShortLabel(args.label)
        .setIcon(Icon.createWithBitmap(bitmap))
        .setIntent(intent)
        .build()
      if (manager.pinnedShortcuts.any { it.id == shortcut.id }) {
        manager.updateShortcuts(listOf(shortcut))
      } else {
        manager.requestPinShortcut(shortcut, null)
      }
      invoke.resolve()
    } catch (_: PackageManager.NameNotFoundException) {
      invoke.reject("Installe l'application avant d'ajouter son raccourci.")
    } catch (ex: Exception) {
      invoke.reject(ex.message ?: "Raccourci impossible")
    }
  }
}
