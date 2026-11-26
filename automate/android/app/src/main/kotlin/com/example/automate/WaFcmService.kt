package com.example.automate

import android.content.Context
import android.os.PowerManager
import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlin.random.Random

/**
 * Receives high-priority FCM data pushes even when Automate is swiped away,
 * wakes the device briefly, waits 4-7s, and launches WhatsApp to send the message.
 */
class WaFcmService : FirebaseMessagingService() {

    companion object {
        private const val TAG = "WaFcmService"
    }

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Log.i(TAG, "Refreshed FCM token")
        WhatsAppLauncher.saveFcmToken(this, token)
        val serverUrl = BackgroundPollingService.getServerUrl(this)
        if (serverUrl.isNotEmpty()) {
            Thread {
                WhatsAppLauncher.registerTokenWithServer(this, serverUrl, token)
            }.start()
        }
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        val data = remoteMessage.data
        val rawPhone = data["phone"] ?: return
        val message = data["message"] ?: return
        val countryCode = data["countryCode"] ?: "91"

        val digits = rawPhone.replace(Regex("[^0-9]"), "")
        val fullPhone = if (digits.length <= 10) "$countryCode$digits" else digits

        Log.i(TAG, "FCM push received for +$fullPhone")

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = pm.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "AutomateWA::FcmJobWakeLock"
        )
        wakeLock.acquire(20_000L)

        try {
            // Natural 4-7s human delay before opening WhatsApp
            val delayMs = 4000L + Random.nextLong(3001L)
            Thread.sleep(delayMs)

            val ok = WhatsAppLauncher.launchAndSend(
                context = this,
                rawPhone = fullPhone,
                message = message,
                autoReturn = true,
                sendDelayMs = 2000L,
                returnDelayMs = 2000L
            )
            WhatsAppLauncher.recordLastFcmJob(
                this,
                if (ok) "Sent to +$fullPhone" else "Failed for +$fullPhone"
            )
        } catch (e: Exception) {
            Log.e(TAG, "Error handling FCM message: ${e.message}", e)
            WhatsAppLauncher.recordLastFcmJob(this, "Error: ${e.message}")
        } finally {
            if (wakeLock.isHeld) {
                wakeLock.release()
            }
        }
    }
}
