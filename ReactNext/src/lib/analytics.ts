'use client'

import posthog from 'posthog-js'

function isEnabled(): boolean {
  return (
    typeof window !== 'undefined' &&
    process.env.NODE_ENV !== 'test' &&
    Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim())
  )
}

export function trackEvent(event: string, properties?: Record<string, unknown>) {
  if (!isEnabled()) return
  try {
    posthog.capture(event, properties)
  } catch {
    // Non-blocking analytics
  }
}

export function identifyAnalyticsUser(
  distinctId: string,
  properties?: Record<string, unknown>
) {
  if (!isEnabled() || !distinctId) return
  try {
    posthog.identify(distinctId, properties)
  } catch {
    // Non-blocking analytics
  }
}

export function resetAnalyticsUser() {
  if (!isEnabled()) return
  try {
    posthog.reset()
  } catch {
    // Non-blocking analytics
  }
}
