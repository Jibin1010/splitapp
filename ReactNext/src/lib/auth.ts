import {
  clearTelegramLoginUnlocked,
  formatNameFromEmail,
  isEmailLikeName,
  isGmailEmail,
  markTelegramLoginUnlocked,
  pickBestDisplayName,
  validateGmailAddress,
  validateStrongPassword,
} from '@/lib/auth-validation'
import { identifyAnalyticsUser, resetAnalyticsUser, trackEvent } from '@/lib/analytics'

export interface VerificationEventSummary {
  eventId: string
  channel: string
  verificationAction: 'ACCOUNT_CREATION' | 'VERIFICATION'
  verificationCount: number
  verifiedTimestamp: string
  verifiedAt?: string
}

export interface VerificationStatsSummary {
  totalVerifications: number
  accountCreatedVerifiedAt: string | null
  lastVerifiedAt: string | null
  lastVerifiedTimestamp: string | null
  lastVerificationAction: 'ACCOUNT_CREATION' | 'VERIFICATION' | null
  recentEvents: VerificationEventSummary[]
}

export interface AuthUser {
  id: string
  name: string
  email: string
  photo?: string | null
  phone?: string | null
  hasGoogle?: boolean
  hasGmail?: boolean
  hasTelegram?: boolean
  telegramUserId?: number | null
  telegramUsername?: string | null
  token?: string | null
  createdAt: string
}

const AUTH_USER_KEY = 'splitledger.auth_user.v1'
export const SESSION_EXPIRED_STORAGE_KEY = 'splitledger.session_expired.v1'
export const SESSION_EXPIRED_EVENT = 'splitledger:session-expired'
export const SESSION_EXPIRED_MESSAGE =
  'Session expired. Please log in again — your previous session or account data is no longer in the database.'

function isBrowser(): boolean {
  return typeof window !== 'undefined'
}

export function clearClientSessionCookies(): void {
  if (typeof document === 'undefined') return
  try {
    document.cookie = 'cloud_session_active=; Max-Age=0; path=/'
  } catch {
    // ignore
  }
}

export function clearSessionExpiredNotice(): void {
  if (!isBrowser()) return
  try {
    window.sessionStorage?.removeItem(SESSION_EXPIRED_STORAGE_KEY)
  } catch {
    // ignore
  }
}

export function hasSessionExpiredNotice(): boolean {
  if (!isBrowser()) return false
  try {
    return window.sessionStorage?.getItem(SESSION_EXPIRED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function consumeSessionExpiredNotice(): boolean {
  const had = hasSessionExpiredNotice()
  if (had) clearSessionExpiredNotice()
  return had
}

export function handleSessionExpired(options?: { keepNotice?: boolean }): void {
  saveStoredUser(null)
  clearTelegramLoginUnlocked()
  clearClientSessionCookies()
  if (!isBrowser()) return
  try {
    window.localStorage.removeItem('splitledger.active_person.v1')
    if (options?.keepNotice !== false) {
      window.sessionStorage?.setItem(SESSION_EXPIRED_STORAGE_KEY, '1')
    } else {
      clearSessionExpiredNotice()
    }
    window.dispatchEvent(
      new CustomEvent(SESSION_EXPIRED_EVENT, { detail: { message: SESSION_EXPIRED_MESSAGE } })
    )
  } catch {
    // ignore
  }
}

export function getStoredUser(): AuthUser | null {
  if (!isBrowser()) return null
  try {
    const raw = window.localStorage.getItem(AUTH_USER_KEY)
    if (!raw) return null
    return JSON.parse(raw) as AuthUser
  } catch {
    return null
  }
}

export function saveStoredUser(user: AuthUser | null): void {
  if (!isBrowser()) return
  try {
    if (user) {
      window.localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user))
      if (user.phone || user.hasTelegram) {
        markTelegramLoginUnlocked()
      }
    } else {
      window.localStorage.removeItem(AUTH_USER_KEY)
    }
    window.dispatchEvent(new CustomEvent('splitledger:user-updated', { detail: user }))
  } catch {
    // ignore
  }
}

export async function updateCloudDisplayName(
  displayName: string
): Promise<{ success: boolean; displayName?: string; error?: string }> {
  const cleanName = displayName.trim().slice(0, 80)
  if (cleanName.length < 2) {
    return { success: false, error: 'Please enter a name with at least 2 characters.' }
  }

  try {
    const res = await fetch('/api/cloud-auth/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: cleanName }),
    })
    const data = await res.json()
    if (!res.ok || !data.success) {
      return { success: false, error: data?.error || 'Failed to update profile name.' }
    }

    const current = getStoredUser()
    if (current) {
      saveStoredUser({ ...current, name: cleanName })
    }
    return { success: true, displayName: cleanName }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error while updating profile.' }
  }
}

/**
 * Authenticates user strictly via Supabase cloud authentication endpoint.
 * Enforces valid Gmail (@gmail.com) and quality password; never auto-creates weak accounts.
 */
