package org.chromaforge.smoke;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** Isolated instrumentation host for the Android system WebView. */
public final class Player extends Activity {
  private WebView view;

  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    String raw = getIntent().getStringExtra("origin");
    Uri uri = raw == null ? Uri.EMPTY : Uri.parse(raw);
    if (!"http".equals(uri.getScheme()) || !"127.0.0.1".equals(uri.getHost())
        || uri.getPort() < 1 || uri.getPort() > 65535) {
      finish();
      return;
    }
    WebView.setWebContentsDebuggingEnabled(true);
    view = new WebView(this);
    view.setWebViewClient(new WebViewClient() {
      @Override public void onPageFinished(WebView page, String url) {
        Log.i("ChromaforgeWV", "Page finished " + url);
      }
      @Override public void onReceivedError(WebView page, WebResourceRequest req, WebResourceError err) {
        Log.e("ChromaforgeWV", "Resource " + req.getUrl() + " " + err.getDescription());
      }
      @Override public void onReceivedHttpError(WebView page, WebResourceRequest req, WebResourceResponse res) {
        Log.e("ChromaforgeWV", "HTTP " + res.getStatusCode() + " " + req.getUrl());
      }
    });
    view.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onConsoleMessage(ConsoleMessage msg) {
        Log.i("ChromaforgeWV", msg.messageLevel() + " " + msg.message() + " " + msg.sourceId() + ":" + msg.lineNumber());
        return true;
      }
    });
    view.getSettings().setJavaScriptEnabled(true);
    view.getSettings().setDomStorageEnabled(true);
    view.getSettings().setAllowFileAccess(false);
    view.getSettings().setAllowContentAccess(false);
    view.getSettings().setMediaPlaybackRequiresUserGesture(true);
    view.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
      int[] origin = new int[2];
      v.getLocationOnScreen(origin);
      String frame = origin[0] + " " + origin[1] + " " + v.getWidth() + " " + v.getHeight();
      File pending = new File(getFilesDir(), "view-rect.tmp");
      try {
        try (FileOutputStream out = new FileOutputStream(pending)) {
          out.write(frame.getBytes(StandardCharsets.US_ASCII));
        }
        if (!pending.renameTo(new File(getFilesDir(), "view-rect.txt"))) {
          throw new IOException("Cannot update WebView layout");
        }
      } catch (IOException error) {
        Log.e("ChromaforgeWV", "Recording WebView layout", error);
      }
    });
    setContentView(view);
    // This fixture retains the existing recording/project compatibility checks.
    view.loadUrl("http://127.0.0.1:" + uri.getPort() + "/?workspace=legacy");
  }

  @Override public void onDestroy() {
    if (view != null) {
      view.stopLoading();
      view.destroy();
    }
    super.onDestroy();
  }
}
