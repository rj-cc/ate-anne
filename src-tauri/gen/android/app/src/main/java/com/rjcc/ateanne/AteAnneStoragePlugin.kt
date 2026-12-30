package com.rjcc.ateanne

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.view.WindowManager
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import java.util.concurrent.atomic.AtomicBoolean
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest

@InvokeArg
class SaveFileToSafArgs {
  var sourcePath: String = ""
  var suggestedName: String = "ate-anne-backup.sqlite"
  var mimeType: String = "application/octet-stream"
  var expectedSha256: String = ""
}

@InvokeArg
class PickFileFromSafArgs {
  var mimeType: String = "*/*"
}

@InvokeArg
class ShareTextArgs {
  var title: String = "Receipt"
  var text: String = ""
}

@InvokeArg
class ShareFileArgs {
  var filePath: String = ""
  var mimeType: String = "application/octet-stream"
  var title: String = "Share file"
}

@InvokeArg
class SetLockEnabledArgs {
  var enabled: Boolean = false
}

object AteAnneLockState {
  private const val PREFS_NAME = "ate_anne_device_lock"
  private const val KEY_ENABLED = "biometric_lock_enabled"
  private const val RELOCK_AFTER_MS = 60_000L

  private const val TRANSIENT_SUPPRESS_MAX_MS = 180_000L

  @Volatile var sessionUnlocked: Boolean = false
  @Volatile var backgroundedAtMs: Long = 0L
  @Volatile var suppressRelockUntilMs: Long = 0L

  fun markTransientExternalFlow() {
    suppressRelockUntilMs = SystemClock.elapsedRealtime() + TRANSIENT_SUPPRESS_MAX_MS
  }

  fun clearTransientExternalFlow() {
    suppressRelockUntilMs = 0L
  }

  fun isEnabled(context: Context): Boolean {
    return try {
      context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getBoolean(KEY_ENABLED, false)
    } catch (_: Throwable) {
      false
    }
  }

  fun setEnabled(context: Context, enabled: Boolean) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_ENABLED, enabled)
      .apply()
  }

  fun onBackgrounded() {
    backgroundedAtMs = SystemClock.elapsedRealtime()
  }

  fun checkRelockOnForeground(context: Context): Boolean {
    val now = SystemClock.elapsedRealtime()
    val suppressUntil = suppressRelockUntilMs
    suppressRelockUntilMs = 0L
    if (suppressUntil > 0L && now <= suppressUntil) {
      backgroundedAtMs = 0L
      return false
    }
    if (!isEnabled(context)) {
      backgroundedAtMs = 0L
      return false
    }
    val bg = backgroundedAtMs
    backgroundedAtMs = 0L
    if (bg > 0L && (now - bg) >= RELOCK_AFTER_MS) {
      sessionUnlocked = false
      return true
    }
    return false
  }

  fun applyRecentsPrivacy(activity: Activity) {
    val enabled = isEnabled(activity)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.setRecentsScreenshotEnabled(!enabled)
    } else {
      if (enabled) {
        activity.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      } else {
        activity.window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
    }
  }
}

@TauriPlugin
class AteAnneStoragePlugin(private val activity: Activity) : Plugin(activity) {
  private var pendingSaveSourcePath: String? = null
  private var pendingSaveExpectedSha256: String? = null

