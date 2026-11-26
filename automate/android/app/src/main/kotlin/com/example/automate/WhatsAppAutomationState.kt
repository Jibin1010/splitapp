package com.example.automate

object WhatsAppAutomationState {
    @Volatile
    var isPending: Boolean = false

    @Volatile
    var targetNumber: String = ""

    @Volatile
    var targetMessage: String = ""

    @Volatile
    var autoReturnToApp: Boolean = true

    @Volatile
    var sendDelayMs: Long = 2500L

    @Volatile
    var returnDelayMs: Long = 2000L

    @Volatile
    var lastStatus: String = "Idle"

    @Volatile
    var startedAtMs: Long = 0L

    @Volatile
    var lastUpdatedAtMs: Long = 0L

    private const val TIMEOUT_MS = 35_000L

    fun startJob(
        phone: String,
        message: String,
        autoReturn: Boolean,
        sendDelayMs: Long = 2500L,
        returnDelayMs: Long = 2000L
    ) {
        targetNumber = phone
        targetMessage = message
        autoReturnToApp = autoReturn
        this.sendDelayMs = sendDelayMs.coerceIn(500L, 10_000L)
        this.returnDelayMs = returnDelayMs.coerceIn(500L, 10_000L)
        startedAtMs = System.currentTimeMillis()
        lastUpdatedAtMs = startedAtMs
        lastStatus = "Opening WhatsApp for $phone..."
        isPending = true
    }

    fun updateStatus(status: String) {
        lastStatus = status
        lastUpdatedAtMs = System.currentTimeMillis()
    }

    fun markCompleted(status: String) {
        isPending = false
        lastStatus = status
        lastUpdatedAtMs = System.currentTimeMillis()
    }

    fun isExpired(): Boolean {
        if (!isPending) return false
        return System.currentTimeMillis() - startedAtMs > TIMEOUT_MS
    }
}
