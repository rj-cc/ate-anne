package com.rjcc.ateanne

import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding

class MainActivity : TauriActivity() {
  private var webViewRef: WebView? = null
  private lateinit var backCallback: OnBackPressedCallback

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    try {
      AteAnneLockState.applyRecentsPrivacy(this)
    } catch (_: Throwable) {
      // Never crash startup if a device rejects the recents privacy flag.
    }

    val contentView: View? = findViewById(android.R.id.content)
    if (contentView != null) {
      ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, windowInsets ->
        val insets = windowInsets.getInsets(
          WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime()
        )
        view.updatePadding(
          left = insets.left,
          top = insets.top,
          right = insets.right,
          bottom = insets.bottom
        )
        WindowInsetsCompat.CONSUMED
      }
    }

    backCallback = object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val wv = webViewRef
        if (wv == null) {
          isEnabled = false
          onBackPressedDispatcher.onBackPressed()
          isEnabled = true
          return
        }
        wv.evaluateJavascript(
          "(function(){ return window.__ateAnneHandleBack ? Boolean(window.__ateAnneHandleBack()) : false; })()"
        ) { result ->
          if (result != "true") {
            runOnUiThread {
              isEnabled = false
              onBackPressedDispatcher.onBackPressed()
              isEnabled = true
            }
          }
        }
      }
    }
    onBackPressedDispatcher.addCallback(this, backCallback)
  }

  override fun onStop() {
    super.onStop()
    try {
      AteAnneLockState.onBackgrounded()
    } catch (_: Throwable) {}
  }

  override fun onStart() {
    super.onStart()
    try {
      if (AteAnneLockState.checkRelockOnForeground(this)) {
        webViewRef?.evaluateJavascript(
          "window.__ateAnneOnRelock && window.__ateAnneOnRelock();",
          null
        )
      } else {
        webViewRef?.evaluateJavascript(
          "window.__ateAnneOnForeground && window.__ateAnneOnForeground();",
          null
        )
      }
    } catch (_: Throwable) {}
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webViewRef = webView
  }
}
