package com.nexus.brain;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NexusNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
