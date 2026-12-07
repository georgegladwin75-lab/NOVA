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
        Boolean enabled = call.getBoolean("enabled", false);
        SharedPreferences sp = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        sp.edit().putBoolean(KEY_ENABLED, Boolean.TRUE.equals(enabled)).apply();
        call.resolve();
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        String title = call.getString("title", "NOVA");
        String subtitle = call.getString("subtitle", "Unlock NOVA");
        FragmentActivity activity = (FragmentActivity) getActivity();
        Executor executor = ContextCompat.getMainExecutor(getContext());

        BiometricPrompt prompt = new BiometricPrompt(activity, executor,
            new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    call.resolve();
                }
                @Override
                public void onAuthenticationError(int errorCode, CharSequence errString) {
                    call.reject(errString.toString());
                }
                @Override
                public void onAuthenticationFailed() {
                    // keep prompting; do nothing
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
}
