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
    setContentView(view);
    view.loadUrl("http://127.0.0.1:" + uri.getPort() + "/");
  }

  @Override public void onDestroy() {
    if (view != null) {
      view.stopLoading();
      view.destroy();
    }
    super.onDestroy();
  }
}