export async function loginWithCredentials(
  identifier: string,
  password: string
): Promise<{ success: boolean; user?: AuthUser; code?: string; error?: string }> {
  const gmailCheck = validateGmailAddress(identifier)
  if (!gmailCheck.valid || !gmailCheck.normalizedEmail) {
    return {
      success: false,
      code: 'INVALID_GMAIL',
      error: gmailCheck.error || 'Please sign in with a valid @gmail.com address.',
    }
  }
  const cleanEmail = gmailCheck.normalizedEmail

  const passwordCheck = validateStrongPassword(password, { email: cleanEmail })
  if (!passwordCheck.valid) {
    return {
      success: false,
      code: 'WEAK_PASSWORD',
      error:
        passwordCheck.error ||
        'Password must be 8+ characters with uppercase, lowercase, number, symbol, and no weak patterns.',
    }
  }

  try {
    const res = await fetch('/api/cloud-auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: cleanEmail, password }),
    })

    const data = await res.json()
    if (res.ok && data.success && data.user) {
      const resolvedEmail = data.user.email || cleanEmail
      const resolvedName =
        pickBestDisplayName(
          data.user.name,
          data.unified?.profile?.displayName,
          formatNameFromEmail(resolvedEmail)
        ) || 'User'
      const authUser: AuthUser = {
        id: data.user.id,
        name: resolvedName,
        email: resolvedEmail,
        photo: data.user.avatarUrl || null,
        phone: data.unified?.phone?.e164Phone || data.unified?.whatsappPhone || data.user.phone || null,
        hasGoogle: Boolean(data.hasGoogle ?? data.user.hasGoogle ?? data.unified?.google?.email),
        hasGmail: Boolean(data.hasGmail ?? data.user.hasGmail ?? isGmailEmail(resolvedEmail)),
        hasTelegram: Boolean(data.hasTelegram ?? data.user.hasTelegram ?? data.unified?.telegram?.telegramUserId),
        telegramUserId: data.unified?.telegram?.telegramUserId ?? data.user.telegramUserId ?? null,
        telegramUsername: data.unified?.telegram?.telegramUsername ?? data.user.telegramUsername ?? null,
        token: data.sessionToken || null,
        createdAt: new Date().toISOString(),
      }
      saveStoredUser(authUser)
      return { success: true, user: authUser }
    }

    return {
      success: false,
      code: data?.code,
      error: data?.error || 'Invalid credentials. Please verify your Gmail and password.',
    }
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Unable to reach authentication service. Please try again.',
    }
  }
}

/**
 * Registers user in Supabase 5NF cloud database with strict Gmail + strong password rules.
 */
export async function registerWithCredentials(
  name: string,
  email: string,
  password: string
): Promise<{ success: boolean; user?: AuthUser; code?: string; error?: string }> {
  const cleanName = name.trim()

  if (!cleanName || cleanName.length < 2 || !/[a-zA-Z]/.test(cleanName) || isEmailLikeName(cleanName)) {
    return {
      success: false,
      code: 'INVALID_NAME',
      error: 'Please enter your full name (at least 2 letters, not an email address).',
    }
  }

  const gmailCheck = validateGmailAddress(email)
  if (!gmailCheck.valid || !gmailCheck.normalizedEmail) {
    return {
      success: false,
      code: 'INVALID_GMAIL',
      error: gmailCheck.error || 'Please enter a valid @gmail.com address.',
    }
  }
  const cleanEmail = gmailCheck.normalizedEmail

  const passwordCheck = validateStrongPassword(password, {
    email: cleanEmail,
    name: cleanName,
  })
  if (!passwordCheck.valid) {
    return {
      success: false,
      code: 'WEAK_PASSWORD',
      error: passwordCheck.error || 'Please choose a stronger password.',
    }
  }

  try {
    const res = await fetch('/api/cloud-auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: cleanEmail.split('@')[0],
        email: cleanEmail,
        password,
        displayName: cleanName,
      }),
    })

    const data = await res.json()
    if (res.ok && data.success && data.user) {
      const resolvedEmail = data.user.email || cleanEmail
      const resolvedName =
        pickBestDisplayName(
          data.user.name,
          data.unified?.profile?.displayName,
          formatNameFromEmail(resolvedEmail)
        ) || 'User'
      const authUser: AuthUser = {
        id: data.user.id,
        name: resolvedName,
        email: resolvedEmail,
        photo: null,
        phone: data.unified?.phone?.e164Phone || data.unified?.whatsappPhone || data.user.phone || null,
        hasGoogle: Boolean(data.hasGoogle ?? data.user.hasGoogle ?? data.unified?.google?.email),
        hasGmail: Boolean(data.hasGmail ?? data.user.hasGmail ?? isGmailEmail(resolvedEmail)),
        hasTelegram: Boolean(data.hasTelegram ?? data.user.hasTelegram ?? data.unified?.telegram?.telegramUserId),
        telegramUserId: data.unified?.telegram?.telegramUserId ?? data.user.telegramUserId ?? null,
        telegramUsername: data.unified?.telegram?.telegramUsername ?? data.user.telegramUsername ?? null,
        token: data.sessionToken || null,
        createdAt: new Date().toISOString(),
      }
      saveStoredUser(authUser)
      return { success: true, user: authUser }
    } else {
      return { success: false, code: data?.code, error: data.error || 'Registration failed' }
    }
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error occurred during registration.' }
  }
}

