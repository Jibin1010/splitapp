'use client'

import * as React from 'react'
import Link from 'next/link'
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  LogIn,
  LogOut,
  Mail,
  Phone,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Unlink,
  User,
  UserCircle2,
} from 'lucide-react'
import {
  AuthUser,
  SESSION_EXPIRED_EVENT,
  SESSION_EXPIRED_MESSAGE,
  VerificationStatsSummary,
  getStoredUser,
  getUnifiedProfile,
  handleSessionExpired,
  logout,
  saveStoredUser,
  syncGoogleUserToCloud,
  unlinkPhoneFromAccount,
  updateCloudDisplayName,
} from '@/lib/auth'
import {
  formatNameFromEmail,
  isEmailLikeName,
  isGmailEmail,
  markTelegramLoginUnlocked,
  pickBestDisplayName,
} from '@/lib/auth-validation'
import { formatPhoneDisplay } from '@/lib/phone-verification/phone'
import { saveActivePersonId } from '@/lib/storage'
import { BillStoreProvider, useBillStore } from '@/lib/store'
import { PhoneVerificationCard } from '@/components/PhoneVerification'
import {
  PeekingGirlCharacter,
  useWaOtpPeekActive,
} from '@/components/PhoneVerification/PeekingGirlCharacter'
import {
  WrongPasswordCharacter,
  useWrongPasswordErrorActive,
} from '@/components/auth/WrongPasswordCharacter'
import { Sidebar, MobileNav } from '@/components/layout/sidebar'
import { SettingsDialog } from '@/components/dashboard/settings-dialog'
import { HistoryDialog } from '@/components/dashboard/history-dialog'
import { PersonAvatar } from '@/components/ui/person-avatar'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export function ProfilePageView() {
  return (
    <BillStoreProvider>
      <ProfilePageShell />
    </BillStoreProvider>
  )
}

