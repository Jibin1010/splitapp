package com.example.automate

import android.app.Application
import android.content.Context
import android.util.Log

/**
 * Global Application class that installs an UncaughtExceptionHandler so any
 * unhandled crash automatically schedules a service respawn via AlarmManager.
 */
class AutomateApplication : Application() {
    companion object {
        private const val TAG = "AutomateApp"
        private const val PREFS_NAME = "wa_automate_prefs"
        private const val KEY_CRASH_COUNT = "crash_count"
        private const val KEY_LAST_CRASH = "last_crash"

        fun getCrashCount(context: Context): Int {
            return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getInt(KEY_CRASH_COUNT, 0)
        }

        fun getLastCrash(context: Context): String {
            return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_LAST_CRASH, "") ?: ""
        }
    }

    override fun onCreate() {
        super.onCreate()
        val defaultHandler = Thread.getDefaultUncaughtExceptionHandler()

        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            Log.e(TAG, "Uncaught exception on ${thread.name}: ${throwable.message}", throwable)
            try {
                val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                val count = prefs.getInt(KEY_CRASH_COUNT, 0) + 1
                prefs.edit()
                    .putInt(KEY_CRASH_COUNT, count)
                    .putString(KEY_LAST_CRASH, "${throwable.javaClass.simpleName}: ${throwable.message}")
                    .commit() // synchronous commit before process exits

                if (BackgroundPollingService.isKeepAliveEnabled(this)) {
                    ServiceRestarterReceiver.scheduleRestart(this, delayMs = 2000L)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Error in crash handler: ${e.message}")
            }

            defaultHandler?.uncaughtException(thread, throwable)
        }
    }
}
