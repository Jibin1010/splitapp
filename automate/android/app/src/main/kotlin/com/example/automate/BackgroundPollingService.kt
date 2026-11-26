package com.example.automate

import android.app.*
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import kotlin.random.Random

class BackgroundPollingService : Service() {

    companion object {
        private const val TAG = "BGPollingService"
        private const val NOTIFICATION_ID = 1001
        private const val CHANNEL_ID = "wa_automate_bg"
        private const val PREFS_NAME = "wa_automate_prefs"
        private const val KEY_SERVER_URL = "server_url"
        private const val DEFAULT_SERVER_URL = "https://wa-automate-api.wa-automate-worker.workers.dev"
        private const val KEY_SERVICE_RUNNING = "service_running"
        private const val KEY_KEEP_ALIVE = "keep_alive_enabled"

        @Volatile
        var isRunning = false
            private set

        @Volatile
        var lastPollStatus = "Idle"

        @Volatile
        var jobsProcessed = 0

        fun isKeepAliveEnabled(context: Context): Boolean {
            return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_KEEP_ALIVE, false)
        }

        fun setKeepAliveEnabled(context: Context, enabled: Boolean) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_KEEP_ALIVE, enabled)
                .apply()
        }

        fun getServerUrl(context: Context): String {
            val saved = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_SERVER_URL, "") ?: ""
            return saved.ifEmpty { DEFAULT_SERVER_URL }
        }

        fun setServerUrl(context: Context, url: String) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_SERVER_URL, url.trim().trimEnd('/'))
                .apply()
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    @Volatile
    private var shouldRun = false

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        if (action == "STOP") {
            setKeepAliveEnabled(this, false)
            ServiceRestarterReceiver.cancelAll(this)
            stopSelf()
            return START_NOT_STICKY
        }

        setKeepAliveEnabled(this, true)
        ServiceRestarterReceiver.scheduleWatchdog(this)

        shouldRun = true
        isRunning = true
        lastPollStatus = "Starting..."
        jobsProcessed = 0

        val notification = buildNotification("Listening for cloud triggers...")
        startForeground(NOTIFICATION_ID, notification)

        acquireWakeLock()
        schedulePoll()

        Log.i(TAG, "Background polling service started (bulletproof mode)")
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        Log.w(TAG, "App swiped from Recents (onTaskRemoved) — scheduling auto-respawn")
        if (isKeepAliveEnabled(this)) {
            ServiceRestarterReceiver.scheduleRestart(this, delayMs = 1200L)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        shouldRun = false
        isRunning = false
        lastPollStatus = "Stopped"
        handler.removeCallbacksAndMessages(null)
        releaseWakeLock()
        if (isKeepAliveEnabled(this)) {
            Log.w(TAG, "Service destroyed while keepAlive=true — scheduling immediate respawn")
            ServiceRestarterReceiver.scheduleRestart(this, delayMs = 1500L)
        }
        Log.i(TAG, "Background polling service stopped")
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun schedulePoll() {
        if (!shouldRun) return
        // Random interval 8–14 seconds to look natural
        val intervalMs = 8000L + Random.nextLong(6001L)
        handler.postDelayed({ doPoll() }, intervalMs)
    }

    private fun doPoll() {
        if (!shouldRun) return

        Thread {
            try {
                val serverUrl = getServerUrl(this)
                if (serverUrl.isEmpty()) {
                    lastPollStatus = "No server URL configured"
                    updateNotification("⚠️ No server URL configured")
                    if (shouldRun) handler.post { schedulePoll() }
                    return@Thread
                }

                val pollUrl = "$serverUrl/api/wa?action=poll"
                val connection = URL(pollUrl).openConnection() as HttpURLConnection
                connection.requestMethod = "GET"
                connection.connectTimeout = 10_000
                connection.readTimeout = 10_000
                connection.setRequestProperty("Accept", "application/json")

                val responseCode = connection.responseCode
                if (responseCode != 200) {
                    lastPollStatus = "Server returned $responseCode"
                    updateNotification("⚠️ Server error: $responseCode")
                    if (shouldRun) handler.post { schedulePoll() }
                    return@Thread
                }

                val reader = BufferedReader(InputStreamReader(connection.inputStream))
                val body = reader.readText()
                reader.close()
                connection.disconnect()

                val json = JSONObject(body)
                if (json.isNull("job")) {
                    lastPollStatus = "Listening... (no pending jobs)"
                    updateNotification("✓ Listening for cloud triggers...")
                    if (shouldRun) handler.post { schedulePoll() }
                    return@Thread
                }

                val job = json.getJSONObject("job")
                val phone = job.getString("phone")
                val message = job.getString("message")
                val jobId = job.optString("id", "?")

                Log.i(TAG, "Received cloud job $jobId: phone=$phone")
                lastPollStatus = "Processing job $jobId for $phone..."
                updateNotification("📤 Sending to $phone...")

                // Random 4–7s search delay (human-like)
                val searchDelay = 4000L + Random.nextLong(3001L)
                Thread.sleep(searchDelay)

                // Launch WhatsApp from background
                handler.post {
                    launchWhatsApp(phone, message)
                }

                jobsProcessed++
                lastPollStatus = "Sent to $phone (job $jobId)"

                // Wait for WhatsApp to finish before polling again
                Thread.sleep(8000L)

            } catch (e: Exception) {
                Log.e(TAG, "Poll error", e)
                lastPollStatus = "Error: ${e.message}"
                updateNotification("⚠️ Error: ${e.message?.take(40)}")
            }

            if (shouldRun) handler.post { schedulePoll() }
        }.start()
    }

    private fun launchWhatsApp(phone: String, message: String) {
        try {
            // Set up automation state so AccessibilityService can click Send
            WhatsAppAutomationState.startJob(
                phone, message,
                autoReturn = false,  // Don't return to app — we're in background
                sendDelayMs = 2000L,
                returnDelayMs = 1500L
            )

            val waPackage = getWhatsAppPackage()
            if (waPackage == null) {
                WhatsAppAutomationState.markCompleted("WhatsApp not installed")
                lastPollStatus = "Error: WhatsApp not installed"
                return
            }

            val uri = Uri.parse("whatsapp://send?phone=$phone&text=${Uri.encode(message)}")
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                setPackage(waPackage)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_NO_HISTORY or
                        Intent.FLAG_ACTIVITY_CLEAR_TASK
                )
            }
            startActivity(intent)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to launch WhatsApp", e)
            WhatsAppAutomationState.markCompleted("Launch failed: ${e.message}")
            lastPollStatus = "Error launching WhatsApp"
        }
    }

    private fun getWhatsAppPackage(): String? {
        val candidates = listOf("com.whatsapp", "com.whatsapp.w4b")
        for (pkg in candidates) {
            try {
                packageManager.getPackageInfo(pkg, 0)
                return pkg
            } catch (_: Exception) {}
        }
        return null
    }

    // ── Notification helpers ──

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "WhatsApp Automate Background",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Persistent notification while listening for cloud triggers"
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        val stopIntent = Intent(this, BackgroundPollingService::class.java).apply {
            action = "STOP"
        }
        val stopPending = PendingIntent.getService(
            this, 0, stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val openIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val openPending = PendingIntent.getActivity(
            this, 1, openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("Automate WA")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentIntent(openPending)
            .setOngoing(true)
            .addAction(
                Notification.Action.Builder(
                    null, "Stop", stopPending
                ).build()
            )
            .build()
    }

    private fun updateNotification(text: String) {
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm.notify(NOTIFICATION_ID, buildNotification(text))
        } catch (_: Exception) {}
    }

    // ── Wake lock ──

    private fun acquireWakeLock() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "AutomateWA::BackgroundPoll"
            ).apply {
                acquire(24 * 60 * 60 * 1000L) // 24 hours max
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not acquire wake lock", e)
        }
    }

    private fun releaseWakeLock() {
        try {
            wakeLock?.let {
                if (it.isHeld) it.release()
            }
            wakeLock = null
        } catch (_: Exception) {}
    }
}
