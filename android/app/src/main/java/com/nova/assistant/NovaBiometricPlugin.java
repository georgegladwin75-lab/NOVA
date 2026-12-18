package com.nova.assistant;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.Executor;

@CapacitorPlugin(name = "NovaBiometric")
public class NovaBiometricPlugin extends Plugin {
    private static final String PREFS = "nova_biometric";
    private static final String KEY_ENABLED = "enabled";

    @PluginMethod
    public void isAvailable(PluginCall call) {
        BiometricManager bm = BiometricManager.from(getContext());
        int can = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG
            | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        JSObject result = new JSObject();
        result.put("available", can == BiometricManager.BIOMETRIC_SUCCESS);
        result.put("code", can);
        call.resolve(result);
    }

    @PluginMethod
    public void isEnabled(PluginCall call) {
        SharedPreferences sp = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        call.resolve(new JSObject() {{ put("enabled", sp.getBoolean(KEY_ENABLED, false)); }});
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("The lock setting is missing.");
            return;
        }
        String action = enabled ? "enable" : "disable";
        showAuthentication(call, "Confirm NOVA security",
            "Authenticate to " + action + " the app lock.", () -> {
                SharedPreferences sp = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                if (!sp.edit().putBoolean(KEY_ENABLED, enabled).commit()) {
                    call.reject("The app lock setting could not be saved.");
                    return;
                }
                call.resolve();
            });
    }

    private void showAuthentication(PluginCall call, String title, String subtitle, Runnable onSuccess) {
        FragmentActivity activity = (FragmentActivity) getActivity();
        Executor executor = ContextCompat.getMainExecutor(getContext());
        BiometricPrompt prompt = new BiometricPrompt(activity, executor,
            new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    onSuccess.run();
                }
                @Override
                public void onAuthenticationError(int errorCode, CharSequence errString) {
                    call.reject(errString.toString());
                }
                @Override
                public void onAuthenticationFailed() {
                    // Keep prompting; do nothing.
                }
            });
        BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG
                | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
            .build();
        prompt.authenticate(info);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        showAuthentication(call, call.getString("title", "NOVA"),
            call.getString("subtitle", "Unlock NOVA"), call::resolve);
    }
}
