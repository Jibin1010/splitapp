package com.example.automate

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Log
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

object WhatsAppLauncher {
    private const val TAG = "WhatsAppLauncher"
    private const val PREFS_NAME = "wa_automate_prefs"
    private const val KEY_FCM_TOKEN = "fcm_token"
    private const val KEY_FCM_REGISTERED = "fcm_registered"
    private const val KEY_LAST_FCM_AT = "last_fcm_at"

    fun getWhatsAppPackage(context: Context): String? {
        val candidates = listOf("com.whatsapp", "com.whatsapp.w4b")
        for (pkg in candidates) {
            try {
                context.packageManager.getPackageInfo(pkg, PackageManager.GET_ACTIVITIES)
                return pkg
            } catch (_: PackageManager.NameNotFoundException) {
                // Try next candidate
            }
        }
        return null
    }

    fun launchAndSend(
        context: Context,
        rawPhone: String,
        message: String,
        autoReturn: Boolean = true,
        sendDelayMs: Long = 2000L,
        returnDelayMs: Long = 2000L
    ): Boolean {
        val cleanPhone = rawPhone.replace(Regex("[^0-9]"), "")
        if (cleanPhone.isEmpty() || message.trim().isEmpty()) {
            Log.w(TAG, "Empty phone or message")
            return false
        }

        val waPackage = getWhatsAppPackage(context)
        if (waPackage == null) {
            Log.w(TAG, "WhatsApp is not installed")
            return false
        }

        WhatsAppAutomationState.startJob(
            cleanPhone,
            message,
            autoReturn,
            sendDelayMs,
            returnDelayMs
        )

        val uri = Uri.parse("whatsapp://send?phone=$cleanPhone&text=${Uri.encode(message)}")
        val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            setPackage(waPackage)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        return true
    }

    fun saveFcmToken(context: Context, token: String) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_FCM_TOKEN, token)
            .apply()
    }

    fun getSavedFcmToken(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_FCM_TOKEN, "") ?: ""
    }

    fun isFcmRegistered(context: Context): Boolean {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_FCM_REGISTERED, false)
    }

    fun setFcmRegistered(context: Context, registered: Boolean) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_FCM_REGISTERED, registered)
            .apply()
    }

    fun recordLastFcmJob(context: Context, summary: String) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_LAST_FCM_AT, summary)
            .apply()
    }

    fun getLastFcmJob(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_LAST_FCM_AT, "") ?: ""
    }

    fun registerTokenWithServer(context: Context, serverUrl: String, token: String): Pair<Boolean, String> {
        val cleanUrl = serverUrl.trim().trimEnd('/')
        if (cleanUrl.isEmpty() || token.isEmpty()) {
            return Pair(false, "Server URL or FCM token is empty")
        }
        return try {
            val url = URL("$cleanUrl/api/wa?action=register")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.connectTimeout = 10000
            conn.readTimeout = 10000
            conn.doOutput = true

            val payload = JSONObject().apply {
                put("action", "register")
                put("fcmToken", token)
                put("device", android.os.Build.MODEL ?: "Android")
            }
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }

            val code = conn.responseCode
            conn.disconnect()
            if (code in 200..299) {
                setFcmRegistered(context, true)
                Pair(true, "Registered (HTTP $code)")
            } else {
                setFcmRegistered(context, false)
                Pair(false, "HTTP $code")
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to register FCM token: ${e.message}")
            setFcmRegistered(context, false)
            Pair(false, e.message ?: "Network error")
        }
    }
}
