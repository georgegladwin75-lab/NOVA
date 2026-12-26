package com.nova.assistant;

import android.graphics.Color;
import android.os.Bundle;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.content.SharedPreferences;
import android.view.View;
import android.view.Window;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewRenderProcessClient;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

/**
 * The native shell around NOVA's web UI. It removes the things that made the
 * app feel like a browser page: pinch zoom, scroll glow, browser scrollbars,
 * and a back button that closed the whole app instead of the open panel.
 */
public class MainActivity extends BridgeActivity {
    private static final long EXIT_WINDOW_MS = 2000L;
    private long lastBackPressAt = 0L;
    private boolean rendererRecoveryScheduled = false;
    private static final String RENDERER_RECOVERY_PREFS = "nova_renderer_recovery";
    private static final String LAST_RENDERER_RECOVERY_AT = "last_recovery_at";
    private static final long RENDERER_RECOVERY_COOLDOWN_MS = 5 * 60 * 1000L;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NovaWakeWordPlugin.class);
        registerPlugin(NovaDevicePlugin.class);
        registerPlugin(NovaPhoneServerPlugin.class);
        registerPlugin(NovaShellPlugin.class);
        registerPlugin(NovaSmsPlugin.class);
        registerPlugin(NovaSchedulerPlugin.class);
        registerPlugin(NovaBiometricPlugin.class);
        registerPlugin(NovaSecureStoragePlugin.class);
        registerPlugin(NovaPermissionsPlugin.class);
        registerPlugin(NovaAppControlPlugin.class);
        registerPlugin(NovaOcrPlugin.class);
        registerPlugin(NovaWebViewDiagnosticsPlugin.class);
        registerPlugin(NovaAudioPlugin.class);
        super.onCreate(savedInstanceState);

        applySystemBars();
        configureWebView();
        // Capacitor's BridgeWebViewClient forwards renderer termination to
        // WebViewListener. Observe it without replacing the client.
        if (getBridge() != null) {
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                    String reason = detail != null && detail.didCrash()
                        ? "crashed"
                        : "was killed by the system";
                    NovaWebViewDiagnosticsPlugin.record(
                        MainActivity.this,
                        "Android WebView renderer process gone; reason=" + reason
                    );
                    if (rendererRecoveryScheduled) {
                        return true;
                    }

                    SharedPreferences recoveryPrefs = getSharedPreferences(
                        RENDERER_RECOVERY_PREFS,
                        MODE_PRIVATE
                    );
                    long now = System.currentTimeMillis();
                    long lastRecoveryAt = recoveryPrefs.getLong(LAST_RENDERER_RECOVERY_AT, 0L);
                    if (lastRecoveryAt > 0L && now - lastRecoveryAt < RENDERER_RECOVERY_COOLDOWN_MS) {
                        NovaWebViewDiagnosticsPlugin.record(
                            MainActivity.this,
                            "Android WebView recovery suppressed; another recovery was attempted within five minutes"
                        );
                        return false;
                    }

                    // Persist the loop guard before scheduling recovery. If storage
                    // cannot confirm the write, let Android handle the renderer failure
                    // instead of risking an uncontrolled Activity recreation loop.
                    boolean recoveryGuardSaved = recoveryPrefs.edit()
                        .putLong(LAST_RENDERER_RECOVERY_AT, now)
                        .commit();
                    if (!recoveryGuardSaved) {
                        NovaWebViewDiagnosticsPlugin.record(
                            MainActivity.this,
                            "Android WebView recovery not scheduled; cooldown guard could not be persisted"
                        );
                        return false;
                    }

                    // Capacitor owns this WebView and its Bridge references. Do not
                    // reuse or manually replace the dead instance. Recreate the
                    // Activity so BridgeActivity tears down the old Bridge/WebView
                    // through its normal lifecycle and builds a fresh one in onCreate.
                    rendererRecoveryScheduled = true;
                    NovaWebViewDiagnosticsPlugin.record(
                        MainActivity.this,
                        "Android WebView recovery scheduled through Activity recreation"
                    );
                    new Handler(Looper.getMainLooper()).post(() -> {
                        if (!isFinishing() && !isDestroyed()) {
                            recreate();
                        }
                    });
                    return true;
                }
            });
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleBack();
            }
        });
    }

    private void applySystemBars() {
        Window window = getWindow();
        int background = Color.parseColor("#02040A");
        window.setStatusBarColor(background);
        window.setNavigationBarColor(background);
        window.getDecorView().setBackgroundColor(background);

        int flags = window.getDecorView().getSystemUiVisibility();
        flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        window.getDecorView().setSystemUiVisibility(flags);
    }

    private void configureWebView() {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;

        webView.setBackgroundColor(Color.parseColor("#02040A"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        // Observe renderer responsiveness without replacing Capacitor's WebViewClient.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            webView.setWebViewRenderProcessClient(new WebViewRenderProcessClient() {
                @Override
                public void onRenderProcessUnresponsive(WebView view, android.webkit.WebViewRenderProcess renderer) {
                    NovaWebViewDiagnosticsPlugin.record(
                        MainActivity.this,
                        "Android WebView renderer became unresponsive"
                    );
                }

                @Override
                public void onRenderProcessResponsive(WebView view, android.webkit.WebViewRenderProcess renderer) {
                    NovaWebViewDiagnosticsPlugin.record(
                        MainActivity.this,
                        "Android WebView renderer became responsive again"
                    );
                }
            });
        }

        WebSettings settings = webView.getSettings();
        // NOVA streams Fish Audio and device TTS after asynchronous network work.
        // Android WebView blocks audible media without a direct gesture by default;
        // allow playback because NOVA's own mute control remains the user-facing gate.
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        // Android 15 and later draw the app behind the status and navigation
        // bars, and the WebView does not expose insets to CSS. Pad the view so
        // the header never sits under the clock and the composer clears the
        // gesture bar.
        ViewCompat.setOnApplyWindowInsetsListener(webView, (view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        webView.requestApplyInsets();
    }

    private void handleBack() {
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView == null) {
            finish();
            return;
        }

        // The web UI closes its own topmost panel and answers true; when
        // nothing is open it answers false and we fall back to leaving.
        webView.evaluateJavascript(
            "(function(){try{return window.__novaBack?window.__novaBack()===true:false}catch(e){return false}})()",
            handled -> {
                if ("true".equals(handled)) return;

                long now = System.currentTimeMillis();
                if (now - lastBackPressAt <= EXIT_WINDOW_MS) {
                    finish();
                    return;
                }
                lastBackPressAt = now;
                Toast.makeText(this, "Press back again to exit", Toast.LENGTH_SHORT).show();
            });
    }
}
