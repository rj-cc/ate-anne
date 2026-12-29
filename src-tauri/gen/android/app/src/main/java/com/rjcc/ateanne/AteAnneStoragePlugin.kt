package com.rjcc.ateanne

import android.app.Activity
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
}