export function ProfilePageShell() {
  const { state, dispatch, activePerson } = useBillStore()

  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [settingsOpen, setSettingsOpen] = React.useState(false)

  const [user, setUser] = React.useState<AuthUser | null>(null)
  const [nameInput, setNameInput] = React.useState('')
  const [attachedPhone, setAttachedPhone] = React.useState<string | null>(null)
  const [accountEmail, setAccountEmail] = React.useState<string | null>(null)
  const [authProvider, setAuthProvider] = React.useState<'google' | 'email' | 'phone' | null>(null)
  const [hasGoogle, setHasGoogle] = React.useState(false)
  const [hasGmail, setHasGmail] = React.useState(false)
  const [hasTelegram, setHasTelegram] = React.useState(false)
  const [telegramUsername, setTelegramUsername] = React.useState<string | null>(null)
  const [verificationStats, setVerificationStats] = React.useState<VerificationStatsSummary | null>(null)

  const [loading, setLoading] = React.useState(false)
  const [savingName, setSavingName] = React.useState(false)
  const [linkingGoogle, setLinkingGoogle] = React.useState(false)
  const [unlinking, setUnlinking] = React.useState(false)
  const [loggingOut, setLoggingOut] = React.useState(false)
  const [connectPhoneOpen, setConnectPhoneOpen] = React.useState(false)
  const waOtpPeekActive = useWaOtpPeekActive()
  const wrongPasswordState = useWrongPasswordErrorActive()
  const [confirmUnlinkOpen, setConfirmUnlinkOpen] = React.useState(false)
  const [confirmLogoutOpen, setConfirmLogoutOpen] = React.useState(false)
  const [pendingMergeEmail, setPendingMergeEmail] = React.useState<string | null>(null)
  const [pendingOAuthPayload, setPendingOAuthPayload] = React.useState<{
    accessToken?: string
    profile?: any
    linkMode?: boolean
  } | null>(null)
  const [notice, setNotice] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [sessionExpiredBanner, setSessionExpiredBanner] = React.useState(false)

  const activePersonNameRef = React.useRef(activePerson?.name)
  activePersonNameRef.current = activePerson?.name

  const loadProfile = React.useCallback(async () => {
    const hasCookieHint =
      typeof document !== 'undefined' && document.cookie.includes('cloud_session_active=1')
    const localUser = getStoredUser()
    const hadLocalSession = Boolean(localUser || hasCookieHint)
    setUser(localUser)
    if (localUser?.name) setNameInput(localUser.name)
    setAttachedPhone(localUser?.phone || null)
    setAccountEmail(localUser?.email || null)

    setLoading(true)
    try {
      const res = await getUnifiedProfile()
      if (res.authenticated && res.user) {
        setSessionExpiredBanner(false)
        setVerificationStats(res.verificationStats || null)
        const u = res.unified
        const resolvedPhone = u?.phone?.e164Phone ?? res.phone ?? res.user.phone ?? null
        const resolvedEmail = u?.google?.email || u?.credentials?.email || res.user.email || ''
        const resolvedName =
          pickBestDisplayName(
            res.user.displayName,
            u?.profile?.displayName,
            localUser?.name,
            formatNameFromEmail(resolvedEmail)
          ) || 'User'

        const resolvedHasGoogle = Boolean(res.hasGoogle ?? res.user.hasGoogle ?? u?.google?.email)
        const resolvedHasGmail = Boolean(
          res.hasGmail ?? res.user.hasGmail ?? isGmailEmail(resolvedEmail)
        )
        const resolvedTelegramUsername =
          u?.telegram?.telegramUsername ?? res.telegram?.telegramUsername ?? res.user.telegramUsername ?? null
        const resolvedHasTelegram = Boolean(
          res.hasTelegram ?? res.user.hasTelegram ?? u?.telegram?.telegramUserId ?? res.telegram?.telegramUserId
        )

        if (resolvedPhone || resolvedHasTelegram) {
          markTelegramLoginUnlocked()
        }

        setAttachedPhone(resolvedPhone)
        setAccountEmail(resolvedEmail || null)
        setHasGoogle(resolvedHasGoogle)
        setHasGmail(resolvedHasGmail)
        setHasTelegram(resolvedHasTelegram)
        setTelegramUsername(resolvedTelegramUsername)
        setNameInput(resolvedName)

        if (resolvedHasGoogle) {
          setAuthProvider('google')
        } else if (u?.credentials?.email || resolvedHasGmail) {
          setAuthProvider('email')
        } else if (resolvedPhone) {
          setAuthProvider('phone')
        } else {
          setAuthProvider(null)
        }

        const mergedUser: AuthUser = {
          id: res.user.id || u?.identityId || localUser?.id || '',
          name: resolvedName,
          email: resolvedEmail,
          photo: res.user.avatarUrl ?? u?.profile?.avatarUrl ?? localUser?.photo ?? null,
          phone: resolvedPhone,
          hasGoogle: resolvedHasGoogle,
          hasGmail: resolvedHasGmail,
          hasTelegram: resolvedHasTelegram,
          telegramUserId: u?.telegram?.telegramUserId ?? res.telegram?.telegramUserId ?? null,
          telegramUsername: resolvedTelegramUsername,
          createdAt: localUser?.createdAt || new Date().toISOString(),
        }
        if (mergedUser.id) {
          saveStoredUser(mergedUser)
          setUser(mergedUser)
        }
      } else if (!res.networkError && (res.sessionExpired || res.code === 'SESSION_EXPIRED' || hadLocalSession)) {
        handleSessionExpired()
        setUser(null)
        setVerificationStats(null)
        setAttachedPhone(null)
        setAccountEmail(null)
        setAuthProvider(null)
        setHasGoogle(false)
        setHasGmail(false)
        setHasTelegram(false)
        setTelegramUsername(null)
        setNameInput(activePersonNameRef.current || '')
        setSessionExpiredBanner(true)
      } else if (res.networkError && localUser) {
        const localHasGoogle = Boolean(localUser.hasGoogle)
        const localHasGmail = Boolean(localUser.hasGmail || isGmailEmail(localUser.email))
        setVerificationStats(null)
        setNameInput(localUser.name || '')
        setAttachedPhone(localUser.phone || null)
        setAccountEmail(localUser.email || null)
        setAuthProvider(localHasGoogle ? 'google' : localUser.email ? 'email' : 'phone')
        setHasGoogle(localHasGoogle)
        setHasGmail(localHasGmail)
        setHasTelegram(Boolean(localUser.hasTelegram))
        setTelegramUsername(localUser.telegramUsername || null)
      } else {
        setVerificationStats(null)
        setAttachedPhone(null)
        setAccountEmail(null)
        setAuthProvider(null)
        setHasGoogle(false)
        setHasGmail(false)
        setHasTelegram(false)
        setTelegramUsername(null)
        setNameInput(activePersonNameRef.current || '')
      }
    } catch {
      // keep local state if offline
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    loadProfile()

    const onSessionExpired = () => {
      setUser(null)
      setVerificationStats(null)
      setAttachedPhone(null)
      setAccountEmail(null)
      setAuthProvider(null)
      setHasGoogle(false)
      setHasGmail(false)
      setHasTelegram(false)
      setTelegramUsername(null)
      setNameInput(activePersonNameRef.current || '')
      setSessionExpiredBanner(true)
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired)
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired)
  }, [loadProfile])

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = nameInput.trim()
    if (clean.length < 2) {
      setNotice({ type: 'error', text: 'Display name must be at least 2 characters.' })
      return
    }
    if (isEmailLikeName(clean, accountEmail || user?.email) || !/[a-zA-Z]/.test(clean)) {
      setNotice({ type: 'error', text: 'Please enter your name (with letters), not an email address.' })
      return
    }

    setSavingName(true)
    setNotice(null)

    const result = await updateCloudDisplayName(clean)
    setSavingName(false)

    if (!result.success) {
      setNotice({ type: 'error', text: result.error || 'Could not save display name.' })
      return
    }

    const updatedName = result.displayName || clean
    setUser((prev) => (prev ? { ...prev, name: updatedName } : prev))

    const matchingPerson =
      state.bill.people.find((p) => p.id === user?.id) ||
      (activePerson && activePerson.name === user?.name ? activePerson : undefined)
    if (matchingPerson) {
      dispatch({ type: 'RENAME_PERSON', personId: matchingPerson.id, name: updatedName })
    }

    setNotice({ type: 'success', text: `Profile name updated to "${updatedName}".` })
  }

  const handleRemovePhone = async () => {
    setUnlinking(true)
    setNotice(null)

    try {
      const res = await unlinkPhoneFromAccount()
      setUnlinking(false)
      setConfirmUnlinkOpen(false)

      if (res.success) {
        setAttachedPhone(null)
        setHasTelegram(false)
        setTelegramUsername(null)
        setUser((prev) =>
          prev ? { ...prev, phone: null, hasTelegram: false, telegramUsername: null } : prev
        )
        setNotice({
          type: 'success',
          text: `Phone number ${res.unlinkedPhone || ''} was removed from your account. Status: Not Linked.`,
        })
        await loadProfile()
      } else {
        setNotice({
          type: 'error',
          text: res.error || 'Failed to remove phone number.',
        })
      }
    } catch (err: any) {
      setUnlinking(false)
      setConfirmUnlinkOpen(false)
      setNotice({
        type: 'error',
        text: err?.message || 'Network error occurred.',
      })
    }
  }

  const handleConnectGoogle = () => {
    if (typeof window === 'undefined') return
    setNotice(null)
    const clientId =
      process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
      '683073470249-2jfttvl111jep9huk95ma5a5860vs8kb.apps.googleusercontent.com'

    const launchOAuth = () => {
      const google = (window as unknown as { google?: any }).google
      if (!google?.accounts?.oauth2) {
        setNotice({ type: 'error', text: 'Connecting to Google services... Please click Connect Google again.' })
        return
      }

      setLinkingGoogle(true)
      try {
        const client = google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: 'openid email profile',
          callback: async (tokenResponse: any) => {
            if (tokenResponse.error) {
              setLinkingGoogle(false)
              if (tokenResponse.error !== 'access_denied') {
                setNotice({
                  type: 'error',
                  text: `Google error: ${tokenResponse.error_description || tokenResponse.error}`,
                })
              }
              return
            }

            if (tokenResponse.access_token) {
              try {
                const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                  headers: { Authorization: `Bearer ${tokenResponse.access_token}` },
                })
                if (!res.ok) throw new Error('Failed to fetch Google profile.')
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
                    setLinkingGoogle(false)
                    return
                  }
                  throw new Error(cloudSync.error || 'Failed to connect Google account.')
                }
                setPendingMergeEmail(null)
                setPendingOAuthPayload(null)
                saveStoredUser(cloudSync.user)
                saveActivePersonId(cloudSync.user.id)
                setUser(cloudSync.user)
                setNameInput(cloudSync.user.name)
                setHasGoogle(true)
                setAuthProvider('google')
                setAccountEmail(cloudSync.user.email)
                setNotice({
                  type: 'success',
                  text: `Google account (${cloudSync.user.email}) linked to your profile!`,
                })
                await loadProfile()
              } catch (err: any) {
                setNotice({ type: 'error', text: err?.message || 'Failed to connect Google account.' })
              } finally {
                setLinkingGoogle(false)
              }
            } else {
              setLinkingGoogle(false)
            }
          },
          error_callback: () => setLinkingGoogle(false),
        })
        client.requestAccessToken({ prompt: 'select_account' })
      } catch (err: any) {
        setLinkingGoogle(false)
        setNotice({ type: 'error', text: err?.message || 'Could not launch Google sign-in.' })
      }
    }

    if (!(window as any).google?.accounts?.oauth2) {
      const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]')
      if (!existing) {
        const script = document.createElement('script')
        script.src = 'https://accounts.google.com/gsi/client'
        script.async = true
        script.onload = () => launchOAuth()
        script.onerror = () =>
          setNotice({ type: 'error', text: 'Failed to load Google SDK. Check network or ad-blocker.' })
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
    setLinkingGoogle(true)
    setNotice(null)
    try {
      const cloudSync = await syncGoogleUserToCloud({
        accessToken: pendingOAuthPayload.accessToken,
        profile: pendingOAuthPayload.profile,
        linkMode: true,
        confirmMerge: true,
      })
      if (!cloudSync.success || !cloudSync.user) {
        throw new Error(cloudSync.error || 'Failed to merge Google account.')
      }
      saveStoredUser(cloudSync.user)
      saveActivePersonId(cloudSync.user.id)
      setUser(cloudSync.user)
      setNameInput(cloudSync.user.name)
      setHasGoogle(true)
      setAuthProvider('google')
      setAccountEmail(cloudSync.user.email)
      setPendingMergeEmail(null)
      setPendingOAuthPayload(null)
      setNotice({
        type: 'success',
        text: `Google account (${cloudSync.user.email}) merged & linked onto your existing profile!`,
      })
      await loadProfile()
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to merge Google account.' })
    } finally {
      setLinkingGoogle(false)
    }
  }

  const handleLogout = async () => {
    setLoggingOut(true)
    try {
      await logout()
      setUser(null)
      setAttachedPhone(null)
      setAuthProvider(null)
      setAccountEmail(null)
      setHasGoogle(false)
      setVerificationStats(null)
      setConfirmLogoutOpen(false)
      window.location.href = '/login'
    } catch (err: any) {
      setLoggingOut(false)
      setConfirmLogoutOpen(false)
      setNotice({ type: 'error', text: err?.message || 'Failed to log out.' })
    }
  }

  const displayTitle =
    pickBestDisplayName(
      user?.name,
      activePerson?.name,
      formatNameFromEmail(accountEmail || user?.email)
    ) || 'Guest User'
  const hasPrimaryIdentity = hasGoogle || hasGmail
  const methodBadge = user
    ? hasGoogle && attachedPhone
      ? 'Google + Telegram'
      : hasGmail && attachedPhone
        ? 'Gmail + Telegram'
        : authProvider === 'google'
          ? 'Google Account'
          : authProvider === 'email'
            ? hasGmail
              ? 'Gmail Account'
              : 'Email Account'
            : 'Telegram / Phone'
    : 'Guest Mode'

  return (
    <div id="top" className="print-reset min-h-screen lg:pl-64">
      <Sidebar
        activeNav="profile"
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Sticky Profile Header */}
      <header className="no-print sticky top-0 z-30 border-b border-border/80 bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <MobileNav
              activeNav="profile"
              onOpenHistory={() => setHistoryOpen(true)}
              onOpenSettings={() => setSettingsOpen(true)}
            />
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 text-lg sm:text-2xl font-extrabold tracking-tight text-foreground">
                <UserCircle2 className="size-6 text-sky-600 shrink-0" aria-hidden />
                <span>Profile</span>
              </h1>
              <p className="text-xs font-medium text-muted-foreground truncate">
                Manage your connected account, phone number binding, and verification history.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button variant="outline" size="sm" asChild className="gap-1.5 bg-white">
              <Link href="/split">
                <ArrowLeft className="size-3.5" />
                <span>Back to Split</span>
              </Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSettingsOpen(true)}
              className="hidden sm:inline-flex gap-1.5 bg-white cursor-pointer"
            >
              <Settings className="size-3.5" />
              <span>Settings</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl space-y-5 p-4 sm:p-6">
        {sessionExpiredBanner && (
          <section
            role="alert"
            className="rounded-2xl border border-amber-300 bg-amber-50/95 p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs animate-in fade-in"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="size-5 shrink-0 text-amber-600 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-amber-950">Session Expired — Please Log In Again</p>
                <p className="text-[11px] text-amber-900/90 leading-relaxed mt-0.5">
                  {SESSION_EXPIRED_MESSAGE}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              asChild
              className="h-8 px-3.5 text-xs font-bold bg-slate-950 hover:bg-black text-white shrink-0"
            >
              <Link href="/login?expired=1">Log In Again →</Link>
            </Button>
          </section>
        )}

        {notice && (
          <div
            role="status"
            className={`rounded-2xl p-3.5 text-xs font-medium flex items-center gap-2.5 animate-in fade-in ${
              notice.type === 'success'
                ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                : 'bg-red-50 border border-red-200 text-red-700'
            }`}
          >
            {notice.type === 'success' ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="size-4 shrink-0 text-red-600" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        {pendingMergeEmail && pendingOAuthPayload && (
          <section className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-amber-950">
                Existing Google Account Found ({pendingMergeEmail})
              </p>
              <p className="text-[11px] text-amber-900/90 leading-relaxed mt-0.5">
                A separate SplitLedger account exists for <strong>{pendingMergeEmail}</strong> without Telegram linked. Confirm safe merge to attach it onto your existing UUID and keep all your bills &amp; history.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                onClick={handleConfirmMerge}
                disabled={linkingGoogle}
                className="h-8 px-3 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
              >
                {linkingGoogle ? 'Merging...' : 'Confirm Safe Merge'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setPendingMergeEmail(null)
                  setPendingOAuthPayload(null)
                }}
                disabled={linkingGoogle}
                className="h-8 px-3 text-xs font-semibold bg-white cursor-pointer"
              >
                Cancel
              </Button>
            </div>
          </section>
        )}

        {user && ((hasPrimaryIdentity && !attachedPhone) || (attachedPhone && !hasPrimaryIdentity)) && (
          <section className="rounded-2xl border border-amber-300 bg-amber-50/80 p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start gap-2.5 min-w-0">
              <ShieldCheck className="size-5 shrink-0 text-amber-600 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-amber-950">
                  {hasPrimaryIdentity && !attachedPhone
                    ? 'Link Your Telegram Account'
                    : 'Complete Migration: Pair 1 Google Account'}
                </p>
                <p className="text-[11px] text-amber-900/80 leading-relaxed mt-0.5">
                  {hasPrimaryIdentity && !attachedPhone
                    ? 'Verify your Telegram number here to also log in via 1-Tap Telegram. Unlinked Telegram logins are blocked until connected.'
                    : 'Legacy Telegram accounts must pair 1 Google account onto your existing UUID. One phone number cannot be connected to two Google accounts.'}
                </p>
              </div>
            </div>
            {hasPrimaryIdentity && !attachedPhone ? (
              <Button
                type="button"
                size="sm"
                onClick={() => setConnectPhoneOpen(true)}
                className="h-8 px-3 text-xs font-bold bg-[#229ED9] hover:bg-[#1e8ec3] text-white shrink-0 cursor-pointer"
              >
                Verify Phone Now
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={handleConnectGoogle}
                disabled={linkingGoogle}
                className="h-8 px-3 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white shrink-0 cursor-pointer"
              >
                {linkingGoogle ? 'Connecting...' : 'Verify Google Now'}
              </Button>
            )}
          </section>
        )}

        {/* 1. PHONE NUMBER BINDING CARD (LINKED vs NOT LINKED) */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div
                className={`flex size-9 items-center justify-center rounded-xl border ${
                  attachedPhone
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-slate-100 border-slate-200 text-slate-500'
                }`}
              >
                <Smartphone className="size-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Phone Number</h2>
                <span className="text-[11px] text-slate-500 block">
                  {attachedPhone ? 'Hardware SIM binding' : 'Telegram (1-Tap SIM)'}
                </span>
              </div>
            </div>

            {attachedPhone ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-700 shadow-2xs">
                <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                Linked
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-bold text-amber-700 shadow-2xs">
                <span className="size-2 rounded-full bg-amber-500" />
                Not Linked
              </span>
            )}
          </div>

          {attachedPhone ? (
            <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    Linked Phone Number
                  </span>
                  <span className="font-mono text-lg font-black text-slate-950 block tracking-tight">
                    {formatPhoneDisplay(attachedPhone)}
                  </span>
                  {(hasTelegram || telegramUsername) && (
                    <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-bold text-sky-800">
                      Telegram linked{telegramUsername ? `: ${telegramUsername.startsWith('@') ? telegramUsername : `@${telegramUsername}`}` : ''}
                    </span>
                  )}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmUnlinkOpen(true)}
                  disabled={unlinking}
                  className="h-9 px-3.5 text-xs font-bold text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200 cursor-pointer transition-all shrink-0 gap-1.5 bg-white"
                >
                  {unlinking ? (
                    <RefreshCw className="size-3.5 animate-spin" />
                  ) : (
                    <Unlink className="size-3.5" />
                  )}
                  <span>Remove</span>
                </Button>
              </div>

              <p className="text-xs text-emerald-950/80 leading-relaxed border-t border-emerald-100 pt-2.5">
                🔒 <strong>Status: Linked.</strong> This number is exclusively bonded to your account.
                To connect a different number or log in elsewhere, tap <strong>Remove</strong>.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-amber-200/90 bg-amber-50/40 p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    Phone Status
                  </span>
                  <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5 pt-0.5">
                    <span className="size-2 rounded-full bg-amber-500" />
                    Not Linked
                  </span>
                </div>

                {user ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setConnectPhoneOpen(true)}
                    className="h-9 px-3.5 text-xs font-bold bg-[#229ED9] hover:bg-[#1e8ec3] text-white cursor-pointer shadow-xs gap-1.5 shrink-0"
                  >
                    <Phone className="size-3.5" />
                    <span>Link Phone</span>
                  </Button>
                ) : (
                  <Button type="button" size="sm" asChild className="h-9 px-3.5 text-xs font-bold shrink-0 cursor-pointer">
                    <Link href="/login">Sign In</Link>
                  </Button>
                )}
              </div>

              <p className="text-xs text-amber-900/80 leading-relaxed border-t border-amber-200/60 pt-2.5">
                ⚠️ <strong>Status: Not Linked.</strong> Link your Telegram (1-Tap) phone number
                to enable verified settlements and instant 1-tap sign in.
              </p>
            </div>
          )}
        </section>

        {/* 2. ACCOUNT IDENTITY & CONNECTED METHODS */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <User className="size-4 text-slate-500" />
              <span>Account Identity</span>
            </h2>
            <span className="rounded-full bg-slate-100 border border-slate-200 px-3 py-0.5 text-[11px] font-bold text-slate-700">
              {methodBadge}
            </span>
          </div>

          {user ? (
            <div className="space-y-4">
              {/* Profile summary row + Log Out */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <PersonAvatar
                    name={displayTitle}
                    photo={user?.photo ?? activePerson?.photo}
                    size="lg"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-base font-extrabold text-slate-950 truncate">{displayTitle}</p>
                      {loading && <RefreshCw className="size-3.5 animate-spin text-slate-400 shrink-0" />}
                    </div>
                    <p className="text-xs text-slate-500 truncate">
                      {accountEmail || (attachedPhone ? formatPhoneDisplay(attachedPhone) : 'Authenticated user')}
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmLogoutOpen(true)}
                  className="h-8 shrink-0 gap-1.5 px-3 text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 border-rose-200 bg-white cursor-pointer shadow-2xs transition-colors"
                >
                  <LogOut className="size-3.5 text-rose-500" />
                  <span>Log Out</span>
                </Button>
              </div>

              {/* Display Name Editor */}
              <form
                onSubmit={handleSaveName}
                className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3.5 space-y-2"
              >
                <label htmlFor="profile-display-name" className="block text-xs font-bold text-slate-700">
                  Display Name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="profile-display-name"
                    type="text"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="Enter your name"
                    maxLength={80}
                    className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={savingName || !nameInput.trim() || nameInput.trim() === user.name}
                    className="h-9 px-3.5 text-xs font-bold gap-1.5 cursor-pointer"
                  >
                    {savingName ? <RefreshCw className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                    <span>Save</span>
                  </Button>
                </div>
                <p className="text-[11px] text-slate-500">
                  Updates your profile name in Supabase and across your bill workspace.
                </p>
              </form>

              {/* Connect Google / Linked Google Row */}
              {!hasGoogle ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3">
                  <div className="min-w-0">
                    {accountEmail && (
                      <p className="text-xs font-semibold text-slate-800 truncate">{accountEmail}</p>
                    )}
                    <span className="text-xs text-slate-600 block">
                      Connect 1 Google account to sign in with either Google or Telegram. One phone number cannot be connected to two Google accounts.
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleConnectGoogle}
                    disabled={linkingGoogle}
                    className="h-8 shrink-0 gap-1.5 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {linkingGoogle ? <RefreshCw className="size-3.5 animate-spin" /> : <span>Connect Google</span>}
                  </Button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="flex size-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 shrink-0">
                      <Mail className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold text-slate-500 uppercase">Connected Google</p>
                      <p className="text-xs font-semibold text-slate-900 truncate">{accountEmail}</p>
                    </div>
                  </div>
                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-0.5 text-[11px] font-bold text-emerald-700 shrink-0">
                    Google Linked
                  </span>
                </div>
              )}

              {/* Verification History */}
              <div className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Clock className="size-4 text-slate-500" />
                    <span>Verification History</span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-0.5 text-[11px] font-bold text-emerald-700">
                    <Sparkles className="size-3" />
                    {verificationStats?.totalVerifications ?? 0}{' '}
                    {(verificationStats?.totalVerifications ?? 0) === 1 ? 'time' : 'times'}
                  </span>
                </div>

                {verificationStats && verificationStats.recentEvents.length > 0 ? (
                  <div className="overflow-x-auto rounded-xl border border-slate-100">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
                        <tr>
                          <th className="px-3 py-2">#</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Method</th>
                          <th className="px-3 py-2 text-right">Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {verificationStats.recentEvents.map((evt) => (
                          <tr key={evt.eventId} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2 font-mono font-bold text-slate-500">
                              #{evt.verificationCount}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                  evt.verificationAction === 'ACCOUNT_CREATION'
                                    ? 'bg-indigo-50 text-indigo-700'
                                    : 'bg-sky-50 text-sky-700'
                                }`}
                              >
                                {evt.verificationAction === 'ACCOUNT_CREATION'
                                  ? 'First Login (Account Created)'
                                  : `Verified #${evt.verificationCount}`}
                              </span>
                            </td>
                            <td className="px-3 py-2 capitalize text-slate-700">{evt.channel}</td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-500 text-right whitespace-nowrap">
                              {evt.verifiedTimestamp}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    {loading ? 'Loading verification history...' : 'No verification records found yet.'}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-slate-800">Not signed in yet</p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Sign in with Telegram, Google, or Email to manage your phone binding, Google link, and verification history.
                </p>
              </div>
              <Button size="sm" asChild className="h-8 gap-1.5 text-xs font-bold shrink-0 cursor-pointer">
                <Link href="/login">
                  <LogIn className="size-3.5" />
                  <span>Sign In</span>
                </Link>
              </Button>
            </div>
          )}
        </section>
      </main>

      <HistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />

      {/* CONFIRMATION MODAL: REMOVE PHONE NUMBER */}
      <Dialog open={confirmUnlinkOpen} onOpenChange={setConfirmUnlinkOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Remove Phone Number?</DialogTitle>
            <DialogDescription>
              Are you sure you want to remove <strong className="font-mono text-slate-900">{attachedPhone}</strong> from your account?
              <br />
              <br />
              Once removed, status will change to <strong>Not Linked</strong>, and this number can be linked to another account or used for new verification.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={unlinking}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              onClick={handleRemovePhone}
              disabled={unlinking}
              className="gap-1.5 cursor-pointer"
            >
              {unlinking && <RefreshCw className="size-3 animate-spin" />}
              <span>{unlinking ? 'Removing...' : 'Yes, Remove Number'}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL: LINK PHONE NUMBER */}
      <Dialog open={connectPhoneOpen} onOpenChange={setConnectPhoneOpen}>
        <DialogContent className="max-w-md sm:overflow-visible">
          {!wrongPasswordState.active && (
            <PeekingGirlCharacter active={waOtpPeekActive && connectPhoneOpen} />
          )}
          <WrongPasswordCharacter
            active={wrongPasswordState.active && connectPhoneOpen}
            triggerNonce={wrongPasswordState.nonce}
          />
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Smartphone className="size-5 text-[#229ED9]" />
              Link Phone Number
            </DialogTitle>
            <DialogDescription>
              Verify your mobile number with Telegram (1-Tap) to link it exclusively to your profile.
            </DialogDescription>
          </DialogHeader>
          <div className="pt-2">
            <PhoneVerificationCard
              showNameInput={false}
              redirectOnSuccess={false}
              onSuccess={(verifiedPhone) => {
                setAttachedPhone(verifiedPhone)
                setConnectPhoneOpen(false)
                setNotice({
                  type: 'success',
                  text: `Phone number ${formatPhoneDisplay(verifiedPhone)} is now Linked to your profile!`,
                })
                loadProfile()
              }}
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* CONFIRMATION MODAL: LOG OUT */}
      <Dialog open={confirmLogoutOpen} onOpenChange={setConfirmLogoutOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LogOut className="size-5 text-rose-600" />
              Sign out?
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground pt-1">
              Are you sure you want to sign out of <strong>{displayTitle}</strong> on this browser? Your cloud bills and split history remain safe in the cloud.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmLogoutOpen(false)}
              disabled={loggingOut}
              className="text-xs cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={handleLogout}
              disabled={loggingOut}
              className="gap-1.5 text-xs font-bold cursor-pointer"
            >
              {loggingOut ? <RefreshCw className="size-3.5 animate-spin" /> : <LogOut className="size-3.5" />}
              <span>{loggingOut ? 'Signing out...' : 'Log Out'}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

