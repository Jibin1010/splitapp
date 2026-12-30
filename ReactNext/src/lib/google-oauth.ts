'use client'

const OAUTH_STATE_KEY = 'splitledger_google_oauth_state'
const OAUTH_LINK_MODE_KEY = 'splitledger_google_oauth_link_mode'

export function buildGoogleOAuthRedirectUrl(clientId: string, state: string, redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: 'openid email profile',
    prompt: 'select_account',
    include_granted_scopes: 'true',
    state,
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
}

export function startGoogleOAuthRedirect(clientId: string, linkMode = false): void {
  if (typeof window === 'undefined') return
  const state =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  try {
    sessionStorage.setItem(OAUTH_STATE_KEY, state)
    sessionStorage.setItem(OAUTH_LINK_MODE_KEY, linkMode ? '1' : '0')
  } catch {
    // Non-fatal if sessionStorage is restricted
  }
  const redirectUri = `${window.location.origin}${window.location.pathname}`
  window.location.assign(buildGoogleOAuthRedirectUrl(clientId, state, redirectUri))
}

export interface ConsumedGoogleOAuthHash {
  accessToken?: string
  error?: string
  errorDescription?: string
  linkMode: boolean
}

export function consumeGoogleOAuthHash(): ConsumedGoogleOAuthHash | null {
  if (typeof window === 'undefined') return null
  const hash = window.location.hash
  if (!hash || (!hash.includes('access_token=') && !hash.includes('error='))) {
    return null
  }
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const accessToken = params.get('access_token') || undefined
  const error = params.get('error') || undefined
  const errorDescription = params.get('error_description') || undefined
  const returnedState = params.get('state') || ''

  let expectedState: string | null = null
  let linkMode = false
  try {
    expectedState = sessionStorage.getItem(OAUTH_STATE_KEY)
    linkMode = sessionStorage.getItem(OAUTH_LINK_MODE_KEY) === '1'
    sessionStorage.removeItem(OAUTH_STATE_KEY)
    sessionStorage.removeItem(OAUTH_LINK_MODE_KEY)
  } catch {
    // ignore storage errors
  }

  // Strip OAuth token from URL bar immediately
  const cleanUrl = `${window.location.pathname}${window.location.search}`
  window.history.replaceState(null, '', cleanUrl)

  if (expectedState && returnedState && expectedState !== returnedState) {
    return {
      error: 'state_mismatch',
      errorDescription: 'Google sign-in session check failed. Please try again.',
      linkMode,
    }
  }

  return { accessToken, error, errorDescription, linkMode }
}

/**
 * Checks whether Google's popup helper (`window.open`) can safely run.
 * Extensions or strict privacy browsers can overwrite/remove `window.open`,
 * causing GSI to throw `TypeError: d.open is not a function`.
 */
export function isPopupWindowAvailable(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return typeof window.open === 'function'
  } catch {
    return false
  }
}

export function isOpenFnError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || err || '').toLowerCase()
  return msg.includes('open is not a function') || msg.includes('d.open')
}
