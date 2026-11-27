package org.chromaforge.smoke;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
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
    view.setWebViewClient(new WebViewClient());
    view.setWebChromeClient(new WebChromeClient());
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
