import posthog from 'posthog-js'

const posthogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim()
const posthogUiHost = (
  process.env.NEXT_PUBLIC_POSTHOG_UI_HOST ||
  (process.env.NEXT_PUBLIC_POSTHOG_HOST?.includes('eu.i.posthog.com')
    ? 'https://eu.posthog.com'
    : 'https://us.posthog.com')
).trim()

if (typeof window !== 'undefined' && posthogKey && process.env.NODE_ENV !== 'test') {
  posthog.init(posthogKey, {
    api_host: '/ingest',
    ui_host: posthogUiHost,
    capture_pageview: 'history_change',
    capture_pageleave: true,
    autocapture: true,
    capture_exceptions: true,
    person_profiles: 'identified_only',
    mask_all_text: true,
    mask_all_element_attributes: false,
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: '.ph-no-capture, input, textarea, [data-ph-mask]',
    },
  })
}
