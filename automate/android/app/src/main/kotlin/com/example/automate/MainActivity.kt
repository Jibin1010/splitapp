package com.example.automate

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    companion object {
        private const val CHANNEL = "com.example.automate/whatsapp"
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {

                    // ── Existing methods ──

                    "isAccessibilityEnabled" -> {
                        result.success(WhatsAppAccessibilityService.isEnabled(this))
                    }

                    "openAccessibilitySettings" -> {
                        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(intent)
                        result.success(true)
                    }

                    "isWhatsAppInstalled" -> {
                        result.success(getWhatsAppPackage() != null)
                    }

                    "sendMessage" -> {
                        val rawPhone = call.argument<String>("phone") ?: ""
                        val message = call.argument<String>("message") ?: ""
                        val autoReturn = call.argument<Boolean>("autoReturn") ?: true
                        val sendDelayMs = (call.argument<Number>("sendDelayMs")?.toLong()) ?: 2500L
                        val returnDelayMs = (call.argument<Number>("returnDelayMs")?.toLong()) ?: 2000L

                        val cleanPhone = rawPhone.replace(Regex("[^0-9]"), "")
                        if (cleanPhone.isEmpty()) {
                            result.error("INVALID_PHONE", "Phone number is empty or invalid", null)
                            return@setMethodCallHandler
                        }
                        if (message.trim().isEmpty()) {
                            result.error("INVALID_MESSAGE", "Message cannot be empty", null)
                            return@setMethodCallHandler
                        }

                        val waPackage = getWhatsAppPackage()
                        if (waPackage == null) {
                            result.error("WHATSAPP_NOT_INSTALLED", "WhatsApp is not installed on this device", null)
                            return@setMethodCallHandler
                        }

                        WhatsAppAutomationState.startJob(
                            cleanPhone,
                            message,
                            autoReturn,
                            sendDelayMs,
                            returnDelayMs
                        )

                        val uri = Uri.parse(
                            "whatsapp://send?phone=$cleanPhone&text=${Uri.encode(message)}"
                        )
                        val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                            setPackage(waPackage)
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(intent)

                        result.success(
                            mapOf(
                                "started" to true,
                                "phone" to cleanPhone,
                                "package" to waPackage
                            )
                        )
                    }

                    "getLastStatus" -> {
                        result.success(
                            mapOf(
                                "isPending" to WhatsAppAutomationState.isPending,
                                "status" to WhatsAppAutomationState.lastStatus,
                                "targetNumber" to WhatsAppAutomationState.targetNumber,
                                "updatedAtMs" to WhatsAppAutomationState.lastUpdatedAtMs
                            )
                        )
                    }

                    // ── Background service methods ──

                    "isBackgroundServiceRunning" -> {
                        result.success(BackgroundPollingService.isRunning)
                    }

                    "getBackgroundServiceStatus" -> {
                        result.success(
                            mapOf(
                                "running" to BackgroundPollingService.isRunning,
                                "lastPollStatus" to BackgroundPollingService.lastPollStatus,
                                "jobsProcessed" to BackgroundPollingService.jobsProcessed
                            )
                        )
                    }

                    "startBackgroundService" -> {
                        val serverUrl = call.argument<String>("serverUrl") ?: ""
                        if (serverUrl.isEmpty()) {
                            result.error("NO_URL", "Server URL is required", null)
                            return@setMethodCallHandler
                        }
                        BackgroundPollingService.setServerUrl(this, serverUrl)
                        val intent = Intent(this, BackgroundPollingService::class.java)
                        startForegroundService(intent)
                        result.success(true)
                    }

                    "stopBackgroundService" -> {
                        val intent = Intent(this, BackgroundPollingService::class.java).apply {
                            action = "STOP"
                        }
                        startService(intent)
                        result.success(true)
                    }

                    "getServerUrl" -> {
                        result.success(BackgroundPollingService.getServerUrl(this))
                    }

                    "setServerUrl" -> {
                        val url = call.argument<String>("url") ?: ""
                        BackgroundPollingService.setServerUrl(this, url)
                        result.success(true)
                    }

                    // ── Permission checks ──

                    "hasOverlayPermission" -> {
                        result.success(Settings.canDrawOverlays(this))
                    }

                    "requestOverlayPermission" -> {
                        val intent = Intent(
                            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:$packageName")
                        ).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(intent)
                        result.success(true)
                    }

                    "isBatteryOptimizationIgnored" -> {
                        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                        result.success(pm.isIgnoringBatteryOptimizations(packageName))
                    }

                    "requestBatteryOptimizationExemption" -> {
                        val intent = Intent(
                            Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                            Uri.parse("package:$packageName")
                        )
                        startActivity(intent)
                        result.success(true)
                    }

                    "getAllPermissionStatus" -> {
                        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                        result.success(
                            mapOf(
                                "accessibility" to WhatsAppAccessibilityService.isEnabled(this),
                                "overlay" to Settings.canDrawOverlays(this),
                                "batteryOptimizationIgnored" to pm.isIgnoringBatteryOptimizations(packageName),
                                "whatsAppInstalled" to (getWhatsAppPackage() != null)
                            )
                        )
                    }

                    // ── FCM Push methods ──

                    "getFcmStatus" -> {
                        val isConfigured = FirebaseApp.getApps(this).isNotEmpty()
                        if (!isConfigured) {
                            result.success(
                                mapOf(
                                    "configured" to false,
                                    "token" to "",
                                    "registered" to false,
                                    "lastFcmJob" to WhatsAppLauncher.getLastFcmJob(this)
                                )
                            )
                            return@setMethodCallHandler
                        }

                        FirebaseMessaging.getInstance().token
                            .addOnSuccessListener { token ->
                                WhatsAppLauncher.saveFcmToken(this, token)
                                result.success(
                                    mapOf(
                                        "configured" to true,
                                        "token" to token,
                                        "registered" to WhatsAppLauncher.isFcmRegistered(this),
                                        "lastFcmJob" to WhatsAppLauncher.getLastFcmJob(this)
                                    )
                                )
                            }
                            .addOnFailureListener { err ->
                                result.success(
                                    mapOf(
                                        "configured" to false,
                                        "token" to WhatsAppLauncher.getSavedFcmToken(this),
                                        "registered" to false,
                                        "error" to (err.message ?: "Token error"),
                                        "lastFcmJob" to WhatsAppLauncher.getLastFcmJob(this)
                                    )
                                )
                            }
                    }

                    "registerFcmWithServer" -> {
                        val serverUrl = call.argument<String>("serverUrl") ?: ""
                        if (serverUrl.isEmpty()) {
                            result.error("NO_URL", "Server URL is required", null)
                            return@setMethodCallHandler
                        }
                        BackgroundPollingService.setServerUrl(this, serverUrl)

                        if (FirebaseApp.getApps(this).isEmpty()) {
                            result.error("NO_FIREBASE", "Add google-services.json to android/app/ first", null)
                            return@setMethodCallHandler
                        }

                        FirebaseMessaging.getInstance().token
                            .addOnSuccessListener { token ->
                                WhatsAppLauncher.saveFcmToken(this, token)
                                Thread {
                                    val (ok, detail) = WhatsAppLauncher.registerTokenWithServer(this, serverUrl, token)
                                    runOnUiThread {
                                        result.success(
                                            mapOf(
                                                "ok" to ok,
                                                "token" to token,
                                                "detail" to detail
                                            )
                                        )
                                    }
                                }.start()
                            }
                            .addOnFailureListener { err ->
                                result.error("FCM_TOKEN_ERROR", err.message ?: "Failed to get FCM token", null)
                            }
                    }

                    else -> result.notImplemented()
                }
            }
    }

    private fun getWhatsAppPackage(): String? {
        val candidates = listOf("com.whatsapp", "com.whatsapp.w4b")
        for (pkg in candidates) {
            try {
                packageManager.getPackageInfo(pkg, PackageManager.GET_ACTIVITIES)
                return pkg
            } catch (_: PackageManager.NameNotFoundException) {
                // Try next candidate
            }
        }
        return null
    }
}
