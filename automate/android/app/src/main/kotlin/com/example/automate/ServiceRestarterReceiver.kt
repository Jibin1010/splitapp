package com.example.automate

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.util.Log

/**
 * Bulletproof BroadcastReceiver that revives BackgroundPollingService after:
 * - Task swipe-away (onTaskRemoved)
 * - Unhandled crash (AutomateApplication)
 * - Low Memory Killer silent termination (2-min AlarmManager watchdog)
 * - Device reboot (BOOT_COMPLETED / QUICKBOOT_POWERON)
 * - App update (MY_PACKAGE_REPLACED)
 */
class ServiceRestarterReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "ServiceRestarter"
        const val ACTION_RESTART_SERVICE = "com.example.automate.RESTART_SERVICE"
        const val ACTION_WATCHDOG_CHECK = "com.example.automate.WATCHDOG_CHECK"
        private const val REQUEST_CODE_RESTART = 2001
        private const val REQUEST_CODE_WATCHDOG = 2002
        private const val WATCHDOG_INTERVAL_MS = 2 * 60 * 1000L

        fun scheduleRestart(context: Context, delayMs: Long = 1500L) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(context, ServiceRestarterReceiver::class.java).apply {
                action = ACTION_RESTART_SERVICE
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val pi = PendingIntent.getBroadcast(context, REQUEST_CODE_RESTART, intent, flags)
            val triggerAt = SystemClock.elapsedRealtime() + delayMs

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } else {
                    am.setExact(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                }
            } catch (_: SecurityException) {
                am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
            }
            Log.i(TAG, "Scheduled service restart in ${delayMs}ms")
        }

        fun scheduleWatchdog(context: Context) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(context, ServiceRestarterReceiver::class.java).apply {
                action = ACTION_WATCHDOG_CHECK
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val pi = PendingIntent.getBroadcast(context, REQUEST_CODE_WATCHDOG, intent, flags)
            val triggerAt = SystemClock.elapsedRealtime() + WATCHDOG_INTERVAL_MS

            am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
        }

        fun cancelAll(context: Context) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val flags = PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            PendingIntent.getBroadcast(
                context,
                REQUEST_CODE_RESTART,
                Intent(context, ServiceRestarterReceiver::class.java).apply { action = ACTION_RESTART_SERVICE },
                flags
            )?.let { am.cancel(it) }

            PendingIntent.getBroadcast(
                context,
                REQUEST_CODE_WATCHDOG,
                Intent(context, ServiceRestarterReceiver::class.java).apply { action = ACTION_WATCHDOG_CHECK },
                flags
            )?.let { am.cancel(it) }
        }

        fun ensureServiceRunning(context: Context) {
            if (!BackgroundPollingService.isKeepAliveEnabled(context)) return
            val serverUrl = BackgroundPollingService.getServerUrl(context)
            if (serverUrl.isEmpty()) return

            if (!BackgroundPollingService.isRunning) {
                Log.i(TAG, "Reviving BackgroundPollingService...")
                try {
                    val svcIntent = Intent(context, BackgroundPollingService::class.java)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        context.startForegroundService(svcIntent)
                    } else {
                        context.startService(svcIntent)
                    }
                } catch (e: Exception) {
                    Log.e(TAG, "Failed to start service directly, scheduling retry: ${e.message}")
                    scheduleRestart(context, 3000L)
                }
            }
            scheduleWatchdog(context)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        Log.i(TAG, "Received action: $action")
        when (action) {
            ACTION_RESTART_SERVICE,
            ACTION_WATCHDOG_CHECK,
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_LOCKED_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            "android.intent.action.QUICKBOOT_POWERON" -> {
                ensureServiceRunning(context)
            }
        }
    }
}
