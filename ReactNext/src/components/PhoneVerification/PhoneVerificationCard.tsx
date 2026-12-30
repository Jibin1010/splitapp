'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertCircle,
  AlertTriangle,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  User,
} from 'lucide-react'
import { AuthUser, getStoredUser, saveStoredUser } from '@/lib/auth'
import {
  formatNameFromEmail,
  isGmailEmail,
  markTelegramLoginUnlocked,
  pickBestDisplayName,
} from '@/lib/auth-validation'
import { saveActivePersonId } from '@/lib/storage'
import { identifyAnalyticsUser, trackEvent } from '@/lib/analytics'
import { PhoneInput } from './PhoneInput'
import { WhatsAppVerifyButton } from './WhatsAppVerifyButton'
import { TelegramVerifyButton } from './TelegramVerifyButton'
import { VerificationStatus } from './VerificationStatus'
import { VerificationSuccess } from './VerificationSuccess'
import { warmWaOtpGirlAssets } from './PeekingGirlCharacter'
import { openTelegramApp, openWhatsAppApp } from './deep-links'

export type VerificationChannel = 'telegram' | 'whatsapp'

const WA_WORKER_BASE = (
  process.env.NEXT_PUBLIC_WA_WORKER_URL || 'https://wa-automate-api.wa-automate-worker.workers.dev'
)
  .trim()
  .replace(/\/+$/, '')

async function resolveCloudSessionToken(): Promise<string | null> {
  const existing = getStoredUser()
  if (existing?.token) return existing.token
  try {
    const res = await fetch('/api/cloud-auth/session')
    const data = await res.json().catch(() => null)
    if (data?.authenticated && data?.sessionToken) {
      if (existing) {
        saveStoredUser({ ...existing, token: data.sessionToken })
      }
      return data.sessionToken as string
    }
  } catch {
    // ignore
  }
  return null
}

export interface PhoneVerificationSuccessDetails {
  phone: string
  user: AuthUser
  hasGoogle: boolean
  hasPhone: boolean
  hasTelegram?: boolean
  telegramUsername?: string | null
}

export interface PhoneVerificationCardProps {
  onSuccess?: (phone: string, details?: PhoneVerificationSuccessDetails) => void
  onRequireGoogleFirst?: () => void
  defaultCountryCode?: string
  className?: string
  showNameInput?: boolean
  initialChannel?: VerificationChannel
  redirectOnSuccess?: boolean
  mode?: 'login' | 'link'
}

type VerificationStep = 'input' | 'waiting' | 'verified' | 'expired'

