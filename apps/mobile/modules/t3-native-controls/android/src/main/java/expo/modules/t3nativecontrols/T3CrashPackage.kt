package expo.modules.t3nativecontrols

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.widget.ScrollView
import android.widget.TextView
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import expo.modules.core.interfaces.ReactNativeHostHandler
import java.io.File
import java.lang.ref.WeakReference
import java.util.Date

internal object NativeCrashTrail {
  private val events = ArrayDeque<String>()
  private val steps = setOf("send:start", "send:ok", "send:blur", "send:dismiss-kb", "send:scroll")
  private val mountFailure = Regex(
    """addViewAt: failed to insert view \[\d+\] into parent \[\d+\] at index -?\d+|""" +
      """Cannot remove child at index -?\d+ from parent ViewGroup \[-?\d+\], only \d+ children in parent"""
  )
  private val nativeFrame = Regex("""(#\d+\s+pc\s+[a-fA-F0-9]+)\s+(?:\S*/)?(lib[\w.-]+\.so)""")

  @Synchronized fun record(tag: String) {
    if (tag !in steps) return
    if (events.size == 8) events.removeFirst()
    events.addLast("${System.currentTimeMillis()} $tag")
  }

  @Synchronized fun report(source: String, error: Throwable): String = buildString {
    appendLine("$source · ${Date()}")
    events.forEach { appendLine(it) }
    // Exception messages can contain user input. Only retain known mounting errors and native PCs.
    generateSequence(error) { it.cause }.take(8).forEachIndexed { index, cause ->
      if (index > 0) append("Caused by: ")
      appendLine(cause.javaClass.name)
      val message = cause.message.orEmpty().take(16000)
      mountFailure.find(message)?.let { appendLine(it.value) }
      nativeFrame.findAll(message).take(64).forEach {
        appendLine(it.groupValues[1] + " " + it.groupValues[2])
      }
      cause.stackTrace.take(160).forEach { appendLine("  at $it") }
    }
  }.take(64000)
}

// Expo discovers Package classes in the Android source set. Its updates handler returns
// silently when updates are disabled, then ReactHost clears every React surface.
class T3CrashPackage : Package {
  private var resumed = WeakReference<Activity>(null)
  private var dialog = WeakReference<AlertDialog>(null)

  @Volatile private var pending: String? = null

  @Volatile private var hostFailed = false

  override fun createReactNativeHostHandlers(context: Context): List<ReactNativeHostHandler> {
    val app = context.applicationContext
    val info = app.packageManager.getApplicationInfo(app.packageName, PackageManager.GET_META_DATA)
    val disabled = info.metaData?.getBoolean("expo.modules.updates.ENABLED", true) == false
    if (!disabled || app.packageName != "com.t3tools.t3code.dev") return emptyList()
    return listOf(object : ReactNativeHostHandler {
      override fun onWillCreateReactInstance(useDeveloperSupport: Boolean) {
        if (useDeveloperSupport) return
        pending = runCatching { snapshot(app).readText() }.getOrNull()
        val previous = Thread.getDefaultUncaughtExceptionHandler() ?: return
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
          try {
            capture(app, "Uncaught JVM", error, false)
          } finally {
            previous.uncaughtException(thread, error)
          }
        }
      }

      override fun onReactInstanceException(useDeveloperSupport: Boolean, exception: Exception) {
        if (!useDeveloperSupport) capture(app, "ReactHost", exception, true)
      }
    })
  }

  private fun snapshot(context: Context) = File(
    context.noBackupFilesDir,
    "pending-native-crash.txt"
  )

  private fun capture(context: Context, source: String, error: Throwable, show: Boolean) {
    runCatching {
      val report = "Android ${Build.VERSION.SDK_INT} · " + NativeCrashTrail.report(source, error)
      if (show) hostFailed = true
      pending = report
      runCatching { snapshot(context).writeText(report) }
      if (show) Handler(Looper.getMainLooper()).post { resumed.get()?.let { present(it) } }
    }
  }

  override fun createReactActivityLifecycleListeners(
    activityContext: Context
  ): List<ReactActivityLifecycleListener> =
    listOf(object : ReactActivityLifecycleListener {
      override fun onResume(activity: Activity) {
        resumed = WeakReference(activity)
        present(activity)
      }

      override fun onPause(activity: Activity) {
        if (resumed.get() === activity) resumed.clear()
      }

      override fun onDestroy(activity: Activity) {
        dialog.get()?.takeIf { it.ownerActivity === activity }?.dismiss()
      }
    })

  private fun present(activity: Activity) {
    val report = pending ?: return
    if (activity.isFinishing || activity.isDestroyed || dialog.get()?.isShowing == true) return
    runCatching {
      val builder = AlertDialog.Builder(activity, android.R.style.Theme_Material_Dialog_Alert)
      // The dialog is always dark, so its text takes the dialog's colors, not the activity's.
      val text = TextView(builder.context).apply {
        setTextIsSelectable(true)
        setTextColor(Color.WHITE)
        setPadding(32, 16, 32, 16)
        this.text = report
      }
      val alert = builder
        .setTitle(if (hostFailed) "Android 原生异常" else "上次运行发生原生异常")
        .setView(ScrollView(builder.context).apply { addView(text) })
        .setCancelable(false)
        .setNeutralButton("复制报错", null)
        .setPositiveButton("重启 App", null)
        .apply { if (!hostFailed) setNegativeButton("关闭", null) }
        .create()
      alert.setOwnerActivity(activity)
      alert.show()
      dialog = WeakReference(alert)
      fun acknowledge() {
        if (pending == report) {
          hostFailed = false
          pending = null
          runCatching { snapshot(activity).delete() }
        }
        alert.dismiss()
      }
      alert.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
        val copied = runCatching {
          val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
          clipboard.setPrimaryClip(ClipData.newPlainText("T3 Android", report))
        }
        alert.getButton(AlertDialog.BUTTON_NEUTRAL).text = if (copied.isSuccess) "已复制" else "请长按选择"
      }
      alert.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
        runCatching {
          activity.startActivity(Intent.makeRestartActivityTask(activity.componentName))
        }
          .onSuccess { acknowledge() }
          .onFailure { alert.setTitle("请划掉 App 后重新打开") }
      }
      alert.getButton(AlertDialog.BUTTON_NEGATIVE)?.setOnClickListener {
        if (hostFailed) {
          alert.dismiss()
          present(activity)
        } else {
          acknowledge()
        }
      }
    }
  }
}
