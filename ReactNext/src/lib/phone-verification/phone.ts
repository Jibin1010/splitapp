/**
 * E.164 International Phone Number Normalization & Validation Utility
 * Complies with ITU-T E.164 recommendation.
 */

export interface NormalizedPhone {
  raw: string
  e164: string        // e.g. "+919876543210"
  nationalNumber: string // e.g. "9876543210"
  countryCode: string    // e.g. "91"
  isValid: boolean
}

export interface NormalizePhoneOptions {
  /**
   * When true (e.g. input comes from a phone field with an explicit country dropdown),
   * numbers without a leading "+" or "00" never get reassigned to a DIFFERENT country code
   * just because their leading national digits resemble another country's prefix (e.g. "92..."
   * in India being misread as Pakistan +92).
   */
  strictDefaultCountry?: boolean
}

// Valid national number digit lengths per country code
const COUNTRY_NATIONAL_LENGTHS: Record<string, { min: number; max: number }> = {
  '1':   { min: 10, max: 10 }, // US/Canada (11 total with CC)
  '7':   { min: 10, max: 10 }, // Russia/Kazakhstan (11 total)
  '20':  { min: 10, max: 10 }, // Egypt (12 total)
  '27':  { min: 9, max: 9 },   // South Africa (11 total)
  '30':  { min: 10, max: 10 }, // Greece (12 total)
  '31':  { min: 9, max: 9 },   // Netherlands (11 total)
  '32':  { min: 8, max: 9 },   // Belgium (10-11 total)
  '33':  { min: 9, max: 9 },   // France (11 total)
  '34':  { min: 9, max: 9 },   // Spain (11 total)
  '39':  { min: 9, max: 11 },  // Italy (11-13 total)
  '44':  { min: 10, max: 10 }, // UK (12 total)
  '49':  { min: 10, max: 11 }, // Germany (12-13 total)
  '52':  { min: 10, max: 10 }, // Mexico (12 total)
  '55':  { min: 10, max: 11 }, // Brazil (12-13 total)
  '61':  { min: 9, max: 9 },   // Australia (11 total)
  '62':  { min: 9, max: 12 },  // Indonesia (11-14 total)
  '65':  { min: 8, max: 8 },   // Singapore (10 total)
  '81':  { min: 10, max: 10 }, // Japan (12 total)
  '82':  { min: 9, max: 10 },  // South Korea (11-12 total)
  '86':  { min: 11, max: 11 }, // China (13 total)
  '90':  { min: 10, max: 10 }, // Turkey (12 total)
  '91':  { min: 10, max: 10 }, // India (12 total)
  '92':  { min: 10, max: 10 }, // Pakistan (12 total)
  '966': { min: 9, max: 9 },   // Saudi Arabia (12 total)
  '971': { min: 9, max: 9 },   // UAE (12 total)
  '972': { min: 9, max: 9 },   // Israel (12 total)
}

const KNOWN_COUNTRY_CODES = Object.keys(COUNTRY_NATIONAL_LENGTHS)

/**
 * Normalizes any phone input into strict E.164 standard (+[country][number]).
 * Strips whitespace, hyphens, brackets, dots, and handles leading 0s.
 */
