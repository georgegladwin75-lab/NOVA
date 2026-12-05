package com.nova.assistant;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NovaWakeWordPlugin.class);
        registerPlugin(NovaDevicePlugin.class);
        registerPlugin(NovaModelStorePlugin.class);
        registerPlugin(NovaInferencePlugin.class);
        registerPlugin(NovaPhoneServerPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
