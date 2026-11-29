package com.nova.assistant;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NovaWakeWordPlugin.class);
        registerPlugin(NovaOfflineAIPlugin.class);
        registerPlugin(NovaDevicePlugin.class);
        registerPlugin(NovaSecureStoragePlugin.class);
        registerPlugin(NovaNetworkPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
