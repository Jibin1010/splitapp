export interface GmailValidationResult {
  valid: boolean
  normalizedEmail?: string
  error?: string
}

export interface PasswordChecks {
  minLength: boolean
  maxLength: boolean
  noSpaces: boolean
  hasUpper: boolean
  hasLower: boolean
  hasNumber: boolean
  hasSpecial: boolean
  noCommonPattern: boolean
  noPersonalInfo: boolean
}

export interface PasswordEvaluation {
  valid: boolean
  score: 0 | 1 | 2 | 3 | 4
  label: 'Too Weak' | 'Weak' | 'Fair' | 'Good' | 'Strong'
  checks: PasswordChecks
  error?: string
}

const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com'])

const PLACEHOLDER_LOCAL_RE =
  /^(test|testing|fake|dummy|temp|temporary|asdf|qwerty|example|admin|sample|placeholder|none|null|abcd|abc|xyz|unknown)[0-9]*$/

const WEAK_PASSWORD_PATTERNS = [
  '1234',
  '2345',
  '3456',
  '4567',
  '5678',
  '6789',
  '0123',
  '9876',
  '8765',
  '7654',
  '6543',
  '5432',
  '4321',
  '3210',
  '0000',
  '1111',
  '2222',
  '3333',
  '4444',
  '5555',
  '6666',
  '7777',
  '8888',
  '9999',
  'abcd',
  'bcde',
  'qwerty',
  'asdf',
  'zxcv',
  'password',
  'passw0rd',
  'admin',
  'letmein',
  'welcome',
  'iloveyou',
  'splitapp',
  'splitledger',
]

export const TELEGRAM_UNLOCKED_KEY = 'splitledger.telegram_unlocked.v1'

const GENERIC_DISPLAY_NAMES = new Set(['user', 'you', 'guest', 'guest user'])

export function isEmailLikeName(value: string | null | undefined, email?: string | null): boolean {
  if (!value || typeof value !== 'string') return false
  const clean = value.trim().toLowerCase()
  if (!clean) return false
  if (email && clean === email.trim().toLowerCase()) return true
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)
}

export function isPlaceholderDisplayName(
  value: string | null | undefined,
  email?: string | null
): boolean {
  if (!value || typeof value !== 'string') return true
  const clean = value.trim()
  if (!clean) return true
  const lower = clean.toLowerCase()
  if (GENERIC_DISPLAY_NAMES.has(lower)) return true
  if (/^User\s+\d{4}$/i.test(clean)) return true
  if (/^enc:v\d+:/i.test(clean)) return true
  if (isEmailLikeName(clean, email)) return true
  return false
}

export function formatNameFromEmail(email: string | null | undefined): string {
  if (!email || typeof email !== 'string') return ''
  const cleanEmail = email.trim().toLowerCase()
  const atIdx = cleanEmail.indexOf('@')
  const rawLocal = atIdx > 0 ? cleanEmail.slice(0, atIdx) : cleanEmail
  const baseLocal = rawLocal.split('+')[0] || ''
  const tokens = baseLocal
    .split(/[._-]+/)
    .map((t) => t.trim())
    .filter((t) => /[a-z]/i.test(t))
  if (tokens.length === 0) return ''
  return tokens
    .map((t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase())
    .join(' ')
    .slice(0, 80)
}

export function hasRealGoogleNameClaim(params: {
  name?: string | null
  givenName?: string | null
  familyName?: string | null
  email?: string | null
}): boolean {
  const combined = [params.givenName, params.familyName]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .map((part) => part.trim())
    .join(' ')

  return [params.name, combined, params.givenName].some(
    (candidate) =>
      typeof candidate === 'string' && !isPlaceholderDisplayName(candidate, params.email)
  )
}

export function resolveGoogleProfileName(params: {
  name?: string | null
  givenName?: string | null
  familyName?: string | null
  email?: string | null
}): string {
  const email = params.email || null
  const combined = [params.givenName, params.familyName]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .map((part) => part.trim())
    .join(' ')

  for (const candidate of [params.name, combined, params.givenName]) {
    if (typeof candidate !== 'string') continue
    const trimmed = candidate.trim()
    if (!isPlaceholderDisplayName(trimmed, email)) {
      return trimmed.slice(0, 80)
    }
  }

  return formatNameFromEmail(email) || 'Google User'
}

export function pickBestDisplayName(
  ...candidates: Array<string | null | undefined>
): string {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    const trimmed = candidate.trim()
    if (!isPlaceholderDisplayName(trimmed)) {
      return trimmed.slice(0, 80)
    }
  }
  return ''
}

