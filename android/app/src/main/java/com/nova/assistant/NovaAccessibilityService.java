package com.nova.assistant;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.ArrayDeque;
import java.util.Deque;

/**
 * User-enabled, read-only foundation for NOVA's cross-app awareness.
 * It exposes only a bounded snapshot on explicit request; it does not click,
 * type, capture screenshots, or run background automation.
 */
public class NovaAccessibilityService extends AccessibilityService {
    private static volatile NovaAccessibilityService active;

    @Override public void onServiceConnected() {
        super.onServiceConnected();
        active = this;
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) { /* no background collection */ }

    @Override public void onInterrupt() { }

    @Override public boolean onUnbind(android.content.Intent intent) {
        if (active == this) active = null;
        return super.onUnbind(intent);
    }

    public static boolean isEnabled() { return active != null; }

    public static JSObject scrollVisibleScreen(String direction) {
        NovaAccessibilityService service = active;
        JSObject result = new JSObject();
        result.put("enabled", service != null);
        if (service == null) { result.put("success", false); result.put("message", "NOVA app interaction is not enabled."); return result; }
        boolean forward;
        if ("forward".equals(direction)) forward = true;
        else if ("backward".equals(direction)) forward = false;
        else { result.put("success", false); result.put("message", "Direction must be forward or backward."); return result; }
        AccessibilityNodeInfo root = service.getRootInActiveWindow();
        if (root == null) { result.put("success", false); result.put("message", "No readable active app window."); return result; }
        Deque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        int visited = 0;
        while (!queue.isEmpty() && visited < 80) {
            AccessibilityNodeInfo node = queue.removeFirst();
            visited++;
            if (node.isScrollable()) {
                boolean success = node.performAction(forward
                    ? AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                    : AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD);
                result.put("success", success);
                result.put("direction", direction);
                result.put("message", success ? "Scrolled the active app." : "The app did not accept the scroll action.");
                return result;
            }
            for (int i = 0; i < node.getChildCount() && visited + queue.size() < 80; i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) queue.addLast(child);
            }
        }
        result.put("success", false);
        result.put("message", "No scrollable control was found in the active app.");
        return result;
    }

    public static JSObject readVisibleScreen() {
        NovaAccessibilityService service = active;
        JSObject result = new JSObject();
        result.put("enabled", service != null);
        if (service == null) {
            result.put("available", false);
            result.put("message", "Enable NOVA app interaction in Android Accessibility settings.");
            return result;
        }
        AccessibilityNodeInfo root = service.getRootInActiveWindow();
        if (root == null) {
            result.put("available", false);
            result.put("message", "No readable app window is currently active.");
            return result;
        }
        result.put("available", true);
        result.put("packageName", String.valueOf(root.getPackageName()));
        JSArray controls = new JSArray();
        Deque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        int visited = 0;
        while (!queue.isEmpty() && visited < 80) {
            AccessibilityNodeInfo node = queue.removeFirst();
            visited++;
            boolean password = node.isPassword();
            CharSequence rawText = password ? null : node.getText();
            CharSequence rawDescription = password ? null : node.getContentDescription();
            String text = rawText == null ? "" : rawText.toString().trim();
            String description = rawDescription == null ? "" : rawDescription.toString().trim();
            if (!text.isEmpty() || !description.isEmpty() || node.isClickable() || node.isEditable()) {
                JSObject item = new JSObject();
                item.put("text", text.length() > 180 ? text.substring(0, 180) : text);
                item.put("description", description.length() > 180 ? description.substring(0, 180) : description);
                item.put("className", String.valueOf(node.getClassName()));
                item.put("clickable", node.isClickable());
                item.put("editable", node.isEditable() && !password);
                item.put("password", password);
                controls.put(item);
            }
            for (int i = 0; i < node.getChildCount() && visited + queue.size() < 80; i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) queue.addLast(child);
            }
        }
        result.put("controls", controls);
        result.put("truncated", !queue.isEmpty());
        return result;
    }
}
