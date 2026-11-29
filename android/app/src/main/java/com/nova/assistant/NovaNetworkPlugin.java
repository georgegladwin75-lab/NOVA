package com.nova.assistant;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NovaNetwork")
public class NovaNetworkPlugin extends Plugin {
    private static final int DISCOVERY_PORT = 45872;
    private static final int DISCOVERY_WINDOW_MS = 2500;
    private static final ExecutorService executor = Executors.newSingleThreadExecutor();

    private static boolean isAllowedDiscoveryAddress(InetAddress address) {
        if (address == null) return false;
        if (address.isSiteLocalAddress() || address.isLinkLocalAddress()) return true;
        byte[] bytes = address.getAddress();
        // Match the backend's RFC 6598 shared-address range (100.64.0.0/10).
        return bytes.length == 4 && (bytes[0] & 0xff) == 100 &&
            (bytes[1] & 0xc0) == 0x40;
    }

    @PluginMethod
    public void discoverServers(PluginCall call) {
        executor.execute(() -> {
            try (DatagramSocket socket = new DatagramSocket()) {
                socket.setBroadcast(true);
                socket.setSoTimeout(250);

                byte[] random = new byte[16];
                new SecureRandom().nextBytes(random);
                StringBuilder nonceBuilder = new StringBuilder();
                for (byte value : random) nonceBuilder.append(String.format("%02x", value & 0xff));
                String nonce = nonceBuilder.toString();

                byte[] request = ("NOVA_DISCOVER_V1:" + nonce).getBytes(StandardCharsets.UTF_8);
                Set<InetAddress> broadcasts = new LinkedHashSet<>();
                try {
                    Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
                    while (interfaces != null && interfaces.hasMoreElements()) {
                        NetworkInterface network = interfaces.nextElement();
                        if (!network.isUp() || network.isLoopback()) continue;
                        for (InterfaceAddress address : network.getInterfaceAddresses()) {
                            if (address.getBroadcast() != null) broadcasts.add(address.getBroadcast());
                        }
                    }
                } catch (Exception ignored) {}

                if (broadcasts.isEmpty()) {
                    broadcasts.add(InetAddress.getByName("255.255.255.255"));
                }

                for (InetAddress broadcast : broadcasts) {
                    DatagramPacket packet = new DatagramPacket(
                        request, request.length, broadcast, DISCOVERY_PORT
                    );
                    socket.send(packet);
                }

                Map<String, JSObject> found = new LinkedHashMap<>();
                long deadline = System.currentTimeMillis() + DISCOVERY_WINDOW_MS;
                byte[] buffer = new byte[2048];

                while (System.currentTimeMillis() < deadline) {
                    DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                    try {
                        socket.receive(packet);
                    } catch (java.net.SocketTimeoutException timeout) {
                        continue;
                    }

                    InetAddress address = packet.getAddress();
                    if (!isAllowedDiscoveryAddress(address)) continue;

                    String raw = new String(packet.getData(), packet.getOffset(), packet.getLength(), StandardCharsets.UTF_8);
                    JSONObject data;
                    try { data = new JSONObject(raw); }
                    catch (Exception ignored) { continue; }

                    if (!"nova-discovery".equals(data.optString("protocol")) ||
                        data.optInt("version") != 1 ||
                        !nonce.equals(data.optString("nonce")) ||
                        !data.optBoolean("tlsRequired")) continue;

                    int httpsPort = data.optInt("httpsPort", 0);
                    if (httpsPort < 1 || httpsPort > 65535) continue;

                    String host = address.getHostAddress();
                    String key = host + ":" + httpsPort;
                    JSObject item = new JSObject();
                    item.put("name", data.optString("name", "NOVA server"));
                    item.put("host", host);
                    item.put("httpsPort", httpsPort);
                    item.put("url", "https://" + host + ":" + httpsPort);
                    found.put(key, item);
                }

                JSArray servers = new JSArray();
                for (JSObject item : found.values()) servers.put(item);
                JSObject result = new JSObject();
                result.put("servers", servers);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Local NOVA discovery failed: " + error.getMessage());
            }
        });
    }
}