export function PhoneVerificationCard({
  onSuccess,
  onRequireGoogleFirst,
  defaultCountryCode = '91',
  className = '',
  showNameInput = true,
  initialChannel = 'whatsapp',
  redirectOnSuccess = true,
  mode = 'link',
}: PhoneVerificationCardProps) {
  const router = useRouter()

  const [step, setStep] = React.useState<VerificationStep>('input')
  const [channel, setChannel] = React.useState<VerificationChannel>(initialChannel)
  const [countryCode, setCountryCode] = React.useState(defaultCountryCode)
  const [phoneNumber, setPhoneNumber] = React.useState('')
  const [userName, setUserName] = React.useState('')

  const [challengeId, setChallengeId] = React.useState<string | null>(null)
  const [claimToken, setClaimToken] = React.useState<string | null>(null)
  const [whatsappUrl, setWhatsappUrl] = React.useState<string | null>(null)
  const [whatsappAppUrl, setWhatsappAppUrl] = React.useState<string | null>(null)
  const [telegramUrl, setTelegramUrl] = React.useState<string | null>(null)
  const [telegramAppUrl, setTelegramAppUrl] = React.useState<string | null>(null)
  const [normalizedE164, setNormalizedE164] = React.useState<string | null>(null)
  const [expiresAt, setExpiresAt] = React.useState<string | null>(null)
  const [queuePosition, setQueuePosition] = React.useState<number>(1)
  const [estimatedWaitSeconds, setEstimatedWaitSeconds] = React.useState<number>(8)

  const [verificationStatus, setVerificationStatus] = React.useState<string>('pending')
  const [attempts, setAttempts] = React.useState<number>(0)
  const [actualSenderPhone, setActualSenderPhone] = React.useState<string | null>(null)
  const [verificationAction, setVerificationAction] = React.useState<'ACCOUNT_CREATION' | 'VERIFICATION' | null>(null)
  const [verificationCount, setVerificationCount] = React.useState<number | null>(null)
  const [verifiedTimestamp, setVerifiedTimestamp] = React.useState<string | null>(null)

  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [errorCode, setErrorCode] = React.useState<string | null>(null)
  const [errorTitle, setErrorTitle] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (channel === 'whatsapp') {
      warmWaOtpGirlAssets()
    }
  }, [channel])

  // Polling loop for status verification (disabled for WhatsApp OTP — user submits 6-digit code directly)
  React.useEffect(() => {
    if (step !== 'waiting' || !challengeId || channel === 'whatsapp') return

    let isMounted = true
    const abortController = new AbortController()

    const checkStatus = async () => {
      try {
        const res = await fetch(`/api/phone-verification/challenges/${challengeId}`, {
          signal: abortController.signal,
        })
        const data = await res.json()

        if (!isMounted) return

        if (data.success) {
          if (data.status) {
            setVerificationStatus(data.status)
          }
          if (data.attempts !== undefined) {
            setAttempts(data.attempts)
          }
          if (data.actualSenderPhone) {
            setActualSenderPhone(data.actualSenderPhone)
          }

          if (data.status === 'verified') {
            const verifiedPhone = data.phoneNumber || normalizedE164 || phoneNumber
            const cleanDigits = verifiedPhone.replace(/[^0-9]/g, '')
            const existingLocal = getStoredUser()
            const resolvedEmailHint = data.user?.email || existingLocal?.email || ''
            const fallbackName =
              pickBestDisplayName(
                userName.trim(),
                existingLocal?.name,
                formatNameFromEmail(resolvedEmailHint)
              ) || `User ${cleanDigits.slice(-4)}`

            let linkHasGoogle: boolean | undefined

            // Ensure phone is linked if an active session existed without phone binding yet
            if (!data.user?.phone && existingLocal) {
              try {
                const linkRes = await fetch('/api/cloud-auth/link-phone', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ phone: verifiedPhone, challengeId }),
                })
                const linkData = await linkRes.json().catch(() => ({}))
                if (!linkRes.ok || !linkData?.success) {
                  setStep('input')
                  setChallengeId(null)
                  setErrorCode(linkData?.code || null)
                  setErrorTitle(null)
                  setError(
                    linkData?.error ||
                      'This phone number is already connected to another Google account. One phone number cannot be connected to two Google accounts.'
                  )
                  return
                }
                if (typeof linkData.hasGoogle === 'boolean') {
                  linkHasGoogle = linkData.hasGoogle
                }
              } catch {
                // Non-blocking only on offline/network error
              }
            }

            const permanentUserId = data.user?.id || data.userId || data.identityId
            if (!permanentUserId) {
              setStep('input')
              setErrorCode(null)
              setErrorTitle(null)
              setError('Verified phone, but server failed to create your cloud session. Please try again.')
              return
            }

            setVerificationAction(data.verificationAction || null)
            setVerificationCount(
              typeof data.verificationCount === 'number' ? data.verificationCount : null
            )
            setVerifiedTimestamp(data.verifiedTimestamp || null)
            setStep('verified')

            const hasGoogle = Boolean(
              linkHasGoogle ?? data.hasGoogle ?? data.user?.hasGoogle ?? existingLocal?.hasGoogle
            )
            const resolvedEmail = data.user?.email || existingLocal?.email || ''
            const hasGmail = Boolean(data.hasGmail ?? data.user?.hasGmail ?? isGmailEmail(resolvedEmail))
            const hasTelegram = Boolean(
              data.hasTelegram ?? data.user?.hasTelegram ?? channel === 'telegram'
            )
            const telegramUsername =
              data.user?.telegramUsername ?? data.telegramUsername ?? existingLocal?.telegramUsername ?? null

            const resolvedUser: AuthUser = {
              id: permanentUserId,
              name:
                pickBestDisplayName(
                  data.user?.name,
                  existingLocal?.name,
                  userName.trim(),
                  formatNameFromEmail(resolvedEmail)
                ) || fallbackName,
              phone: data.user?.phone || verifiedPhone,
              email: resolvedEmail,
              hasGoogle,
              hasGmail,
              hasTelegram,
              telegramUserId: data.user?.telegramUserId ?? existingLocal?.telegramUserId ?? null,
              telegramUsername,
              photo: data.user?.photo ?? existingLocal?.photo ?? null,
              createdAt: data.user?.createdAt || existingLocal?.createdAt || new Date().toISOString(),
            }

            markTelegramLoginUnlocked()
            saveStoredUser(resolvedUser)
            saveActivePersonId(resolvedUser.id)

            setTimeout(() => {
              onSuccess?.(verifiedPhone, {
                phone: verifiedPhone,
                user: resolvedUser,
                hasGoogle,
                hasPhone: true,
                hasTelegram,
                telegramUsername,
              })
              if (
                redirectOnSuccess &&
                (hasGoogle || hasGmail) &&
                typeof window !== 'undefined' &&
                !window.location.pathname.startsWith('/split')
              ) {
                router.push('/split')
              }
            }, 900)
          } else if (data.status === 'expired') {
            setStep('expired')
          } else if (data.status === 'cancelled') {
            setStep('input')
            setChallengeId(null)
            setErrorCode(data.errorCode || null)
            setErrorTitle(data.errorTitle || null)
            setError(
              data.error ||
                'Verification was cancelled because this phone number cannot be connected to another Google account.'
            )
          }
        }
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          // ignore transient poll network blips
        }
      }
    }

    // Immediate first check
    checkStatus()

    // Recurring 2s polling interval
    const interval = setInterval(checkStatus, 2000)

    return () => {
      isMounted = false
      abortController.abort()
      clearInterval(interval)
    }
  }, [step, challengeId, normalizedE164, phoneNumber, userName, channel, onSuccess, redirectOnSuccess, router])

  // Strict 1-Minute Expiration Watchdog:
  // If verification doesn't complete within 1 minute (60s), cancel challenge & show expired state
  React.useEffect(() => {
    if (step !== 'waiting' || !challengeId) return

    const targetTime = expiresAt ? new Date(expiresAt).getTime() : Date.now() + 60_000
    const remainingMs = Math.max(0, targetTime - Date.now())

    const timeoutTimer = setTimeout(() => {
      if (challengeId) {
        if (effectiveChannel === 'whatsapp') {
          fetch(`${WA_WORKER_BASE}/api/wa/otp/cancel`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ challengeId, reason: 'expired' }),
          }).catch(() => {})
        } else {
          fetch(`/api/phone-verification/challenges/${challengeId}/cancel`, {
            method: 'POST',
          }).catch(() => {})
        }
      }
      setStep('expired')
    }, remainingMs)

    return () => clearTimeout(timeoutTimer)
  }, [step, challengeId, expiresAt])

  const handleExpired = React.useCallback(() => {
    if (challengeId) {
      if (effectiveChannel === 'whatsapp') {
        fetch(`${WA_WORKER_BASE}/api/wa/otp/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challengeId, reason: 'expired' }),
        }).catch(() => {})
      } else {
        fetch(`/api/phone-verification/challenges/${challengeId}/cancel`, {
          method: 'POST',
        }).catch(() => {})
      }
    }
    setStep('expired')
  }, [challengeId])

  // Handle Challenge Creation (Step 2)
  const handleStartVerification = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setErrorCode(null)
    setErrorTitle(null)

    if (!phoneNumber.trim()) {
      setError('Please enter your mobile phone number.')
      return
    }

    trackEvent('otp_start_clicked', {
      source: 'web',
      flow: effectiveChannel === 'whatsapp' ? 'whatsapp_otp' : 'telegram_verification',
      channel: effectiveChannel,
    })

    setLoading(true)

    try {
      const useCloudflare = effectiveChannel === 'whatsapp'
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      let endpoint = '/api/phone-verification/challenges'
      if (useCloudflare) {
        // In login mode, the worker immediately checks whether this phone number is linked
        // to a Google account BEFORE creating any challenge or sending any OTP.
        if (mode !== 'login') {
          const sessionToken = await resolveCloudSessionToken()
          if (sessionToken) {
            headers['Authorization'] = `Bearer ${sessionToken}`
          }
        }
        endpoint = `${WA_WORKER_BASE}/api/wa/otp/start`
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          phone: phoneNumber,
          countryCode,
          channel: effectiveChannel,
          mode,
          displayName: userName.trim() || undefined,
        }),
      })

      const data = await res.json()
      setLoading(false)

      if (!res.ok || !data.success) {
        setErrorCode(data.code || null)
        setErrorTitle(data.errorTitle || null)
        setError(data.error || 'Failed to initialize phone verification.')
        return
      }

      setChallengeId(data.challengeId)
      setClaimToken(data.claimToken || null)
      setWhatsappUrl(data.whatsappUrl || null)
      setWhatsappAppUrl(data.whatsappAppUrl || null)
      setTelegramUrl(data.telegramUrl || null)
      setTelegramAppUrl(data.telegramAppUrl || null)
      setNormalizedE164(data.e164)
      setExpiresAt(data.expiresAt)
      setQueuePosition(typeof data.queuePosition === 'number' ? data.queuePosition : 1)
      setEstimatedWaitSeconds(typeof data.estimatedWaitSeconds === 'number' ? data.estimatedWaitSeconds : 8)
      setVerificationStatus('pending')
      setAttempts(0)
      setActualSenderPhone(null)
      setVerificationAction(null)
      setVerificationCount(null)
      setVerifiedTimestamp(null)
      setStep('waiting')
    } catch (err: any) {
      setLoading(false)
      setError(err?.message || 'Network error occurred while connecting.')
    }
  }

  const effectiveChannel: VerificationChannel = channel || 'whatsapp'
  const whatsappEnabled = false

  const handleOtpSuccess = React.useCallback(
    (data: any) => {
      const verifiedPhone = data.phoneNumber || normalizedE164 || phoneNumber
      const cleanDigits = verifiedPhone.replace(/[^0-9]/g, '')
      const existingLocal = getStoredUser()
      const resolvedEmail = data.user?.email || existingLocal?.email || ''
      const fallbackName =
        pickBestDisplayName(
          data.user?.name,
          existingLocal?.name,
          userName.trim(),
          formatNameFromEmail(resolvedEmail)
        ) || `User ${cleanDigits.slice(-4)}`

      const hasGoogle = Boolean(data.hasGoogle ?? data.user?.hasGoogle ?? existingLocal?.hasGoogle)
      const hasGmail = Boolean(data.hasGmail ?? data.user?.hasGmail ?? isGmailEmail(resolvedEmail))
      const permanentUserId = data.user?.id || data.identityId || existingLocal?.id || ''

      const resolvedUser: AuthUser = {
        id: permanentUserId,
        name: fallbackName,
        phone: verifiedPhone,
        email: resolvedEmail,
        hasGoogle,
        hasGmail,
        hasTelegram: false,
        photo: data.user?.photo ?? existingLocal?.photo ?? null,
        token: data.sessionToken || existingLocal?.token || null,
        createdAt: data.user?.createdAt || existingLocal?.createdAt || new Date().toISOString(),
      }

      markTelegramLoginUnlocked()
      saveStoredUser(resolvedUser)
      if (resolvedUser.id) {
        saveActivePersonId(resolvedUser.id)
        identifyAnalyticsUser(resolvedUser.id, {
          hasGoogle,
          hasGmail,
          hasPhone: true,
        })
      }
      setStep('verified')

      setTimeout(() => {
        onSuccess?.(verifiedPhone, {
          phone: verifiedPhone,
          user: resolvedUser,
          hasGoogle,
          hasPhone: true,
        })
        if (
          redirectOnSuccess &&
          (hasGoogle || hasGmail) &&
          typeof window !== 'undefined' &&
          !window.location.pathname.startsWith('/split')
        ) {
          router.push('/split')
        }
      }, 700)
    },
    [normalizedE164, phoneNumber, userName, onSuccess, redirectOnSuccess, router]
  )

  // Handle Cancellation
  const handleCancel = async () => {
    if (challengeId) {
      if (effectiveChannel === 'whatsapp') {
        fetch(`${WA_WORKER_BASE}/api/wa/otp/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challengeId, reason: 'user_cancelled' }),
        }).catch(() => {})
      } else {
        fetch(`/api/phone-verification/challenges/${challengeId}/cancel`, {
          method: 'POST',
        }).catch(() => {})
      }
    }
    setStep('input')
    setChallengeId(null)
    setClaimToken(null)
    setWhatsappUrl(null)
    setWhatsappAppUrl(null)
    setTelegramUrl(null)
    setTelegramAppUrl(null)
    setError(null)
    setErrorCode(null)
    setErrorTitle(null)
    setVerificationStatus('pending')
    setAttempts(0)
    setActualSenderPhone(null)
    setVerificationAction(null)
    setVerificationCount(null)
    setVerifiedTimestamp(null)
  }

  return (
    <div className={`w-full ${className}`}>
      {/* CHANNEL SELECTOR TABS (shown only when WhatsApp Meta Cloud API is enabled) */}
      {step === 'input' && whatsappEnabled && (
        <div className="mb-4 flex items-center gap-1.5 rounded-2xl bg-slate-100 p-1 border border-slate-200/80">
          <button
            type="button"
            onClick={() => {
              setChannel('telegram')
              setError(null)
            }}
            className={`flex-1 flex items-center justify-center gap-1.5 rounded-xl py-2 px-3 text-xs font-bold transition-all cursor-pointer ${
              effectiveChannel === 'telegram'
                ? 'bg-[#229ED9] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Send className="size-3.5" />
            <span>Telegram (1-Tap)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setChannel('whatsapp')
              setError(null)
            }}
            className={`flex-1 flex items-center justify-center gap-1.5 rounded-xl py-2 px-3 text-xs font-bold transition-all cursor-pointer ${
              effectiveChannel === 'whatsapp'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MessageCircle className="size-3.5" />
            <span>WhatsApp</span>
          </button>
        </div>
      )}

      {/* Explanatory Banner */}
      {step === 'input' && effectiveChannel === 'telegram' && (
        <div className="mb-4 rounded-2xl border border-sky-100 bg-sky-50/70 p-3.5 text-xs text-sky-950 space-y-1.5 animate-in fade-in">
          <div className="flex items-center gap-1.5 font-bold text-sky-900">
            <Sparkles className="size-3.5 text-[#229ED9]" />
            <span>1-Tap SIM Card Authenticated Login</span>
          </div>
          <p className="text-[11px] leading-relaxed text-sky-900/80">
            Zero typing required. Telegram's secure protocol validates that you physically own this SIM card
            and verifies your account with 1 tap.
          </p>
        </div>
      )}

      {/* Error Alert */}
      {error && (
        errorCode === 'TELEGRAM_NOT_LINKED' ||
        errorCode === 'INVALID_SESSION' ||
        errorCode === 'GOOGLE_REQUIRED' ? (
          <div
            role="alert"
            className="mb-4 rounded-2xl border border-amber-300 bg-amber-50/95 p-4 text-xs text-amber-950 space-y-2.5 animate-in fade-in"
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="size-4 shrink-0 text-amber-600 mt-0.5" />
              <div className="space-y-1.5">
                <h4 className="text-xs font-extrabold text-amber-950">
                  {errorTitle ||
                    (effectiveChannel === 'whatsapp'
                      ? 'Connect with Google first'
                      : 'Sign up with Google or Gmail first')}
                </h4>
                <p className="text-[11px] leading-relaxed text-amber-900">
                  {error ||
                    (effectiveChannel === 'whatsapp'
                      ? 'Please sign in with Google first before using WhatsApp verification or login.'
                      : "This Telegram account isn't linked to any SplitLedger profile yet. First sign up (or sign in) with Google or Gmail, verify Telegram inside your account, and then sign in anytime with Telegram.")}
                </p>
                <ol className="list-decimal list-inside space-y-0.5 text-[11px] font-medium text-amber-900/90 pt-0.5">
                  <li>Sign in with Google first</li>
                  <li>
                    {effectiveChannel === 'whatsapp'
                      ? 'Verify your WhatsApp number once inside SplitLedger'
                      : 'Verify Telegram once inside SplitLedger'}
                  </li>
                  <li>
                    {effectiveChannel === 'whatsapp'
                      ? 'Use WhatsApp login on future visits'
                      : 'Unlock 1-Tap Telegram login for every future visit'}
                  </li>
                </ol>
              </div>
            </div>
            {onRequireGoogleFirst && (
              <button
                type="button"
                onClick={onRequireGoogleFirst}
                className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-slate-950 py-2.5 px-3 text-xs font-bold text-white hover:bg-black transition-colors cursor-pointer"
              >
                <span>Continue with Google First</span>
              </button>
            )}
          </div>
        ) : (
          <div
            role="alert"
            className={`mb-4 rounded-xl p-3 text-xs font-medium animate-in fade-in ${
              error.includes('Settings') ||
              error.includes('attached') ||
              error.includes('Google account') ||
              error.includes('two Google') ||
              error.includes('two users') ||
              error.includes('already linked')
                ? 'bg-amber-50 border border-amber-300 text-amber-900 space-y-1'
                : 'flex items-center gap-2 bg-red-50 border border-red-200/80 text-red-700'
            }`}
          >
            {error.includes('Settings') ||
            error.includes('attached') ||
            error.includes('Google account') ||
            error.includes('two Google') ||
            error.includes('two users') ||
            error.includes('already linked') ? (
              <>
                <div className="flex items-center gap-1.5 font-bold text-amber-800">
                  <ShieldAlert className="size-4 shrink-0 text-amber-600" />
                  <span>Account Protection: Phone Number Locked</span>
                </div>
                <p className="text-[11px] leading-relaxed text-amber-800/90">{error}</p>
              </>
            ) : (
              <>
                <AlertCircle className="size-4 shrink-0 text-red-600" />
                <span>{error}</span>
              </>
            )}
          </div>
        )
      )}

      {/* STEP 1: INPUT FORM */}
      {step === 'input' && (
        <form onSubmit={handleStartVerification} className="space-y-4">
          {showNameInput && (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Your Name (Optional)
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                <input
                  type="text"
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="e.g. Maya"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-xs text-slate-900 outline-none transition-all placeholder:text-slate-400 focus:border-[#229ED9] focus:ring-4 focus:ring-sky-500/10"
                />
              </div>
            </div>
          )}

          <PhoneInput
            value={phoneNumber}
            onChange={setPhoneNumber}
            countryCode={countryCode}
            onCountryCodeChange={setCountryCode}
            disabled={loading}
            channel={effectiveChannel}
          />

          {effectiveChannel === 'telegram' ? (
            <TelegramVerifyButton
              loading={loading}
              disabled={!phoneNumber.trim()}
              label="Verify with Telegram"
              subtext="1-Tap secure SIM verification"
            />
          ) : (
            <WhatsAppVerifyButton
              loading={loading}
              disabled={!phoneNumber.trim()}
              label={mode === 'login' ? 'Send WhatsApp OTP' : 'Verify with WhatsApp'}
              subtext={
                mode === 'login'
                  ? 'Checks Google link first, then sends a 6-digit code'
                  : 'Sends a 6-digit code to your WhatsApp'
              }
            />
          )}
        </form>
      )}

      {/* STEP 2: WAITING / POLLING / OTP */}
      {step === 'waiting' && challengeId && (
        <VerificationStatus
          challengeId={challengeId}
          channel={effectiveChannel}
          phoneNumber={normalizedE164 || phoneNumber}
          telegramUrl={telegramUrl}
          telegramAppUrl={telegramAppUrl}
          whatsappUrl={whatsappUrl}
          whatsappAppUrl={whatsappAppUrl}
          claimToken={claimToken}
          expiresAt={expiresAt || undefined}
          queuePosition={queuePosition}
          estimatedWaitSeconds={estimatedWaitSeconds}
          status={verificationStatus}
          attempts={attempts}
          actualSenderPhone={actualSenderPhone}
          onCancel={handleCancel}
          onExpired={handleExpired}
          onOtpVerified={handleOtpSuccess}
        />
      )}

      {/* STEP 3: EXPIRED STATE (1 MINUTE TIMEOUT) */}
      {step === 'expired' && (
        <div className="py-6 flex flex-col items-center text-center space-y-3 animate-in fade-in">
          <div className="flex size-12 items-center justify-center rounded-full bg-amber-100 text-amber-600">
            <AlertTriangle className="size-6" />
          </div>
          <h3 className="text-sm font-bold text-slate-800">Verification Timed Out (1 Minute Expired)</h3>
          <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
            Verification was not completed within 1 minute. The previous request has been removed. Please generate a new one to try again.
          </p>
          <button
            type="button"
            onClick={handleCancel}
            className="rounded-xl bg-[#229ED9] py-2.5 px-4 text-xs font-bold text-white hover:bg-[#1e8ec3] transition-all cursor-pointer shadow-xs flex items-center gap-1.5"
          >
            <RefreshCw className="size-3.5" />
            <span>Start New Verification</span>
          </button>
        </div>
      )}

      {/* STEP 4: VERIFIED */}
      {step === 'verified' && (
        <VerificationSuccess
          phoneNumber={normalizedE164 || phoneNumber}
          channel={effectiveChannel}
          verificationAction={verificationAction}
          verificationCount={verificationCount}
          verifiedTimestamp={verifiedTimestamp}
        />
      )}
    </div>
  )
}
