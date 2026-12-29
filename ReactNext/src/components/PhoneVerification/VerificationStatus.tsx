'use client'

import * as React from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Clock,
  ExternalLink,
  Laptop,
  QrCode,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react'
import {
  detectDevice,
  DeviceDetection,
  openTelegramApp,
} from './deep-links'
import { formatPhoneDisplay } from '@/lib/phone-verification/phone'
import { getStoredUser } from '@/lib/auth'
import { trackEvent } from '@/lib/analytics'
import InputOtp10 from '@/components/ui/input-otp-10'
import {
  dispatchWaOtpEyesClosed,
  dispatchWaOtpPeek,
  useSecondCharOrDelayClose,
  warmWaOtpGirlAssets,
} from './PeekingGirlCharacter'
import {
  WrongPasswordCharacter,
  dispatchWrongPasswordError,
} from '@/components/auth/WrongPasswordCharacter'

const WA_WORKER_BASE = (
  process.env.NEXT_PUBLIC_WA_WORKER_URL || 'https://wa-automate-api.wa-automate-worker.workers.dev'
)
  .trim()
  .replace(/\/+$/, '')

interface VerificationStatusProps {
  challengeId: string
  channel?: 'telegram' | 'whatsapp'
  phoneNumber: string
  telegramUrl?: string | null
  telegramAppUrl?: string | null
  whatsappUrl?: string | null
  whatsappAppUrl?: string | null
  claimToken?: string | null
  expiresAt?: string
  queuePosition?: number
  estimatedWaitSeconds?: number
  status?: string
  attempts?: number
  actualSenderPhone?: string | null
  onCancel: () => void
  onExpired?: () => void
  onOtpVerified?: (data: any) => void
}

function WhatsApp3DBadge() {
  return (
    <div className="relative shrink-0 select-none">
      {/* Ambient mint glow behind badge */}
      <div className="absolute -inset-2 rounded-full bg-emerald-400/20 blur-lg pointer-events-none" />
      <div
        className="relative flex size-14 sm:size-16 items-center justify-center rounded-2xl -rotate-6 border-b-4 border-[#15803d] bg-gradient-to-br from-[#4ade80] via-[#22c55e] to-[#16a34a] shadow-[0_12px_24px_-6px_rgba(22,163,74,0.45),inset_0_2px_3px_rgba(255,255,255,0.45)]"
      >
        <svg viewBox="0 0 32 32" className="size-8 sm:size-9 text-white drop-shadow-sm" fill="none">
          <path
            d="M16 4.5C9.65 4.5 4.5 9.48 4.5 15.63c0 2.27.71 4.46 2.04 6.29L5.2 26.8l5.12-1.31a11.7 11.7 0 0 0 5.68 1.46c6.35 0 11.5-4.98 11.5-11.32C27.5 9.48 22.35 4.5 16 4.5Z"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12.6 11.7c-.24-.52-.5-.53-.73-.54h-.62c-.22 0-.57.08-.87.41-.3.33-1.14 1.11-1.14 2.71 0 1.6 1.17 3.15 1.33 3.37.16.22 2.26 3.61 5.58 4.92 2.76 1.09 3.32.87 3.92.82.6-.06 1.93-.79 2.2-1.55.27-.76.27-1.41.19-1.55-.08-.14-.3-.22-.63-.38-.33-.17-1.93-.95-2.23-1.06-.3-.11-.52-.17-.74.16-.22.33-.84 1.06-1.03 1.28-.19.22-.38.25-.71.08-.33-.17-1.39-.51-2.64-1.63-.98-.87-1.64-1.95-1.83-2.28-.19-.33-.02-.51.14-.67.15-.15.33-.38.49-.57.16-.19.22-.33.33-.55.11-.22.05-.41-.03-.58-.08-.16-.72-1.76-.99-2.4Z"
            fill="currentColor"
          />
        </svg>
      </div>
    </div>
  )
}

