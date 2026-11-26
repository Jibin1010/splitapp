package com.example.automate

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.TextUtils
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class WhatsAppAccessibilityService : AccessibilityService() {

    private val handler = Handler(Looper.getMainLooper())
    @Volatile
    private var isSendScheduled = false
    private var scheduledForJobMs = 0L
    private var lastWatchdogCheckMs = 0L

    override fun onServiceConnected() {
        super.onServiceConnected()
        Log.i(TAG, "Accessibility service connected — verifying keep-alive service")
        ServiceRestarterReceiver.ensureServiceRunning(this)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val now = System.currentTimeMillis()
        if (now - lastWatchdogCheckMs > 30_000L) {
            lastWatchdogCheckMs = now
            ServiceRestarterReceiver.ensureServiceRunning(this)
        }

        if (event == null) return
        if (!WhatsAppAutomationState.isPending) {
            isSendScheduled = false
            return
        }

        if (WhatsAppAutomationState.isExpired()) {
            isSendScheduled = false
            WhatsAppAutomationState.markCompleted("Timed out waiting for WhatsApp Send button")
            return
        }

        val pkg = event.packageName?.toString() ?: return
        if (pkg != "com.whatsapp" && pkg != "com.whatsapp.w4b") return

        val root = rootInActiveWindow ?: return

        // Check for "phone number isn't on WhatsApp" dialog
        if (hasNotOnWhatsAppDialog(root)) {
            isSendScheduled = false
            WhatsAppAutomationState.markCompleted(
                "Number ${WhatsAppAutomationState.targetNumber} is not on WhatsApp"
            )
            handler.postDelayed({
                rootInActiveWindow?.let { clickDialogOk(it) }
                scheduleReturnToApp()
            }, 1200L)
            return
        }

        // Avoid scheduling duplicate sends for the same job
        val currentJobMs = WhatsAppAutomationState.startedAtMs
        if (isSendScheduled && scheduledForJobMs == currentJobMs) return

        val sendButton = findSendButton(root, pkg) ?: return
        if (!sendButton.isEnabled || !sendButton.isVisibleToUser) return

        // Ensure message text is present in the entry box if we can locate it
        val entryNodes = root.findAccessibilityNodeInfosByViewId("$pkg:id/entry")
        if (entryNodes.isNotEmpty()) {
            val entryText = entryNodes[0].text?.toString()?.trim() ?: ""
            if (entryText.isEmpty()) {
                return
            }
        }

        isSendScheduled = true
        scheduledForJobMs = currentJobMs
        val delayMs = WhatsAppAutomationState.sendDelayMs
        WhatsAppAutomationState.updateStatus(
            "Chat opened. Waiting ${String.format("%.1f", delayMs / 1000.0)}s before sending..."
        )
        Log.i(TAG, "Scheduled Send click in ${delayMs}ms for ${WhatsAppAutomationState.targetNumber}")

        handler.postDelayed({
            performDelayedSend(pkg, currentJobMs)
        }, delayMs)
    }

    private fun performDelayedSend(pkg: String, jobMs: Long) {
        if (!WhatsAppAutomationState.isPending || WhatsAppAutomationState.startedAtMs != jobMs) {
            isSendScheduled = false
            return
        }

        val root = rootInActiveWindow
        if (root == null) {
            isSendScheduled = false
            return
        }

        val sendButton = findSendButton(root, pkg)
        if (sendButton == null || !sendButton.isEnabled || !sendButton.isVisibleToUser) {
            // Allow retry on subsequent accessibility events if button temporarily disappeared
            isSendScheduled = false
            return
        }

        val clicked = sendButton.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        isSendScheduled = false
        if (clicked) {
            Log.i(TAG, "Clicked WhatsApp Send button for ${WhatsAppAutomationState.targetNumber}")
            WhatsAppAutomationState.markCompleted(
                "Sent message to ${WhatsAppAutomationState.targetNumber}"
            )
            scheduleReturnToApp()
        }
    }

    override fun onInterrupt() {
        isSendScheduled = false
        Log.w(TAG, "WhatsAppAccessibilityService interrupted")
    }

    private fun findSendButton(root: AccessibilityNodeInfo, pkg: String): AccessibilityNodeInfo? {
        val byId = root.findAccessibilityNodeInfosByViewId("$pkg:id/send")
        for (node in byId) {
            if (node.isClickable) return node
        }
        return findNodeByContentDescription(root, "Send")
    }

    private fun findNodeByContentDescription(
        node: AccessibilityNodeInfo?,
        targetDesc: String
    ): AccessibilityNodeInfo? {
        if (node == null) return null
        val desc = node.contentDescription?.toString()?.trim()
        if (desc != null && desc.equals(targetDesc, ignoreCase = true) && node.isClickable) {
            return node
        }
        for (i in 0 until node.childCount) {
            val found = findNodeByContentDescription(node.getChild(i), targetDesc)
            if (found != null) return found
        }
        return null
    }

    private fun hasNotOnWhatsAppDialog(root: AccessibilityNodeInfo): Boolean {
        return containsText(root, "isn't on WhatsApp") ||
            containsText(root, "is not on WhatsApp") ||
            containsText(root, "not on WhatsApp")
    }

    private fun containsText(node: AccessibilityNodeInfo?, query: String): Boolean {
        if (node == null) return false
        val text = node.text?.toString()
        if (text != null && text.contains(query, ignoreCase = true)) {
            return true
        }
        for (i in 0 until node.childCount) {
            if (containsText(node.getChild(i), query)) return true
        }
        return false
    }

    private fun clickDialogOk(root: AccessibilityNodeInfo) {
        val okNodes = root.findAccessibilityNodeInfosByViewId("android:id/button1")
        for (node in okNodes) {
            if (node.isClickable) {
                node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                return
            }
        }
    }

    private fun scheduleReturnToApp() {
        if (!WhatsAppAutomationState.autoReturnToApp) return
        val returnDelay = WhatsAppAutomationState.returnDelayMs
        handler.postDelayed({
            try {
                val intent = Intent(this, MainActivity::class.java).apply {
                    addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or
                            Intent.FLAG_ACTIVITY_SINGLE_TOP or
                            Intent.FLAG_ACTIVITY_CLEAR_TOP
                    )
                }
                startActivity(intent)
            } catch (e: Exception) {
                Log.e(TAG, "Failed to return to app", e)
            }
        }, returnDelay)
    }

    companion object {
        private const val TAG = "WAAccessibilitySvc"

        fun isEnabled(context: Context): Boolean {
            val enabled = Settings.Secure.getInt(
                context.contentResolver,
                Settings.Secure.ACCESSIBILITY_ENABLED,
                0
            )
            if (enabled != 1) return false

            val settingValue = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ) ?: return false

            val expected = "${context.packageName}/${WhatsAppAccessibilityService::class.java.name}"
            val expectedShort = "${context.packageName}/.${WhatsAppAccessibilityService::class.java.simpleName}"
            val splitter = TextUtils.SimpleStringSplitter(':')
            splitter.setString(settingValue)
            while (splitter.hasNext()) {
                val component = splitter.next()
                if (component.equals(expected, ignoreCase = true) ||
                    component.equals(expectedShort, ignoreCase = true)
                ) {
                    return true
                }
            }
            return false
        }
    }
}