/**
 * Syncs Google OAuth user into Supabase 5NF cloud database.
 */
export async function syncGoogleUserToCloud(params: {
  accessToken?: string
  idToken?: string
  profile?: any
  linkMode?: boolean
  confirmMerge?: boolean
}): Promise<{
  success: boolean
  user?: AuthUser
  verification?: { action: 'ACCOUNT_CREATION' | 'VERIFICATION'; count: number; timestamp: string } | null
  error?: string
  code?: string
  duplicateEmail?: string
}> {
  try {
    const res = await fetch('/api/cloud-auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })

    const data = await res.json()
    if (res.ok && data.success && data.user) {
      const resolvedEmail = data.user.email || data.unified?.google?.email || ''
      const resolvedName =
        pickBestDisplayName(
          data.user.name,
          data.unified?.profile?.displayName,
          formatNameFromEmail(resolvedEmail)
        ) || 'Google User'
      const authUser: AuthUser = {
        id: data.user.id,
        name: resolvedName,
        email: resolvedEmail,
        photo: data.user.avatarUrl || null,
        phone: data.unified?.phone?.e164Phone || data.unified?.whatsappPhone || data.user.phone || null,
        hasGoogle: Boolean(data.hasGoogle ?? data.user.hasGoogle ?? true),
        hasGmail: Boolean(data.hasGmail ?? data.user.hasGmail ?? isGmailEmail(data.user.email)),
        hasTelegram: Boolean(data.hasTelegram ?? data.user.hasTelegram ?? data.unified?.telegram?.telegramUserId),
        telegramUserId: data.unified?.telegram?.telegramUserId ?? data.user.telegramUserId ?? null,
        telegramUsername: data.unified?.telegram?.telegramUsername ?? data.user.telegramUsername ?? null,
        token: data.sessionToken || null,
        createdAt: new Date().toISOString(),
      }
      saveStoredUser(authUser)
      identifyAnalyticsUser(authUser.id, {
        hasGoogle: authUser.hasGoogle,
        hasPhone: Boolean(authUser.phone),
      })
      trackEvent('user_signed_in', { provider: 'google' })
      return { success: true, user: authUser, verification: data.verification || null }
    }
    return {
      success: false,
      error: data.error || 'Failed to authenticate with cloud.',
      code: data.code,
      duplicateEmail: data.duplicateEmail,
    }
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error connecting to cloud.' }
  }
}

export async function logout(): Promise<void> {
  resetAnalyticsUser()
  clearSessionExpiredNotice()
  saveStoredUser(null)
  clearClientSessionCookies()
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('splitledger.draft.v1')
      window.localStorage.removeItem('splitledger.active_person.v1')
    }
    await fetch('/api/cloud-auth/session', { method: 'POST', credentials: 'include' })
  } catch {
    // ignore
  }
}

/**
 * Explicitly links a verified phone number to the current user's 5NF cloud identity.
 */
export async function linkPhoneToCloud(
  phone: string,
  challengeId: string
): Promise<{ success: boolean; linked?: any; unified?: any; error?: string; code?: string }> {
  try {
    const res = await fetch('/api/cloud-auth/link-phone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, challengeId }),
    })
    const data = await res.json()
    return data
  } catch (err: any) {
    return { success: false, error: err.message || 'Failed to link phone' }
  }
}

/**
 * Retrieves the comprehensive 5NF unified profile for the currently logged in user.
 */
export async function getUnifiedProfile(): Promise<{
  authenticated: boolean
  status?: number
  sessionExpired?: boolean
  code?: string
  networkError?: boolean
  user?: any
  phone?: string | null
  hasGoogle?: boolean
  hasGmail?: boolean
  hasPhone?: boolean
  hasTelegram?: boolean
  telegram?: { telegramUserId?: number; telegramUsername?: string | null } | null
  unified?: any
  verificationStats?: VerificationStatsSummary | null
  error?: string
}> {
  try {
    const res = await fetch('/api/cloud-auth/me')
    const data = await res.json().catch(() => ({}))
    const networkError = res.status >= 500
    return {
      authenticated: Boolean(data?.authenticated),
      ...data,
      status: res.status,
      networkError,
    }
  } catch (err: any) {
    return { authenticated: false, networkError: true, error: err?.message }
  }
}

/**
 * Removes the attached phone number from the active user's account.
 */
export async function unlinkPhoneFromAccount(): Promise<{
  success: boolean
  error?: string
  unlinkedPhone?: string
}> {
  try {
    const res = await fetch('/api/cloud-auth/link-phone', {
      method: 'DELETE',
    })
    const data = await res.json()
    if (res.ok && data.success) {
      clearTelegramLoginUnlocked()
      const current = getStoredUser()
      if (current) {
        current.phone = null
        current.hasTelegram = false
        current.telegramUserId = null
        current.telegramUsername = null
        saveStoredUser(current)
      }
      return { success: true, unlinkedPhone: data.unlinkedPhone }
    }
    return { success: false, error: data.error || 'Failed to remove phone number' }
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' }
  }
}