export function isGmailEmail(email: string | null | undefined): boolean {
  if (!email || typeof email !== 'string') return false
  const clean = email.trim().toLowerCase()
  const atIdx = clean.indexOf('@')
  if (atIdx <= 0) return false
  const domain = clean.slice(atIdx + 1)
  return GMAIL_DOMAINS.has(domain)
}

export function normalizeGmailAddress(raw: string): string {
  return String(raw || '').trim().toLowerCase()
}

export function validateGmailAddress(raw: string): GmailValidationResult {
  const clean = normalizeGmailAddress(raw)

  if (!clean) {
    return { valid: false, error: 'Please enter your Gmail address.' }
  }

  if (/\s/.test(clean) || clean.length > 254) {
    return { valid: false, error: 'Please enter a valid Gmail address without spaces.' }
  }

  const parts = clean.split('@')
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, error: 'Enter a valid Gmail address (e.g. yourname@gmail.com).' }
  }

  const [localPart, domain] = parts

  if (!GMAIL_DOMAINS.has(domain)) {
    return {
      valid: false,
      error: 'Only valid @gmail.com (or @googlemail.com) addresses are accepted here, or use Continue with Google.',
    }
  }

  if (localPart.length > 64) {
    return { valid: false, error: 'Gmail username is too long.' }
  }

  const plusParts = localPart.split('+')
  if (plusParts.length > 2) {
    return { valid: false, error: 'Gmail address contains an invalid "+" alias.' }
  }

  const baseLocal = plusParts[0]
  const plusTag = plusParts[1]

  if (
    !baseLocal ||
    baseLocal.startsWith('.') ||
    baseLocal.endsWith('.') ||
    baseLocal.includes('..') ||
    !/^[a-z0-9.]+$/.test(baseLocal)
  ) {
    return {
      valid: false,
      error: 'Gmail usernames may only contain letters, numbers, and single periods (e.g. alex.sharma@gmail.com).',
    }
  }

  if (plusTag !== undefined && (!plusTag || !/^[a-z0-9._-]+$/.test(plusTag))) {
    return { valid: false, error: 'Gmail "+alias" tag is invalid.' }
  }

  const dotlessBase = baseLocal.replace(/\./g, '')
  if (dotlessBase.length < 4 || dotlessBase.length > 30) {
    return {
      valid: false,
      error: 'Please enter a real Gmail address (username must be 4–30 characters before @gmail.com).',
    }
  }

  const letterCount = (dotlessBase.match(/[a-z]/g) || []).length
  if (letterCount < 2) {
    return {
      valid: false,
      error: 'Please enter a real personal Gmail address (numeric-only IDs like 1234@gmail.com are not allowed).',
    }
  }

  if (PLACEHOLDER_LOCAL_RE.test(dotlessBase)) {
    return {
      valid: false,
      error: 'Please use your real Gmail address rather than a placeholder like test@gmail.com or fake@gmail.com.',
    }
  }

  return { valid: true, normalizedEmail: clean }
}