export function normalizePhoneNumber(
  raw: string,
  defaultCountryCode = '91',
  options: NormalizePhoneOptions = {}
): NormalizedPhone {
  if (!raw || typeof raw !== 'string') {
    return { raw: '', e164: '', nationalNumber: '', countryCode: '', isValid: false }
  }

  const cleanDefaultCC = (defaultCountryCode || '91').replace(/[^\d]/g, '') || '91'

  // 1. Strip all non-digit characters except leading plus
  let cleaned = raw.trim().replace(/[^\d+]/g, '')

  // 2. Handle double zero prefix "0091..." -> "+91..."
  if (cleaned.startsWith('00')) {
    cleaned = '+' + cleaned.slice(2)
  }

  let e164 = ''
  let countryCode = ''
  let nationalNumber = ''

  if (cleaned.startsWith('+')) {
    const digits = cleaned.slice(1)
    // Find matching country code from known list (longest match first)
    const match = KNOWN_COUNTRY_CODES
      .filter((cc) => digits.startsWith(cc))
      .sort((a, b) => b.length - a.length)[0]

    if (match) {
      countryCode = match
      nationalNumber = digits.slice(match.length).replace(/^0+/, '')
      e164 = `+${countryCode}${nationalNumber}`
    } else {
      // Fallback: 1-3 digits country code
      countryCode = digits.slice(0, 3)
      nationalNumber = digits.slice(3)
      e164 = `+${digits}`
    }
  } else {
    // No leading plus: strip leading zeros (local national format e.g. 09876543210 -> 9876543210)
    const digits = cleaned.replace(/^0+/, '')
    const defaultRule = COUNTRY_NATIONAL_LENGTHS[cleanDefaultCC] || { min: 7, max: 12 }

    // First check if the user already typed the selected/default country code without "+"
    // e.g. "919876543210" (12 digits for India) vs "9198765432" (10-digit national number starting with 91)
    const remAfterDefault = digits.slice(cleanDefaultCC.length)
    const hasOwnCountryPrefix =
      digits.startsWith(cleanDefaultCC) &&
      !remAfterDefault.startsWith('0') &&
      remAfterDefault.length >= defaultRule.min &&
      remAfterDefault.length <= defaultRule.max

    if (hasOwnCountryPrefix) {
      countryCode = cleanDefaultCC
      nationalNumber = remAfterDefault
      e164 = `+${countryCode}${nationalNumber}`
    } else if (options.strictDefaultCountry) {
      // UI selected country code explicitly and no "+" was typed -> always apply default country code
      countryCode = cleanDefaultCC
      nationalNumber = digits
      e164 = `+${countryCode}${nationalNumber}`
    } else {
      // Fallback when caller has no "+" and no strict dropdown lock:
      // NEVER let another country code steal a valid local national number for defaultCountryCode
      // (e.g., 10-digit Indian "9207293021" must NOT be mistaken for Pakistan "+92 07293021").
      const looksLikeLocalNational =
        digits.length >= defaultRule.min && digits.length <= defaultRule.max

      let otherMatch: string | undefined
      if (!looksLikeLocalNational || digits.length >= 11) {
        otherMatch = KNOWN_COUNTRY_CODES
          .filter((cc) => {
            if (cc === cleanDefaultCC || !digits.startsWith(cc)) return false
            const rule = COUNTRY_NATIONAL_LENGTHS[cc]
            const rem = digits.slice(cc.length)
            return !rem.startsWith('0') && rem.length >= rule.min && rem.length <= rule.max && digits.length >= 11
          })
          .sort((a, b) => b.length - a.length)[0]
      }

      if (otherMatch) {
        countryCode = otherMatch
        nationalNumber = digits.slice(otherMatch.length)
        e164 = `+${countryCode}${nationalNumber}`
      } else {
        countryCode = cleanDefaultCC
        nationalNumber = digits
        e164 = `+${countryCode}${nationalNumber}`
      }
    }
  }

  // E.164 validity check: starts with +, has 8-15 digits total
  const digitCount = e164.replace(/[^\d]/g, '').length
  const isValid = /^\+[1-9]\d{7,14}$/.test(e164) && digitCount >= 8 && digitCount <= 15

  return {
    raw,
    e164,
    nationalNumber,
    countryCode,
    isValid,
  }
}

/**
 * Compares two phone numbers for equality regardless of formatting variations.
 * Example: "+91 98765-43210" matches "919876543210" and "09876543210" (in India).
 */
export function arePhonesEqual(phoneA: string, phoneB: string, defaultCountry = '91'): boolean {
  const trimA = (phoneA || '').trim()
  const trimB = (phoneB || '').trim()
  const aHasPlus = trimA.startsWith('+') || trimA.startsWith('00')
  const bHasPlus = trimB.startsWith('+') || trimB.startsWith('00')

  let inferredCountry = defaultCountry
  if (aHasPlus && !bHasPlus) {
    const tmp = normalizePhoneNumber(trimA, defaultCountry)
    if (tmp.isValid && tmp.countryCode) inferredCountry = tmp.countryCode
  } else if (bHasPlus && !aHasPlus) {
    const tmp = normalizePhoneNumber(trimB, defaultCountry)
    if (tmp.isValid && tmp.countryCode) inferredCountry = tmp.countryCode
  }

  const normA = normalizePhoneNumber(trimA, inferredCountry)
  const normB = normalizePhoneNumber(trimB, inferredCountry)

  if (!normA.isValid || !normB.isValid) return false
  return normA.e164 === normB.e164
}

/**
 * Formats a phone number for clear, recognizable UI display.
 * Example: "+919207293021" -> "+91 92072 93021"
 * Separates country code from national number so users who didn't type "91" can instantly spot the number.
 */
export function formatPhoneDisplay(phone?: string | null): string {
  if (!phone) return ''
  const trimmed = phone.trim()
  const cleanDigits = trimmed.replace(/[^\d]/g, '')

  // Indian numbers: +91 followed by 10 digits
  if (cleanDigits.startsWith('91') && cleanDigits.length === 12) {
    const nat = cleanDigits.slice(2)
    return `+91 ${nat.slice(0, 5)} ${nat.slice(5)}`
  }

  // 10-digit national number without an explicit '+' country prefix
  if (!trimmed.startsWith('+') && cleanDigits.length === 10) {
    return `+91 ${cleanDigits.slice(0, 5)} ${cleanDigits.slice(5)}`
  }

  // If already starts with + and formatting, keep or add space after country code
  if (trimmed.startsWith('+')) {
    return trimmed
  }

  return trimmed
}

