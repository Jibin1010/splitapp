'use client'

import * as React from 'react'
import Link from 'next/link'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserCircle2,
  X,
} from 'lucide-react'
import {
  SESSION_EXPIRED_EVENT,
  SESSION_EXPIRED_MESSAGE,
  getStoredUser,
  getUnifiedProfile,
  handleSessionExpired,
  logout,
  saveStoredUser,
  syncGoogleUserToCloud,
  type AuthUser,
} from '@/lib/auth'
import {
  formatNameFromEmail,
  isGmailEmail,
  markTelegramLoginUnlocked,
  pickBestDisplayName,
} from '@/lib/auth-validation'
import { formatPhoneDisplay } from '@/lib/phone-verification/phone'
import { saveActivePersonId } from '@/lib/storage'
import { PhoneVerificationCard } from '@/components/PhoneVerification'
import {
  PeekingGirlCharacter,
  useWaOtpPeekActive,
} from '@/components/PhoneVerification/PeekingGirlCharacter'
import {
  WrongPasswordCharacter,
  useWrongPasswordErrorActive,
} from '@/components/auth/WrongPasswordCharacter'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface GateUserState {
  id: string
  name: string
  email: string
  phone: string | null
  hasGoogle: boolean
  hasGmail: boolean
  hasPhone: boolean
}

export interface VerificationGateProps {
  /** Force checking `/api/cloud-auth/me` even in Vitest without local session hints. */
  alwaysCheckServer?: boolean
}