export function evaluatePasswordStrength(
  password: string,
  context?: { email?: string | null; name?: string | null }
): PasswordEvaluation {
  const pwd = typeof password === 'string' ? password : ''
  const lowerPwd = pwd.toLowerCase()

  const minLength = pwd.length >= 8
  const maxLength = pwd.length <= 128
  const noSpaces = !/\s/.test(pwd)
  const hasUpper = /[A-Z]/.test(pwd)
  const hasLower = /[a-z]/.test(pwd)
  const hasNumber = /[0-9]/.test(pwd)
  const hasSpecial = /[^A-Za-z0-9\s]/.test(pwd)
  const hasRepeatedRun = /(.)\1{3,}/.test(pwd)
  const hasWeakPattern = WEAK_PASSWORD_PATTERNS.some((pat) => lowerPwd.includes(pat))
  const noCommonPattern = !hasRepeatedRun && !hasWeakPattern

  let noPersonalInfo = true
  if (pwd.length > 0 && context) {
    const emailBase = context.email
      ? context.email.trim().toLowerCase().split('@')[0]?.split('+')[0]?.replace(/\./g, '')
      : ''
    if (emailBase && emailBase.length >= 4 && lowerPwd.includes(emailBase)) {
      noPersonalInfo = false
    }
    if (context.name) {
      const tokens = context.name
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length >= 4)
      if (tokens.some((tok) => lowerPwd.includes(tok))) {
        noPersonalInfo = false
      }
    }
  }

  const checks: PasswordChecks = {
    minLength,
    maxLength,
    noSpaces,
    hasUpper,
    hasLower,
    hasNumber,
    hasSpecial,
    noCommonPattern,
    noPersonalInfo,
  }

  const valid =
    minLength &&
    maxLength &&
    noSpaces &&
    hasUpper &&
    hasLower &&
    hasNumber &&
    hasSpecial &&
    noCommonPattern &&
    noPersonalInfo

  let score: 0 | 1 | 2 | 3 | 4 = 0
  if (pwd.length === 0) {
    score = 0
  } else if (!minLength || !noSpaces || !noCommonPattern || !noPersonalInfo) {
    score = 1
  } else {
    const variety = [hasUpper, hasLower, hasNumber, hasSpecial].filter(Boolean).length
    if (variety <= 2) {
      score = 1
    } else if (variety === 3) {
      score = 2
    } else if (pwd.length >= 12) {
      score = 4
    } else {
      score = 3
    }
  }

  const label: PasswordEvaluation['label'] =
    score === 0
      ? 'Too Weak'
      : score === 1
      ? 'Weak'
      : score === 2
      ? 'Fair'
      : score === 3
      ? 'Good'
      : 'Strong'

  let error: string | undefined
  if (!pwd) {
    error = 'Please enter a strong password.'
  } else if (!maxLength) {
    error = 'Password cannot exceed 128 characters.'
  } else if (!noSpaces) {
    error = 'Password cannot contain spaces.'
  } else if (!minLength) {
    error = 'Password must be at least 8 characters long.'
  } else if (!hasUpper || !hasLower) {
    error = 'Password must include both uppercase (A–Z) and lowercase (a–z) letters.'
  } else if (!hasNumber) {
    error = 'Password must include at least one number (0–9).'
  } else if (!hasSpecial) {
    error = 'Password must include at least one special character (e.g. ! @ # $ % & *).'
  } else if (!noCommonPattern) {
    error = 'Avoid weak sequences or common passwords like 1234, qwerty, aaaa, or password.'
  } else if (!noPersonalInfo) {
    error = 'Password cannot contain your name or Gmail username.'
  }

  return {
    valid,
    score,
    label,
    checks,
    error,
  }
}

export function validateStrongPassword(
  password: string,
  context?: { email?: string | null; name?: string | null }
): { valid: boolean; error?: string } {
  const result = evaluatePasswordStrength(password, context)
  return { valid: result.valid, error: result.error }
}

export function isTelegramLoginUnlocked(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(TELEGRAM_UNLOCKED_KEY) === '1'
  } catch {
    return false
  }
}

export function markTelegramLoginUnlocked(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(TELEGRAM_UNLOCKED_KEY, '1')
  } catch {
    // ignore storage quota errors
  }
}

export function clearTelegramLoginUnlocked(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(TELEGRAM_UNLOCKED_KEY)
  } catch {
    // ignore storage errors
  }
}