  private fun queryDisplayName(uri: Uri, fallback: String): String {
    try {
      activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (idx >= 0) {
            val name = cursor.getString(idx)
            if (!name.isNullOrBlank()) return name
          }
        }
      }
    } catch (_: Exception) {
    }
    return fallback
  }

  private fun digestHex(digest: MessageDigest): String {
    val bytes = digest.digest()
    val sb = StringBuilder(bytes.size * 2)
    for (b in bytes) {
      sb.append(String.format("%02x", b))
    }
    return sb.toString()
  }

  @Command
  fun saveFileToSaf(invoke: Invoke) {
    val args = invoke.parseArgs(SaveFileToSafArgs::class.java)
    if (args.sourcePath.isBlank()) {
      invoke.reject("Source file path is missing.")
      return
    }
    val srcFile = File(args.sourcePath)
    if (!srcFile.exists() || !srcFile.isFile) {
      invoke.reject("Prepared file was not found.")
      return
    }

    pendingSaveSourcePath = args.sourcePath
    pendingSaveExpectedSha256 = args.expectedSha256

    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = args.mimeType.ifBlank { "application/octet-stream" }
      putExtra(Intent.EXTRA_TITLE, args.suggestedName.ifBlank { srcFile.name })
    }
    AteAnneLockState.markTransientExternalFlow()
    startActivityForResult(invoke, intent, "onSaveFileResult")
  }

  @ActivityCallback
  fun onSaveFileResult(invoke: Invoke, result: ActivityResult) {
    val sourcePath = pendingSaveSourcePath
    val expectedSha = pendingSaveExpectedSha256
    pendingSaveSourcePath = null
    pendingSaveExpectedSha256 = null

    if (result.resultCode != Activity.RESULT_OK || result.data?.data == null) {
      val ret = JSObject()
      ret.put("cancelled", true)
      invoke.resolve(ret)
      return
    }

    val uri = result.data!!.data!!
    if (sourcePath.isNullOrBlank()) {
      invoke.reject("Backup source file was lost before saving.")
      return
    }
    val srcFile = File(sourcePath)
    if (!srcFile.exists()) {
      invoke.reject("Backup source file no longer exists.")
      return
    }

    try {
      // 1. Copy source file to SAF content:// URI on the Android side
      val outStream = activity.contentResolver.openOutputStream(uri, "wt")
        ?: activity.contentResolver.openOutputStream(uri)
        ?: throw IllegalStateException("Could not open the chosen location for writing.")

      var writtenBytes = 0L
      outStream.use { out ->
        FileInputStream(srcFile).use { input ->
          val buf = ByteArray(65536)
          while (true) {
            val n = input.read(buf)
            if (n <= 0) break
            out.write(buf, 0, n)
            writtenBytes += n
          }
          out.flush()
        }
      }

      // 2. Read back the written file from SAF and verify its checksum
      val readBackStream = activity.contentResolver.openInputStream(uri)
        ?: throw IllegalStateException("Saved file could not be read back to verify it.")

      val md = MessageDigest.getInstance("SHA-256")
      var verifiedBytes = 0L
      readBackStream.use { input ->
        val buf = ByteArray(65536)
        while (true) {
          val n = input.read(buf)
          if (n <= 0) break
          md.update(buf, 0, n)
          verifiedBytes += n
        }
      }

      val actualSha = digestHex(md)
      if (!expectedSha.isNullOrBlank() && !actualSha.equals(expectedSha, ignoreCase = true)) {
        invoke.reject("The saved file did not match after writing. Please try saving to another folder.")
        return
      }
      if (verifiedBytes != writtenBytes || verifiedBytes == 0L) {
        invoke.reject("The saved file appears incomplete. Please try saving again.")
        return
      }

      val displayName = queryDisplayName(uri, srcFile.name)
      val ret = JSObject()
      ret.put("cancelled", false)
      ret.put("uri", uri.toString())
      ret.put("displayName", displayName)
      ret.put("sizeBytes", verifiedBytes)
      ret.put("sha256", actualSha)
      ret.put("verified", true)
      invoke.resolve(ret)
    } catch (e: Exception) {
      invoke.reject("Could not save file: ${e.message ?: "unknown error"}")
    }
  }

  @Command
  fun pickFileFromSaf(invoke: Invoke) {
    val args = invoke.parseArgs(PickFileFromSafArgs::class.java)
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = args.mimeType.ifBlank { "*/*" }
    }
    AteAnneLockState.markTransientExternalFlow()
    startActivityForResult(invoke, intent, "onPickFileResult")
  }

  @ActivityCallback
  fun onPickFileResult(invoke: Invoke, result: ActivityResult) {
    if (result.resultCode != Activity.RESULT_OK || result.data?.data == null) {
      val ret = JSObject()
      ret.put("cancelled", true)
      invoke.resolve(ret)
      return
    }

    val uri = result.data!!.data!!
    try {
      val inStream = activity.contentResolver.openInputStream(uri)
        ?: throw IllegalStateException("Could not read the chosen file.")

      val stageDir = File(activity.cacheDir, "saf-import")
      if (!stageDir.exists()) stageDir.mkdirs()
      val stagedFile = File(stageDir, "import-${System.currentTimeMillis()}.sqlite")

      val md = MessageDigest.getInstance("SHA-256")
      var copiedBytes = 0L
      inStream.use { input ->
        FileOutputStream(stagedFile).use { out ->
          val buf = ByteArray(65536)
          while (true) {
            val n = input.read(buf)
            if (n <= 0) break
            out.write(buf, 0, n)
            md.update(buf, 0, n)
            copiedBytes += n
          }
          out.flush()
        }
      }

      val displayName = queryDisplayName(uri, stagedFile.name)
      val ret = JSObject()
      ret.put("cancelled", false)
      ret.put("localPath", stagedFile.absolutePath)
      ret.put("displayName", displayName)
      ret.put("sizeBytes", copiedBytes)
      ret.put("sha256", digestHex(md))
      invoke.resolve(ret)
    } catch (e: Exception) {
      invoke.reject("Could not read chosen file: ${e.message ?: "unknown error"}")
    }
  }

  @Command
  fun shareText(invoke: Invoke) {
    val args = invoke.parseArgs(ShareTextArgs::class.java)
    if (args.text.isBlank()) {
      invoke.reject("Nothing to share.")
      return
    }
    try {
      val sendIntent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, args.title)
        putExtra(Intent.EXTRA_TEXT, args.text)
      }
      val chooser = Intent.createChooser(sendIntent, args.title)
      activity.startActivity(chooser)
      val ret = JSObject()
      ret.put("shared", true)
      invoke.resolve(ret)
    } catch (e: Exception) {
      invoke.reject("Could not open share sheet: ${e.message ?: "unknown error"}")
    }
  }

  @Command
  fun shareFile(invoke: Invoke) {
    val args = invoke.parseArgs(ShareFileArgs::class.java)
    if (args.filePath.isBlank()) {
      invoke.reject("File path is missing.")
      return
    }
    val srcFile = File(args.filePath)
    if (!srcFile.exists() || !srcFile.isFile) {
      invoke.reject("File to share was not found.")
      return
    }
    try {
      val shareDir = File(activity.cacheDir, "shared")
      if (!shareDir.exists()) shareDir.mkdirs()
      val shareTarget = File(shareDir, srcFile.name)
      if (srcFile.canonicalPath != shareTarget.canonicalPath) {
        srcFile.copyTo(shareTarget, overwrite = true)
      }

      val contentUri = FileProvider.getUriForFile(
        activity,
        "${activity.packageName}.fileprovider",
        shareTarget
      )
      val sendIntent = Intent(Intent.ACTION_SEND).apply {
        type = args.mimeType.ifBlank { "application/octet-stream" }
        putExtra(Intent.EXTRA_STREAM, contentUri)
        putExtra(Intent.EXTRA_SUBJECT, args.title)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      val chooser = Intent.createChooser(sendIntent, args.title)
      activity.startActivity(chooser)
      val ret = JSObject()
      ret.put("shared", true)
      invoke.resolve(ret)
    } catch (e: Exception) {
      invoke.reject("Could not share file: ${e.message ?: "unknown error"}")
    }
  }

  /**
   * Opens the fixed Ate Anne releases page in the device's browser.
   * The URL is not taken from the caller, so only this page can be opened.
   */
  @Command
  fun openReleasesPage(invoke: Invoke) {
    val ret = JSObject()
    try {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/rj-cc/ate-anne/releases")).apply {
        addCategory(Intent.CATEGORY_BROWSABLE)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      activity.startActivity(intent)
      ret.put("opened", true)
    } catch (e: Exception) {
      ret.put("opened", false)
    }
    invoke.resolve(ret)
  }

  private fun buildLockStatus(): JSObject {
    val ret = JSObject()
    try {
      val enabled = AteAnneLockState.isEnabled(activity)
      val bioStatus = BiometricManager.from(activity)
        .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
      val available = bioStatus == BiometricManager.BIOMETRIC_SUCCESS
      val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
      val hasDeviceCredential = km?.isDeviceSecure == true
      val locked = enabled && !AteAnneLockState.sessionUnlocked
      ret.put("enabled", enabled)
      ret.put("available", available)
      ret.put("hasDeviceCredential", hasDeviceCredential)
      ret.put("locked", locked)
    } catch (_: Throwable) {
      ret.put("enabled", false)
      ret.put("available", false)
      ret.put("hasDeviceCredential", false)
      ret.put("locked", false)
    }
    return ret
  }

  @Command
  fun getLockStatus(invoke: Invoke) {
    invoke.resolve(buildLockStatus())
  }

  @Command
  fun setLockEnabled(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(SetLockEnabledArgs::class.java)
      AteAnneLockState.setEnabled(activity, args.enabled)
      AteAnneLockState.sessionUnlocked = true
      activity.runOnUiThread {
        try {
          AteAnneLockState.applyRecentsPrivacy(activity)
        } catch (_: Throwable) {}
      }
      invoke.resolve(buildLockStatus())
    } catch (t: Throwable) {
      invoke.reject("Could not update fingerprint lock setting: ${t.message ?: "unknown error"}")
    }
  }

  @Command
  fun authenticateBiometric(invoke: Invoke) {
    val resolved = AtomicBoolean(false)
    fun finish(ok: Boolean, msg: String? = null) {
      if (resolved.compareAndSet(false, true)) {
        val ret = JSObject()
        ret.put("authenticated", ok)
        if (msg != null) ret.put("errorMessage", msg)
        invoke.resolve(ret)
      }
    }

    try {
      val fragActivity = activity as? FragmentActivity
      if (fragActivity == null) {
        finish(false, "Fingerprint prompt is unavailable on this screen.")
        return
      }
      val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
      val hasCred = km?.isDeviceSecure == true
      activity.runOnUiThread {
        try {
          val executor = ContextCompat.getMainExecutor(fragActivity)
          val prompt = BiometricPrompt(
            fragActivity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
              override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                AteAnneLockState.sessionUnlocked = true
                finish(true)
              }

              override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                finish(false, errString.toString())
              }
            }
          )
          val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle("Unlock Ate Anne")
            .setSubtitle("Use your fingerprint to continue")
            .setNegativeButtonText(if (hasCred) "Use phone screen lock" else "Cancel")
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .build()
          prompt.authenticate(info)
        } catch (t: Throwable) {
          finish(false, t.message ?: "Could not open fingerprint prompt.")
        }
      }
    } catch (t: Throwable) {
      finish(false, t.message ?: "Could not open fingerprint prompt.")
    }
  }

  @Suppress("DEPRECATION")
  @Command
  fun authenticateDeviceCredential(invoke: Invoke) {
    val resolved = AtomicBoolean(false)
    fun finish(ok: Boolean, msg: String? = null) {
      if (resolved.compareAndSet(false, true)) {
        val ret = JSObject()
        ret.put("authenticated", ok)
        if (msg != null) ret.put("errorMessage", msg)
        invoke.resolve(ret)
      }
    }

    try {
      val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
      if (km == null || !km.isDeviceSecure) {
        finish(false, "No phone screen lock is set up on this device.")
        return
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val fragActivity = activity as? FragmentActivity
        if (fragActivity == null) {
          finish(false, "Screen lock prompt is unavailable.")
          return
        }
        activity.runOnUiThread {
          try {
            val executor = ContextCompat.getMainExecutor(fragActivity)
            val prompt = BiometricPrompt(
              fragActivity,
              executor,
              object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                  AteAnneLockState.sessionUnlocked = true
                  finish(true)
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                  finish(false, errString.toString())
                }
              }
            )
            val info = BiometricPrompt.PromptInfo.Builder()
              .setTitle("Unlock Ate Anne")
              .setSubtitle("Enter your phone PIN, pattern, or password")
              .setAllowedAuthenticators(BiometricManager.Authenticators.DEVICE_CREDENTIAL)
              .build()
            prompt.authenticate(info)
          } catch (t: Throwable) {
            finish(false, t.message ?: "Could not open screen lock prompt.")
          }
        }
      } else {
        val intent = km.createConfirmDeviceCredentialIntent(
          "Unlock Ate Anne",
          "Enter your phone PIN, pattern, or password"
        )
        if (intent == null) {
          finish(false, "No phone screen lock is set up on this device.")
          return
        }
        activity.runOnUiThread {
          try {
            AteAnneLockState.markTransientExternalFlow()
            startActivityForResult(invoke, intent, "onDeviceCredentialResult")
          } catch (t: Throwable) {
            AteAnneLockState.clearTransientExternalFlow()
            finish(false, t.message ?: "Could not open screen lock prompt.")
          }
        }
      }
    } catch (t: Throwable) {
      finish(false, t.message ?: "Could not open screen lock prompt.")
    }
  }

  @ActivityCallback
  fun onDeviceCredentialResult(invoke: Invoke, result: ActivityResult) {
    AteAnneLockState.clearTransientExternalFlow()
    val ret = JSObject()
    if (result.resultCode == Activity.RESULT_OK) {
      AteAnneLockState.sessionUnlocked = true
      ret.put("authenticated", true)
    } else {
      ret.put("authenticated", false)
      ret.put("errorMessage", "Screen lock verification was cancelled.")
    }
    invoke.resolve(ret)
  }
}