export function VerificationGate({ alwaysCheckServer = false }: VerificationGateProps) {
  const [gateUser, setGateUser] = React.useState<GateUserState | null>(null)
  const [googleLoading, setGoogleLoading] = React.useState(false)
  const [loggingOut, setLoggingOut] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null)
  const [bannerDismissed, setBannerDismissed] = React.useState(false)
  const [optionalLinkModalOpen, setOptionalLinkModalOpen] = React.useState(false)
  const waOtpPeekActive = useWaOtpPeekActive()
  const wrongPasswordState = useWrongPasswordErrorActive()
  const [sessionExpiredOpen, setSessionExpiredOpen] = React.useState(false)
  const [pendingMergeEmail, setPendingMergeEmail] = React.useState<string | null>(null)
  const [pendingOAuthPayload, setPendingOAuthPayload] = React.useState<{
    accessToken?: string
    profile?: any
    linkMode?: boolean
  } | null>(null)
  const sessionExpiredHandledRef = React.useRef(false)

  const checkVerificationStatus = React.useCallback(async () => {
    const hasCookieHint =
      typeof document !== 'undefined' && document.cookie.includes('cloud_session_active=1')
    const localUser = getStoredUser()
    const hadLocalSession = Boolean(localUser || hasCookieHint)

    if (
      process.env.NODE_ENV === 'test' &&
      !alwaysCheckServer &&
      !localUser &&
      !hasCookieHint
    ) {
      setGateUser(null)
      return
    }

    try {
      const res = await getUnifiedProfile()
      if (!res?.authenticated || !res?.user) {
        setGateUser(null)
        if (!res?.networkError && (res?.sessionExpired || res?.code === 'SESSION_EXPIRED' || hadLocalSession)) {
          setSessionExpiredOpen(true)
          if (!sessionExpiredHandledRef.current) {
            sessionExpiredHandledRef.current = true
            handleSessionExpired()
          }
        }
        return
      }
      sessionExpiredHandledRef.current = false
      setSessionExpiredOpen(false)

      const resolvedPhone =
        res.unified?.phone?.e164Phone ?? res.phone ?? res.user.phone ?? null
      const resolvedHasGoogle = Boolean(
        res.hasGoogle ?? res.user.hasGoogle ?? res.unified?.google?.email
      )
      const resolvedEmail =
        res.unified?.google?.email ||
        res.unified?.credentials?.email ||
        res.user.email ||
        ''
      const resolvedHasGmail = Boolean(
        res.hasGmail ?? res.user.hasGmail ?? isGmailEmail(resolvedEmail)
      )
      const resolvedName =
        pickBestDisplayName(
          res.user.displayName,
          res.unified?.profile?.displayName,
          localUser?.name,
          formatNameFromEmail(resolvedEmail)
        ) || 'User'

      if (resolvedPhone || res.hasTelegram || res.user?.hasTelegram) {
        markTelegramLoginUnlocked()
      }

      setGateUser({
        id: res.user.id || res.unified?.identityId || localUser?.id || '',
        name: resolvedName,
        email: resolvedEmail,
        phone: resolvedPhone,
        hasGoogle: resolvedHasGoogle,
        hasGmail: resolvedHasGmail,
        hasPhone: Boolean(resolvedPhone),
      })
    } catch {
      // Keep current state if offline
    }
  }, [alwaysCheckServer])

  React.useEffect(() => {
    void checkVerificationStatus()

    const handleUserUpdated = (event: Event) => {
      const detail = (event as CustomEvent)?.detail
      if (!detail && sessionExpiredHandledRef.current) {
        return
      }
      if (detail) {
        sessionExpiredHandledRef.current = false
        setSessionExpiredOpen(false)
      }
      void checkVerificationStatus()
    }
    const onSessionExpired = () => {
      sessionExpiredHandledRef.current = true
      setGateUser(null)
      setSessionExpiredOpen(true)
    }
    window.addEventListener('splitledger:user-updated', handleUserUpdated)
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired)
    return () => {
      window.removeEventListener('splitledger:user-updated', handleUserUpdated)
      window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired)
    }
  }, [checkVerificationStatus])

  const missingStep: 'verify-telegram' | 'verify-google' | null = React.useMemo(() => {
    if (!gateUser) return null
    const hasPrimary = Boolean(gateUser.hasGoogle || gateUser.hasGmail)
    if (hasPrimary && !gateUser.hasPhone) return 'verify-telegram'
    if (gateUser.hasPhone && !hasPrimary) return 'verify-google'
    return null
  }, [gateUser])

  const handleConnectGoogle = () => {
    if (typeof window === 'undefined') return
    setError(null)
    setSuccessMsg(null)

    const clientId =
      process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
      '683073470249-2jfttvl111jep9huk95ma5a5860vs8kb.apps.googleusercontent.com'

    const launchOAuth = () => {
      const google = (window as unknown as { google?: any }).google
      if (!google?.accounts?.oauth2) {
        setError('Connecting to Google services... Please click Connect Google again.')
        return
      }

      setGoogleLoading(true)
      try {
        const client = google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: 'openid email profile',
          callback: async (tokenResponse: any) => {
            if (tokenResponse.error) {
              setGoogleLoading(false)
              if (tokenResponse.error === 'access_denied') {
                setError('Google connection was cancelled.')
              } else {
                setError(`Google error: ${tokenResponse.error_description || tokenResponse.error}`)
              }
              return
            }

            if (tokenResponse.access_token) {
              try {
                const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                  headers: { Authorization: `Bearer ${tokenResponse.access_token}` },
                })
                if (!res.ok) {
                  throw new Error('Failed to retrieve Google profile data.')
                }
                const profile = await res.json()

                const cloudSync = await syncGoogleUserToCloud({
                  accessToken: tokenResponse.access_token,
                  profile,
                  linkMode: true,
                })

                if (!cloudSync.success || !cloudSync.user) {
                  if (cloudSync.code === 'DUPLICATE_GOOGLE_ACCOUNT') {
                    setPendingOAuthPayload({
                      accessToken: tokenResponse.access_token,
                      profile,
                      linkMode: true,
                    })
                    setPendingMergeEmail(cloudSync.duplicateEmail || profile?.email || null)
                    setGoogleLoading(false)
                    return
                  }
                  throw new Error(cloudSync.error || 'Could not link Google account.')
                }

                setPendingMergeEmail(null)
                setPendingOAuthPayload(null)
                const realUser: AuthUser = cloudSync.user
                saveStoredUser(realUser)
                saveActivePersonId(realUser.id)
                setGoogleLoading(false)
                setSuccessMsg(`Google (${realUser.email}) connected!`)
                await checkVerificationStatus()
              } catch (err: any) {
                setGoogleLoading(false)
                setError(err?.message || 'Failed to connect Google account.')
              }
            } else {
              setGoogleLoading(false)
            }
          },
          error_callback: (err: any) => {
            setGoogleLoading(false)
            if (err?.type === 'popup_closed') {
              setError('Google sign-in popup was closed.')
            } else {
              setError(`Google sign-in: ${err?.message || 'closed'}`)
            }
          },
        })

        client.requestAccessToken({ prompt: 'select_account' })
      } catch (err: any) {
        setGoogleLoading(false)
        setError(err?.message || 'Could not launch Google sign-in.')
      }
    }

    if (!(window as any).google?.accounts?.oauth2) {
      const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]')
      if (!existing) {
        const script = document.createElement('script')
        script.src = 'https://accounts.google.com/gsi/client'
        script.async = true
        script.onload = () => launchOAuth()
        script.onerror = () => setError('Failed to load Google SDK. Check network or ad-blocker.')
        document.body.appendChild(script)
      } else {
        launchOAuth()
      }
    } else {
      launchOAuth()
    }
  }

  const handleConfirmMerge = async () => {
    if (!pendingOAuthPayload) return
    setGoogleLoading(true)
    setError(null)
    try {
      const cloudSync = await syncGoogleUserToCloud({
        accessToken: pendingOAuthPayload.accessToken,
        profile: pendingOAuthPayload.profile,
        linkMode: true,
        confirmMerge: true,
      })
      if (!cloudSync.success || !cloudSync.user) {
        throw new Error(cloudSync.error || 'Could not merge Google account.')
      }
      const realUser: AuthUser = cloudSync.user
      saveStoredUser(realUser)
      saveActivePersonId(realUser.id)
      setPendingMergeEmail(null)
      setPendingOAuthPayload(null)
      setGoogleLoading(false)
      setSuccessMsg(`Google (${realUser.email}) merged & linked onto your existing account!`)
      await checkVerificationStatus()
    } catch (err: any) {
      setGoogleLoading(false)
      setError(err?.message || 'Failed to merge Google account.')
    }
  }

  const handleLogout = async () => {
    setLoggingOut(true)
    await logout()
    setGateUser(null)
    setPendingMergeEmail(null)
    setPendingOAuthPayload(null)
    setLoggingOut(false)
    if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'test') {
      window.location.href = '/login'
    }
  }

  if (sessionExpiredOpen) {
    return (
      <Dialog open onOpenChange={(open) => !open && setSessionExpiredOpen(false)}>
        <DialogContent
          className="max-w-md border-amber-200 bg-white p-6"
          overlayClassName="bg-slate-950/60 backdrop-blur-md"
        >
          <DialogHeader>
            <div className="mb-1 inline-flex w-fit items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
              <AlertCircle className="size-3.5 text-amber-600" />
              <span>Session Expired</span>
            </div>
            <DialogTitle className="text-base font-extrabold text-slate-950">
              Session Expired — Log In Again
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-slate-600">
              {SESSION_EXPIRED_MESSAGE}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-2 pt-2">
            <Link
              href="/login?expired=1"
              onClick={() => setSessionExpiredOpen(false)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-950 py-2.5 px-4 text-xs font-bold text-white hover:bg-black transition-colors"
            >
              <span>Log In Again →</span>
            </Link>
            <button
              type="button"
              onClick={() => setSessionExpiredOpen(false)}
              className="w-full rounded-xl border border-slate-200 bg-white py-2 px-4 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Continue as Guest
            </button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  if (!missingStep || !gateUser) {
    return null
  }

  // Rule: Google verified, Telegram not linked -> Google login ALLOWED!
  // Show a non-blocking, dismissible banner recommending Telegram linking from Profile (no blocking gate).
  if (missingStep === 'verify-telegram') {
    return (
      <>
        {!bannerDismissed && (
          <div
            role="region"
            aria-label="Telegram Link Recommendation"
            className="no-print sticky top-0 z-30 border-b border-sky-200 bg-sky-50/95 px-4 py-2.5 backdrop-blur-md"
          >
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 text-xs text-sky-950">
              <div className="flex items-center gap-2 min-w-0">
                <Smartphone className="size-4 shrink-0 text-[#229ED9]" />
                <p className="truncate sm:whitespace-normal">
                  <strong>Telegram not linked:</strong> You&apos;re signed in with {gateUser.hasGoogle ? 'Google' : 'Gmail'} ({gateUser.email || gateUser.name}). Verify Telegram once to unlock 1-Tap Telegram login.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setOptionalLinkModalOpen(true)}
                  className="rounded-lg bg-[#229ED9] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#1e8ec3] transition-colors cursor-pointer"
                >
                  Link Telegram
                </button>
                <Link
                  href="/profile"
                  className="rounded-lg border border-sky-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-sky-900 hover:bg-sky-100/60 transition-colors"
                >
                  Open Profile
                </Link>
                <button
                  type="button"
                  aria-label="Dismiss Telegram reminder"
                  onClick={() => setBannerDismissed(true)}
                  className="rounded-lg p-1 text-sky-700 hover:bg-sky-200/60 transition-colors cursor-pointer"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        <Dialog open={optionalLinkModalOpen} onOpenChange={setOptionalLinkModalOpen}>
          <DialogContent className="max-w-md border-slate-200 bg-white p-6 sm:overflow-visible">
            {!wrongPasswordState.active && (
              <PeekingGirlCharacter active={waOtpPeekActive && optionalLinkModalOpen} />
            )}
            <WrongPasswordCharacter
              active={wrongPasswordState.active && optionalLinkModalOpen}
              triggerNonce={wrongPasswordState.nonce}
            />
            <DialogHeader>
              <DialogTitle className="text-base font-extrabold text-slate-950">
                Link Telegram Account
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed text-slate-600">
                Verify your Telegram phone number to enable login via both Google and Telegram on your SplitLedger account.
              </DialogDescription>
            </DialogHeader>
            <PhoneVerificationCard
              showNameInput={false}
              redirectOnSuccess={false}
              onSuccess={() => {
                setOptionalLinkModalOpen(false)
                void checkVerificationStatus()
              }}
            />
          </DialogContent>
        </Dialog>
      </>
    )
  }

  const isConflictError =
    error &&
    (error.includes('two Google') ||
      error.includes('already connected') ||
      error.includes('Profile Settings'))

  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent
        hideClose
        overlayClassName="bg-slate-950/60 backdrop-blur-md"
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        className="max-w-md border-slate-200 bg-white p-6"
      >
        <DialogHeader className="pr-0">
          <div className="mb-1 inline-flex w-fit items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
            <ShieldCheck className="size-3.5 text-amber-600" />
            <span>Existing Account Migration Required</span>
          </div>
          <DialogTitle className="text-base font-extrabold text-slate-950">
            Connect Your Google Account
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-slate-600">
            You verified Telegram ({gateUser.phone ? formatPhoneDisplay(gateUser.phone) : 'SIM'}). Attach 1 Google account to your existing SplitLedger UUID to preserve your bills and complete migration.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-[11px] text-slate-700 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
            <span className="truncate font-semibold">
              {`Telegram: ${gateUser.phone ? formatPhoneDisplay(gateUser.phone) : 'Verified'}`}
            </span>
          </div>
          <span className="shrink-0 rounded-md bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 border border-slate-200">
            1 Phone = 1 Google
          </span>
        </div>

        {error && (
          <div
            role="alert"
            className={`rounded-xl p-3 text-xs font-medium ${
              isConflictError
                ? 'bg-amber-50 border border-amber-300 text-amber-900 space-y-1'
                : 'flex items-start gap-2 bg-red-50 border border-red-200/80 text-red-700'
            }`}
          >
            {isConflictError ? (
              <>
                <div className="flex items-center gap-1.5 font-bold text-amber-800">
                  <ShieldAlert className="size-4 shrink-0 text-amber-600" />
                  <span>Account Protection: 1 Phone = 1 Google Account</span>
                </div>
                <p className="text-[11px] leading-relaxed text-amber-800/90">{error}</p>
              </>
            ) : (
              <>
                <AlertCircle className="size-4 shrink-0 text-red-600 mt-0.5" />
                <span>{error}</span>
              </>
            )}
          </div>
        )}

        {pendingMergeEmail && pendingOAuthPayload && (
          <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-3 text-xs text-amber-950 space-y-2">
            <p className="font-bold text-amber-900">
              Existing Google Account Found ({pendingMergeEmail})
            </p>
            <p className="text-[11px] leading-relaxed text-amber-900/90">
              A separate SplitLedger account exists for <strong>{pendingMergeEmail}</strong> without Telegram linked. Confirm safe merge to attach it onto your existing Telegram UUID and keep your bills &amp; history.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleConfirmMerge}
                disabled={googleLoading}
                className="flex-1 rounded-lg bg-amber-600 py-1.5 px-2.5 text-[11px] font-bold text-white hover:bg-amber-700 cursor-pointer disabled:opacity-60"
              >
                {googleLoading ? 'Merging...' : 'Confirm Safe Merge & Connect Google'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingMergeEmail(null)
                  setPendingOAuthPayload(null)
                }}
                disabled={googleLoading}
                className="rounded-lg border border-amber-300 bg-white py-1.5 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100/60 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {successMsg && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border border-emerald-200/80 p-3 text-xs font-medium text-emerald-800">
            <Check className="size-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        <div className="space-y-3">
          <div className="rounded-xl border border-blue-200/80 bg-[#EFF5FF] p-3 text-[11px] leading-relaxed text-slate-900 flex items-start gap-2">
            <Smartphone className="size-4 shrink-0 text-[#2563EB] mt-0.5" />
            <span>
              One phone number cannot be connected to two Google accounts. Link the Google account you want permanently paired with this number.
            </span>
          </div>

          <button
            type="button"
            onClick={handleConnectGoogle}
            disabled={googleLoading}
            className="w-full flex items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white py-3 px-4 text-xs font-bold text-slate-800 hover:bg-slate-50 transition-colors shadow-xs cursor-pointer disabled:opacity-60"
          >
            {googleLoading ? (
              <span className="inline-block size-4 animate-spin rounded-full border-2 border-slate-400 border-t-transparent" />
            ) : (
              <svg className="size-4" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                />
              </svg>
            )}
            <span>{googleLoading ? 'Connecting Google...' : 'Connect Google Account'}</span>
          </button>
        </div>

        <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
          <Link
            href="/profile"
            className="inline-flex items-center gap-1.5 font-semibold text-slate-600 hover:text-slate-900"
          >
            <UserCircle2 className="size-3.5" />
            <span>Open Profile</span>
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="inline-flex items-center gap-1.5 font-semibold text-rose-600 hover:text-rose-700 cursor-pointer disabled:opacity-50"
          >
            <LogOut className="size-3.5" />
            <span>{loggingOut ? 'Signing out...' : 'Log Out'}</span>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