export function VerificationStatus({
  challengeId,
  channel = 'whatsapp',
  phoneNumber,
  telegramUrl,
  telegramAppUrl,
  whatsappUrl,
  claimToken,
  expiresAt,
  queuePosition = 1,
  estimatedWaitSeconds = 8,
  status = 'pending',
  attempts = 0,
  actualSenderPhone,
  onCancel,
  onExpired,
  onOtpVerified,
}: VerificationStatusProps) {
  const [showQr, setShowQr] = React.useState(false)
  const [timeLeftSec, setTimeLeftSec] = React.useState<number>(600)
  const [waitLeftSec, setWaitLeftSec] = React.useState<number>(estimatedWaitSeconds)
  const [device, setDevice] = React.useState<DeviceDetection>(() => detectDevice())

  React.useEffect(() => {
    setWaitLeftSec(estimatedWaitSeconds)
    setOtpError(null)
    setOtpInput('')
  }, [estimatedWaitSeconds, challengeId])

  React.useEffect(() => {
    if (waitLeftSec <= 0) return
    const timer = setInterval(() => {
      setWaitLeftSec((s) => Math.max(0, s - 1))
    }, 1000)
    return () => clearInterval(timer)
  }, [waitLeftSec])

  const [otpInput, setOtpInput] = React.useState('')
  const [otpSubmitting, setOtpSubmitting] = React.useState(false)
  const [otpError, setOtpError] = React.useState<string | null>(null)
  const [wrongOtpNonce, setWrongOtpNonce] = React.useState(0)

  const handleOtpChange = React.useCallback((nextValue: string) => {
    setOtpInput(nextValue)
    setOtpError((prev) => (prev ? null : prev))
  }, [])

  const isWrongOtpError = React.useMemo(() => {
    if (channel === 'telegram' || !otpError) return false
    if (/network|locked|too many|rate limit|expired/i.test(otpError)) return false
    return /invalid|incorrect|wrong|mismatch|does not match|not match|try again|code/i.test(
      otpError
    )
  }, [channel, otpError])

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!otpInput.trim()) return
    trackEvent('otp_verify_clicked', {
      source: 'web',
      flow: 'whatsapp_otp',
      channel,
      trace_id: challengeId,
    })
    setOtpSubmitting(true)
    setOtpError(null)
    try {
      const sessionToken = getStoredUser()?.token || null
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (sessionToken) {
        headers['Authorization'] = `Bearer ${sessionToken}`
      }
      const res = await fetch(`${WA_WORKER_BASE}/api/wa/otp/verify`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ challengeId, otp: otpInput.trim(), claimToken }),
      })
      const data = await res.json().catch(() => ({}))
      setOtpSubmitting(false)
      if (!res.ok || !data.success) {
        const msg =
          data.error || 'Invalid code. Please check your WhatsApp and try again.'
        setOtpError(msg)
        if (!/network|locked|too many|rate limit|expired/i.test(msg)) {
          setWrongOtpNonce((n) => n + 1)
        }
        return
      }
      setOtpError(null)
      onOtpVerified?.(data)
    } catch (err: any) {
      setOtpSubmitting(false)
      setOtpError(err?.message || 'Network error while verifying code.')
    }
  }

  React.useEffect(() => {
    setDevice(detectDevice())
    warmWaOtpGirlAssets()
  }, [])

  const isTelegram = channel === 'telegram'
  const targetUrl = isTelegram ? telegramUrl : whatsappUrl

  React.useEffect(() => {
    if (isTelegram) {
      dispatchWaOtpPeek(false)
      dispatchWaOtpEyesClosed(false)
      dispatchWrongPasswordError(false)
      return
    }
    dispatchWaOtpPeek(true)
    return () => {
      dispatchWaOtpPeek(false)
      dispatchWaOtpEyesClosed(false)
      dispatchWrongPasswordError(false)
    }
  }, [isTelegram])

  const shouldCloseEyes = useSecondCharOrDelayClose(otpInput.length, !isTelegram, 1000)
  React.useEffect(() => {
    if (isTelegram) {
      dispatchWaOtpEyesClosed(false)
      return
    }
    dispatchWaOtpEyesClosed(shouldCloseEyes && !isWrongOtpError)
  }, [isTelegram, shouldCloseEyes, isWrongOtpError])

  React.useEffect(() => {
    dispatchWrongPasswordError(isWrongOtpError, wrongOtpNonce)
    return () => {
      dispatchWrongPasswordError(false)
    }
  }, [isWrongOtpError, wrongOtpNonce])

  React.useEffect(() => {
    const targetTime = expiresAt ? new Date(expiresAt).getTime() : Date.now() + 60_000

    const updateTimer = () => {
      const remainingMs = targetTime - Date.now()
      const remainingSec = Math.max(0, Math.floor(remainingMs / 1000))
      setTimeLeftSec(remainingSec)

      if (remainingSec <= 0) {
        onExpired?.()
      }
    }

    updateTimer()
    const timer = setInterval(updateTimer, 1000)
    return () => clearInterval(timer)
  }, [expiresAt, onExpired])

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }

  const qrImageUrl = targetUrl
    ? `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(targetUrl)}`
    : ''

  const isMismatch = status === 'mismatch_rejected'
  const isMaxAttempts = status === 'max_attempts_exceeded'

  const primaryActionLabel = React.useMemo(() => {
    if (isTelegram) {
      if (device.isMac) return '🚀 Open Telegram Desktop (Mac)'
      if (device.isWindows) return '🚀 Open Telegram Desktop (Windows)'
      if (device.isLinux) return '🚀 Open Telegram Desktop'
      if (device.isMobile) return '📱 Open in Telegram App'
      return '🚀 Open Telegram Desktop & Verify'
    }
    return 'Open WhatsApp'
  }, [isTelegram, device])

  const autoLaunchedRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (!isTelegram) return
    if (telegramUrl && autoLaunchedRef.current !== telegramUrl) {
      autoLaunchedRef.current = telegramUrl
      if (device.isMac || device.isDesktop) {
        openTelegramApp(telegramUrl, telegramAppUrl)
      }
    }
  }, [isTelegram, telegramUrl, telegramAppUrl, device])

  return (
    <div
      data-wa-otp-screen={!isTelegram ? 'true' : undefined}
      className="space-y-3.5"
    >
      {/* Top Status Pill Bar */}
      <div className="flex items-center justify-between gap-2 rounded-full border border-slate-200/80 bg-white/95 px-4 py-2 shadow-[0_6px_20px_-6px_rgba(15,23,42,0.08)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="relative flex size-2.5 shrink-0">
            <span
              className={`absolute inline-flex size-full animate-ping rounded-full opacity-75 ${
                isTelegram ? 'bg-sky-400' : 'bg-[#22c55e]'
              }`}
            />
            <span
              className={`relative inline-flex size-2.5 rounded-full ${
                isTelegram ? 'bg-sky-500' : 'bg-[#22c55e]'
              }`}
            />
          </span>
          <span className="truncate text-xs sm:text-[13px] font-semibold text-slate-800">
            {isTelegram
              ? `Awaiting Telegram verification on ${device.osName}...`
              : 'Awaiting WhatsApp message...'}
          </span>
        </div>

        <div
          className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs shrink-0 ${
            timeLeftSec < 60
              ? 'bg-red-50 text-red-700 border border-red-200/80'
              : 'bg-[#e8f8ee] text-emerald-950 border border-emerald-200/60'
          }`}
        >
          <Clock className={`size-3.5 ${timeLeftSec < 60 ? 'text-red-600' : 'text-emerald-800'}`} />
          <span className="font-medium">Expires in</span>
          <span className="font-mono font-bold tabular-nums">{formatTime(timeLeftSec)}</span>
        </div>
      </div>

      {/* WhatsApp Automated OTP Verification Card */}
      {!isTelegram && (
        <form
          onSubmit={handleOtpSubmit}
          className="relative overflow-hidden rounded-[26px] border border-slate-200/80 bg-gradient-to-br from-white via-[#f7fdf9] to-[#ecf9f1] p-5 sm:p-6 shadow-[0_18px_45px_-15px_rgba(16,185,129,0.18),0_4px_12px_-2px_rgba(15,23,42,0.04)] space-y-5"
        >
          {/* Decorative Soft Botanical Leaves (Top-Right & Bottom-Left) */}
          <svg
            aria-hidden="true"
            viewBox="0 0 120 120"
            className="pointer-events-none absolute -top-3 -right-3 w-28 h-28 text-emerald-500/15"
            fill="currentColor"
          >
            <path d="M112 8C78 14 54 34 48 68c32-4 58-24 64-60ZM68 38c-22 6-38 22-42 44 22-4 38-20 42-44Z" />
          </svg>
          <svg
            aria-hidden="true"
            viewBox="0 0 120 120"
            className="pointer-events-none absolute -bottom-4 -left-4 w-28 h-28 text-emerald-500/15"
            fill="currentColor"
          >
            <path d="M8 112c34-6 58-26 64-60-32 4-58 24-64 60ZM52 82c22-6 38-22 42-44-22 4-38 20-42 44Z" />
          </svg>

          {/* Header Row with 3D WhatsApp Badge & Phone Pill */}
          <div className="relative flex items-start gap-4">
            <WhatsApp3DBadge />

            <div className="min-w-0 flex-1 border-l border-slate-200/75 pl-4 space-y-1.5">
              <div className="space-y-1">
                <h4 className="text-[15px] sm:text-base font-extrabold tracking-tight text-slate-900 leading-snug">
                  Code sent via WhatsApp
                </h4>
                <div className="flex flex-wrap items-center gap-1.5 text-sm sm:text-[15px] font-bold text-slate-900">
                  <span>to</span>
                  <span
                    data-ph-mask="true"
                    className="ph-no-capture inline-flex items-center rounded-full bg-[#dcfce7] border border-emerald-200/80 px-2.5 py-0.5 font-mono text-xs sm:text-[13px] font-bold text-emerald-950"
                  >
                    {formatPhoneDisplay(phoneNumber)}
                  </span>
                </div>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                {waitLeftSec > 0 ? (
                  <>
                    Queue position <strong>#{queuePosition}</strong> — estimated delivery in{' '}
                    <strong className="font-mono text-emerald-900">{formatTime(waitLeftSec)}</strong>. Enter
                    the 6-digit code once it arrives.
                  </>
                ) : (
                  'Your 6-digit verification code should arrive on WhatsApp now. Enter it below to continue.'
                )}
              </p>
            </div>
          </div>

          {otpError && (
            <div
              key={isWrongOtpError ? `wrong-otp-${wrongOtpNonce}` : 'otp-error'}
              role="alert"
              data-wrong-otp-alert={isWrongOtpError ? 'true' : undefined}
              className={`relative rounded-2xl border p-3 text-xs font-semibold text-red-700 animate-in fade-in ${
                isWrongOtpError
                  ? 'border-red-300 bg-red-50/95 shadow-[0_10px_24px_-10px_rgba(220,38,38,0.28)]'
                  : 'border-red-200 bg-red-50/90'
              }`}
            >
              <div className={isWrongOtpError ? 'flex items-center gap-3' : undefined}>
                {isWrongOtpError && (
                  <WrongPasswordCharacter
                    active
                    inline
                    triggerNonce={wrongOtpNonce}
                    className="shrink-0 lg:hidden"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  {isWrongOtpError && (
                    <div className="inline-flex items-center gap-1 rounded-full bg-red-100 border border-red-200 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-red-700">
                      <ShieldAlert className="size-3" />
                      <span>Incorrect Code</span>
                    </div>
                  )}
                  <p>{otpError}</p>
                </div>
              </div>
            </div>
          )}

          {/* 6-Digit Animated OTP Slots + Equalizer Status Pill */}
          <div className="relative">
            <InputOtp10
              value={otpInput}
              onChange={handleOtpChange}
              disabled={otpSubmitting}
              autoFocus
            />
          </div>

          {/* Bottom Pill Actions */}
          <div className="relative flex items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={otpSubmitting || otpInput.trim().length < 4}
              className="group relative flex-1 flex items-center justify-between rounded-full bg-gradient-to-r from-[#22c55e] via-[#10b981] to-[#059669] py-3.5 px-5 text-xs sm:text-sm font-bold text-white shadow-[0_12px_24px_-6px_rgba(16,185,129,0.55)] hover:brightness-105 active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed transition-all cursor-pointer"
            >
              <ShieldCheck className="size-4.5 shrink-0 opacity-95" />
              <span>{otpSubmitting ? 'Verifying...' : 'Verify WhatsApp Code'}</span>
              <ArrowRight className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="rounded-full border border-slate-200/90 bg-white py-3.5 px-5 text-xs sm:text-sm font-bold text-slate-800 shadow-sm hover:bg-slate-50 active:scale-[0.99] transition-all cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Mismatch Warning Alert */}
      {isMismatch && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1 animate-in fade-in">
          <div className="flex items-center gap-1.5 font-bold text-amber-800">
            <ShieldAlert className="size-4 text-amber-600 shrink-0" />
            <span>Phone Number Mismatch Detected (Attempt {attempts} of 3)</span>
          </div>
          <p className="text-[11px] text-amber-800/90 leading-relaxed">
            The message was sent from{' '}
            <strong className="font-mono">
              {actualSenderPhone ? formatPhoneDisplay(actualSenderPhone) : 'different account'}
            </strong>
            , but you requested verification for{' '}
            <strong className="font-mono">{formatPhoneDisplay(phoneNumber)}</strong>. For security,
            both numbers must be identical.
          </p>
        </div>
      )}

      {/* Max Attempts Error Alert */}
      {isMaxAttempts && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900 space-y-1 animate-in fade-in">
          <div className="flex items-center gap-1.5 font-bold text-red-800">
            <AlertTriangle className="size-4 text-red-600 shrink-0" />
            <span>Verification Locked (3 Attempts Exceeded)</span>
          </div>
          <p className="text-[11px] text-red-800/90 leading-relaxed">
            Multiple mismatch attempts were made. This challenge has been terminated to protect your account.
          </p>
        </div>
      )}

      {/* TELEGRAM 1-TAP INSTRUCTIONS CARD */}
      {isTelegram && (
        <div className="rounded-2xl border border-sky-100 bg-sky-50/50 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold text-sky-900">
              {device.isDesktop ? (
                <Laptop className="size-4 text-[#229ED9]" />
              ) : (
                <Smartphone className="size-4 text-[#229ED9]" />
              )}
              <span>1-Tap SIM & Desktop Verification</span>
            </div>
            <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800 uppercase tracking-wider">
              {device.isMac
                ? '🖥️ Mac Telegram Desktop'
                : device.isWindows
                  ? '💻 Windows Telegram Desktop'
                  : device.isMobile
                    ? '📱 Mobile Telegram App'
                    : '🖥️ Telegram Desktop'}
            </span>
          </div>

          <div className="space-y-2 text-xs text-slate-700">
            <div className="flex items-start gap-2">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#229ED9] text-[11px] font-bold text-white">
                1
              </span>
              <p className="text-[11px] leading-snug pt-0.5">
                Telegram will open automatically on your {device.osName}. If Chrome prompts{' '}
                <strong>"Open Telegram?"</strong>, click <strong>Open Telegram</strong> and tap{' '}
                <strong>START</strong>.
              </p>
            </div>
            <div className="flex items-start gap-2">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#229ED9] text-[11px] font-bold text-white">
                2
              </span>
              <p className="text-[11px] leading-snug pt-0.5">
                Tap <strong>"📱 Verify My Phone Number"</strong> inside Telegram. Once confirmed,
                this page signs you in automatically.
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-white/80 border border-sky-200/60 p-2.5 text-[11px] text-slate-600">
            Verifying:{' '}
            <span className="font-mono font-bold text-slate-900">
              {formatPhoneDisplay(phoneNumber)}
            </span>
          </div>
        </div>
      )}

      {/* Action Buttons (Telegram 1-Tap only) */}
      {isTelegram && targetUrl && !isMaxAttempts && (
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => openTelegramApp(telegramUrl, telegramAppUrl)}
            className="w-full flex items-center justify-center gap-2 rounded-xl py-3.5 text-xs font-bold text-white shadow-md hover:shadow-lg transition-all active:scale-[0.99] cursor-pointer bg-[#229ED9] hover:bg-[#1e8ec3]"
          >
            <Send className="size-4" />
            <span>{primaryActionLabel}</span>
            <ExternalLink className="size-3.5" />
          </button>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 text-center">
            <span>App didn't open?</span>
            <a
              href={targetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold underline transition-colors inline-flex items-center gap-0.5 text-[#229ED9] hover:text-[#1b80af]"
            >
              <span>Open in browser (t.me)</span>
              <ExternalLink className="size-2.5" />
            </a>
          </div>
        </div>
      )}

      {/* Desktop QR Code Accordion (Telegram only) */}
      {isTelegram && targetUrl && !isMaxAttempts && (
        <div className="pt-1 text-center">
          <button
            type="button"
            onClick={() => setShowQr(!showQr)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <QrCode className="size-3.5 text-slate-500" />
            <span>{showQr ? 'Hide QR Code' : 'On Desktop? Scan QR with your phone'}</span>
          </button>

          {showQr && (
            <div className="mt-3 flex flex-col items-center justify-center p-3.5 rounded-2xl bg-white border border-slate-200 shadow-sm animate-in fade-in zoom-in-95">
              <img
                src={qrImageUrl}
                alt="Telegram QR Code"
                className="size-36 rounded-lg border border-slate-100"
              />
              <p className="mt-2 text-[11px] text-slate-500 font-medium">
                Point your phone's camera at this code to open Telegram instantly.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Cancel Navigation (Telegram only — WhatsApp already has Cancel pill inside the card) */}
      {isTelegram && (
        <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors py-1 cursor-pointer"
          >
            <ArrowLeft className="size-3" />
            <span>Change phone number / Cancel</span>
          </button>
        </div>
      )}
    </div>
  )
}
