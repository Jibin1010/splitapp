'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  Layers,
  Lock,
  LogOut,
  Mail,
  Send,
  ShieldCheck,
  Smartphone,
  User,
  UserPlus,
} from 'lucide-react'
import {
  AuthUser,
  SESSION_EXPIRED_MESSAGE,
  clearSessionExpiredNotice,
  consumeSessionExpiredNotice,
  getStoredUser,
  handleSessionExpired,
  loginWithCredentials,
  logout,
  registerWithCredentials,
  saveStoredUser,
  syncGoogleUserToCloud,
} from '@/lib/auth'
import {
  clearTelegramLoginUnlocked,
  evaluatePasswordStrength,
  formatNameFromEmail,
  isEmailLikeName,
  isGmailEmail,
  isTelegramLoginUnlocked,
  markTelegramLoginUnlocked,
  pickBestDisplayName,
  validateGmailAddress,
  validateStrongPassword,
} from '@/lib/auth-validation'
import { formatPhoneDisplay } from '@/lib/phone-verification/phone'
import { saveActivePersonId } from '@/lib/storage'
import {
  consumeGoogleOAuthHash,
  isOpenFnError,
  isPopupWindowAvailable,
  startGoogleOAuthRedirect,
} from '@/lib/google-oauth'
import { PhoneVerificationCard } from '@/components/PhoneVerification'
import { WhatsAppVerify } from './whatsapp-verify'
import { useAuthCardRibbon, useAuthPageMotion } from './auth-card-shell'
import {
  WrongPasswordCharacter,
  dispatchWrongPasswordError,
} from './WrongPasswordCharacter'
import {
  SuccessPasswordCharacter,
  dispatchSuccessPassword,
} from './SuccessPasswordCharacter'
import {
  dispatchAuthPasswordPeek,
  dispatchWaOtpEyesClosed,
  useSecondCharOrDelayClose,
  warmWaOtpGirlAssets,
} from '@/components/PhoneVerification/PeekingGirlCharacter'

interface AuthFormProps {
  initialMode?: 'login' | 'register' | 'whatsapp'
  onSuccess?: () => void
  isModal?: boolean
}

const TAB_ORDER: Record<'login' | 'register' | 'whatsapp', number> = {
  login: 0,
  register: 1,
  whatsapp: 2,
}

export function AuthForm({ initialMode = 'login', onSuccess, isModal = false }: AuthFormProps) {
  const router = useRouter()
  const authCardRibbon = useAuthCardRibbon()
  const authPageMotion = useAuthPageMotion()

  const [mode, setMode] = React.useState<'login' | 'register' | 'whatsapp'>(initialMode)
  const [slideDirection, setSlideDirection] = React.useState<'left' | 'right'>('right')
  const [tabSwitchNonce, setTabSwitchNonce] = React.useState(0)
  const [telegramUnlocked, setTelegramUnlocked] = React.useState<boolean>(() => {
    if (initialMode === 'whatsapp') return true
    return isTelegramLoginUnlocked()
  })
  const [showPassword, setShowPassword] = React.useState(false)
  const [emailExpanded, setEmailExpanded] = React.useState(false)
  const [emailFolding, setEmailFolding] = React.useState(false)
  const [emailDropNonce, setEmailDropNonce] = React.useState(0)
  const [emailFoldNonce, setEmailFoldNonce] = React.useState(0)
  const emailBannerRef = React.useRef<HTMLDivElement | null>(null)
  const emailFormRef = React.useRef<HTMLDivElement | null>(null)
  const guestLinkRef = React.useRef<HTMLDivElement | null>(null)
  const emailFoldTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastAutoScrollRef = React.useRef<{ delta: number; container: HTMLElement | null } | null>(
    null
  )

  React.useEffect(() => {
    return () => {
      if (emailFoldTimerRef.current) clearTimeout(emailFoldTimerRef.current)
    }
  }, [])

  React.useEffect(() => {
    if (!emailExpanded || emailDropNonce === 0 || mode === 'whatsapp') return
    if (typeof window === 'undefined') return

    let rafId = 0
    let cancelled = false

    const findScrollContainer = (el: HTMLElement | null): HTMLElement | null => {
      let cur = el?.parentElement ?? null
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const style = window.getComputedStyle(cur)
        if (/(auto|scroll)/.test(style.overflowY) && cur.scrollHeight > cur.clientHeight + 2) {
          return cur
        }
        cur = cur.parentElement
      }
      return null
    }

    const cancelOnUserScroll = () => {
      cancelled = true
      if (rafId) cancelAnimationFrame(rafId)
    }

    window.addEventListener('wheel', cancelOnUserScroll, { passive: true, once: true })
    window.addEventListener('touchstart', cancelOnUserScroll, { passive: true, once: true })

    rafId = window.requestAnimationFrame(() => {
      if (cancelled) return
      const bannerEl = emailBannerRef.current
      const formEl = emailFormRef.current
      if (!bannerEl || !formEl) return

      const scrollContainer = findScrollContainer(formEl)
      const bannerRect = bannerEl.getBoundingClientRect()
      const formRect = formEl.getBoundingClientRect()
      const prefersReducedMotion = Boolean(
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      )

      if (scrollContainer) {
        const containerRect = scrollContainer.getBoundingClientRect()
        const overflowBelow = formRect.bottom + 24 - containerRect.bottom
        const headroomAbove = Math.max(0, bannerRect.top - (containerRect.top + 16))
        const maxRemaining = Math.max(
          0,
          scrollContainer.scrollHeight - scrollContainer.clientHeight - scrollContainer.scrollTop
        )
        const delta = Math.round(Math.min(Math.max(0, overflowBelow), headroomAbove, maxRemaining))
        if (delta <= 4) {
          lastAutoScrollRef.current = null
          return
        }

        lastAutoScrollRef.current = { delta, container: scrollContainer }
        const startScroll = scrollContainer.scrollTop
        const targetScroll = startScroll + delta
        if (prefersReducedMotion) {
          scrollContainer.scrollTop = targetScroll
          return
        }

        const duration = 840
        const startTime = performance.now()
        const step = (now: number) => {
          if (cancelled) return
          const progress = Math.min(1, (now - startTime) / duration)
          const eased = 1 - Math.pow(1 - progress, 3.2)
          scrollContainer.scrollTop = startScroll + delta * eased
          if (progress < 1) {
            rafId = window.requestAnimationFrame(step)
          }
        }
        rafId = window.requestAnimationFrame(step)
        return
      }

      const vh = window.innerHeight || document.documentElement.clientHeight || 0
      if (!vh || formRect.height <= 0) return

      // Measure resting bottom ignoring initial -34px form-item drop transforms
      const formLayoutBottom =
        formEl.offsetHeight > 0 ? formRect.top + formEl.offsetHeight : formRect.bottom
      const guestEl = guestLinkRef.current
      const guestRect = guestEl?.getBoundingClientRect()
      const restingCardRibbonBottom =
        guestEl && guestEl.offsetHeight > 0 && guestRect
          ? Math.max(guestRect.bottom + 128, formLayoutBottom + 166)
          : formLayoutBottom + 166

      const topSafePadding = 24
      const overflowBelow = restingCardRibbonBottom - vh
      const idealDropReveal = Math.max(0, bannerRect.top - Math.round(vh * 0.22))
      const rawDelta = Math.max(overflowBelow, Math.min(idealDropReveal, formRect.height * 0.45))
      const maxHeadroom = Math.max(0, bannerRect.top - topSafePadding)
      const desiredDelta = Math.min(Math.max(0, rawDelta), maxHeadroom)
      const startY = window.scrollY || window.pageYOffset || 0
      const docScrollHeight = document.documentElement?.scrollHeight || 0
      const maxScrollY = docScrollHeight > vh ? Math.max(0, docScrollHeight - vh) : startY + desiredDelta
      const targetY = Math.min(startY + desiredDelta, maxScrollY)
      const delta = Math.round(targetY - startY)
      if (delta <= 4) {
        lastAutoScrollRef.current = null
        return
      }

      lastAutoScrollRef.current = { delta, container: null }
      if (prefersReducedMotion) {
        try {
          window.scrollTo({ top: targetY, behavior: 'auto' })
        } catch {}
        return
      }

      const duration = 860
      const startTime = performance.now()
      const step = (now: number) => {
        if (cancelled) return
        const progress = Math.min(1, (now - startTime) / duration)
        const eased = 1 - Math.pow(1 - progress, 3.2)
        try {
          window.scrollTo({ top: startY + delta * eased, behavior: 'instant' as ScrollBehavior })
        } catch {}
        if (progress < 1) {
          rafId = window.requestAnimationFrame(step)
        }
      }
      rafId = window.requestAnimationFrame(step)
    })

    return () => {
      cancelled = true
      if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('wheel', cancelOnUserScroll)
      window.removeEventListener('touchstart', cancelOnUserScroll)
    }
  }, [emailExpanded, emailDropNonce, mode])

  // Synced gentle scroll back upward when folding Continue with Email back up
  React.useEffect(() => {
    if (!emailFolding || emailFoldNonce === 0) return
    if (typeof window === 'undefined') return
    const saved = lastAutoScrollRef.current
    lastAutoScrollRef.current = null
    if (!saved || saved.delta <= 4) return

    let rafId = 0
    let cancelled = false

    const cancelOnUserScroll = () => {
      cancelled = true
      if (rafId) cancelAnimationFrame(rafId)
    }
    window.addEventListener('wheel', cancelOnUserScroll, { passive: true, once: true })
    window.addEventListener('touchstart', cancelOnUserScroll, { passive: true, once: true })

    const prefersReducedMotion = Boolean(
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )

    if (saved.container) {
      const el = saved.container
      const startScroll = el.scrollTop
      const revertDelta = Math.min(startScroll, saved.delta)
      if (revertDelta > 4) {
        if (prefersReducedMotion) {
          el.scrollTop = startScroll - revertDelta
        } else {
          const duration = 500
          const startTime = performance.now()
          const step = (now: number) => {
            if (cancelled) return
            const progress = Math.min(1, (now - startTime) / duration)
            const eased = 1 - Math.pow(1 - progress, 3)
            el.scrollTop = startScroll - revertDelta * eased
            if (progress < 1) {
              rafId = window.requestAnimationFrame(step)
            }
          }
          rafId = window.requestAnimationFrame(step)
        }
      }
    } else {
      const startY = window.scrollY || window.pageYOffset || 0
      const revertDelta = Math.min(startY, saved.delta)
      if (revertDelta > 4) {
        if (prefersReducedMotion) {
          try {
            window.scrollTo({ top: Math.max(0, startY - revertDelta), behavior: 'auto' })
          } catch {}
        } else {
          const duration = 500
          const startTime = performance.now()
          const step = (now: number) => {
            if (cancelled) return
            const progress = Math.min(1, (now - startTime) / duration)
            const eased = 1 - Math.pow(1 - progress, 3)
            try {
              window.scrollTo({
                top: Math.max(0, startY - revertDelta * eased),
                behavior: 'instant' as ScrollBehavior,
              })
            } catch {}
            if (progress < 1) {
              rafId = window.requestAnimationFrame(step)
            }
          }
          rafId = window.requestAnimationFrame(step)
        }
      }
    }

    return () => {
      cancelled = true
      if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('wheel', cancelOnUserScroll)
      window.removeEventListener('touchstart', cancelOnUserScroll)
    }
  }, [emailFolding, emailFoldNonce])

  const switchMode = React.useCallback(
    (
      nextMode: 'login' | 'register' | 'whatsapp',
      options?: { expandEmail?: boolean; clearAlerts?: boolean }
    ) => {
      if (nextMode !== mode) {
        setSlideDirection(TAB_ORDER[nextMode] > TAB_ORDER[mode] ? 'right' : 'left')
        setTabSwitchNonce((n) => n + 1)
      }
      if (emailFoldTimerRef.current) {
        clearTimeout(emailFoldTimerRef.current)
        emailFoldTimerRef.current = null
      }
      setEmailFolding(false)
      setMode(nextMode)
      if (options?.expandEmail !== undefined) {
        setEmailExpanded(options.expandEmail)
        if (options.expandEmail) {
          setEmailDropNonce((n) => n + 1)
        }
      } else {
        setEmailExpanded(false)
      }
      if (options?.clearAlerts !== false) {
        setError(null)
        setErrorCode(null)
      }
    },
    [mode]
  )

  const getEmailItemAnim = (index: number, total: number): { className: string; style: React.CSSProperties } => {
    if (emailFolding) {
      const reverseIndex = Math.max(0, total - 1 - index)
      return {
        className: 'animate-form-item-fold',
        style: {
          animationDelay: `${reverseIndex * 32}ms`,
        },
      }
    }
    return {
      className: 'animate-form-item-fall',
      style: {
        animationDelay: `${50 + index * 60}ms`,
        '--fall-tilt': index % 2 === 0 ? '-1.7deg' : '1.7deg',
      } as React.CSSProperties,
    }
  }

  // Login fields (strict Gmail + strong password)
  const [loginEmail, setLoginEmail] = React.useState('')
  const [loginPassword, setLoginPassword] = React.useState('')
  const [rememberMe, setRememberMe] = React.useState(true)

  // Register fields (strict Gmail + strong password)
  const [regName, setRegName] = React.useState('')
  const [regEmail, setRegEmail] = React.useState('')
  const [regPassword, setRegPassword] = React.useState('')
  const [regConfirmPassword, setRegConfirmPassword] = React.useState('')
  const [agreeTerms, setAgreeTerms] = React.useState(true)

  const [loading, setLoading] = React.useState(false)
  const [googleLoading, setGoogleLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [errorCode, setErrorCode] = React.useState<string | null>(null)
  const [wrongPasswordNonce, setWrongPasswordNonce] = React.useState(0)

  const isWrongPasswordError = React.useMemo(() => {
    if (!error) return false
    if (
      errorCode === 'INVALID_CREDENTIALS' ||
      errorCode === 'WRONG_PASSWORD' ||
      errorCode === 'PASSWORD_MISMATCH' ||
      errorCode === 'WEAK_PASSWORD'
    ) {
      return true
    }
    if (
      errorCode === 'FORGOT_PASSWORD_HINT' ||
      errorCode === 'INVALID_GMAIL' ||
      errorCode === 'ACCOUNT_NOT_FOUND' ||
      errorCode === 'USE_GOOGLE_OAUTH' ||
      errorCode === 'GOOGLE_ACCOUNT_EXISTS' ||
      errorCode === 'ACCOUNT_ALREADY_EXISTS'
    ) {
      return false
    }
    return /incorrect password|passwords do not match|wrong password|invalid credentials/i.test(
      error
    )
  }, [error, errorCode])

  React.useEffect(() => {
    dispatchWrongPasswordError(isWrongPasswordError, wrongPasswordNonce)
    return () => {
      dispatchWrongPasswordError(false)
    }
  }, [isWrongPasswordError, wrongPasswordNonce])
  const [sessionExpiredBanner, setSessionExpiredBanner] = React.useState<string | null>(null)
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null)
  const [successPasswordNonce, setSuccessPasswordNonce] = React.useState(0)
  React.useEffect(() => {
    dispatchSuccessPassword(Boolean(successMsg), successPasswordNonce)
    return () => {
      dispatchSuccessPassword(false)
    }
  }, [successMsg, successPasswordNonce])
  const [currentUser, setCurrentUser] = React.useState<AuthUser | null>(null)
  const [requiredStep, setRequiredStep] = React.useState<'verify-telegram' | 'verify-google' | null>(null)
  const [pendingMergeEmail, setPendingMergeEmail] = React.useState<string | null>(null)
  const [pendingOAuthPayload, setPendingOAuthPayload] = React.useState<{
    accessToken?: string
    profile?: any
    linkMode?: boolean
  } | null>(null)

  React.useEffect(() => {
    const targetSetter = authPageMotion ?? authCardRibbon?.setRibbonState
    if (!targetSetter) return
    const active = mode !== 'whatsapp' && !requiredStep
    targetSetter({
      expanded: active && emailExpanded,
      folding: active && !emailExpanded && emailFolding,
    })
  }, [authPageMotion, authCardRibbon, mode, requiredStep, emailExpanded, emailFolding])

  const isPasswordPeekScreen = mode !== 'whatsapp' && !requiredStep && !successMsg && emailExpanded
  const passwordCharCount =
    mode === 'login'
      ? loginPassword.length
      : mode === 'register'
      ? Math.max(regPassword.length, regConfirmPassword.length)
      : 0
  const shouldClosePasswordEyes = useSecondCharOrDelayClose(
    passwordCharCount,
    isPasswordPeekScreen,
    1000
  )

  React.useEffect(() => {
    warmWaOtpGirlAssets()
  }, [])

  React.useEffect(() => {
    if (!isPasswordPeekScreen) {
      dispatchAuthPasswordPeek(false)
      return
    }
    warmWaOtpGirlAssets()
    dispatchAuthPasswordPeek(true)
    return () => {
      dispatchAuthPasswordPeek(false)
    }
  }, [isPasswordPeekScreen])

  React.useEffect(() => {
    if (!isPasswordPeekScreen) {
      dispatchWaOtpEyesClosed(false)
      return
    }
    dispatchWaOtpEyesClosed(shouldClosePasswordEyes && !isWrongPasswordError)
    return () => {
      dispatchWaOtpEyesClosed(false)
    }
  }, [isPasswordPeekScreen, shouldClosePasswordEyes, isWrongPasswordError])

  React.useEffect(() => {
    let forceTelegramTab = initialMode === 'whatsapp'
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search)
      const modeParam = searchParams.get('mode')
      if (modeParam === 'telegram' || modeParam === 'whatsapp') {
        forceTelegramTab = true
        setTelegramUnlocked(true)
        setMode('whatsapp')
      }
      if (searchParams.get('expired') === '1' || consumeSessionExpiredNotice()) {
        setSessionExpiredBanner(SESSION_EXPIRED_MESSAGE)
      }
      const isLocalPreviewHost =
        typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
      if (
        process.env.NODE_ENV === 'development' &&
        isLocalPreviewHost &&
        searchParams.get('preview') === 'wrong-password'
      ) {
        setMode('login')
        setEmailExpanded(true)
        setEmailFolding(false)
        setLoginEmail('jbnjijo@gmail.com')
        setLoginPassword('123456')
        setErrorCode('WEAK_PASSWORD')
        setError('Password must be at least 8 characters long.')
        setWrongPasswordNonce((n) => n + 1)
      } else if (
        process.env.NODE_ENV === 'development' &&
        isLocalPreviewHost &&
        searchParams.get('preview') === 'success-password'
      ) {
        setMode('login')
        setEmailExpanded(true)
        setEmailFolding(false)
        setLoginEmail('jbnjijo@gmail.com')
        setLoginPassword('CorrectPass@2026!')
        setError(null)
        setErrorCode(null)
        setSuccessMsg('Welcome back! Redirecting to SplitLedger...')
        setSuccessPasswordNonce((n) => n + 1)
      }
    }

    const hasCookieHint =
      typeof document !== 'undefined' && document.cookie.includes('cloud_session_active=1')
    const localUser = getStoredUser()
    if (localUser) {
      setCurrentUser(localUser)
      if (localUser.phone || localUser.hasTelegram) {
        markTelegramLoginUnlocked()
        setTelegramUnlocked(true)
      }
    }

    let cancelled = false
    fetch('/api/cloud-auth/session')
      .then((res) => (res.status < 500 ? res.json().catch(() => null) : null))
      .then((data) => {
        if (cancelled || !data) return
        if (data.authenticated && data.user) {
          const resolvedEmail = data.user.email || ''
          const resolvedName =
            pickBestDisplayName(
              data.user.name,
              data.unified?.profile?.displayName,
              data.user.username,
              formatNameFromEmail(resolvedEmail)
            ) || 'User'
          const user: AuthUser = {
            id: data.user.id,
            name: resolvedName,
            email: resolvedEmail,
            photo: data.user.avatarUrl || null,
            phone: data.unified?.phone?.e164Phone || data.user.phone || null,
            hasGoogle: Boolean(data.hasGoogle ?? data.user.hasGoogle ?? data.unified?.google?.email),
            hasGmail: Boolean(data.hasGmail ?? data.user.hasGmail ?? isGmailEmail(resolvedEmail)),
            hasTelegram: Boolean(
              data.hasTelegram ?? data.user.hasTelegram ?? data.unified?.telegram?.telegramUserId
            ),
            telegramUserId: data.unified?.telegram?.telegramUserId ?? data.user.telegramUserId ?? null,
            telegramUsername: data.unified?.telegram?.telegramUsername ?? data.user.telegramUsername ?? null,
            token: data.sessionToken || localUser?.token || null,
            createdAt: localUser?.createdAt || new Date().toISOString(),
          }
          clearSessionExpiredNotice()
          setSessionExpiredBanner(null)
          saveStoredUser(user)
          setCurrentUser(user)
          if (user.phone || user.hasTelegram) {
            markTelegramLoginUnlocked()
            setTelegramUnlocked(true)
          }
        } else if (data.authenticated === false && (data.sessionExpired || Boolean(localUser) || hasCookieHint)) {
          handleSessionExpired({ keepNotice: false })
          setCurrentUser(null)
          setRequiredStep(null)
          if (!forceTelegramTab) {
            clearTelegramLoginUnlocked()
            setTelegramUnlocked(false)
            if (initialMode !== 'register') {
              setMode('login')
            }
          }
          setSessionExpiredBanner(SESSION_EXPIRED_MESSAGE)
        }
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [initialMode])

  const regEmailCheck = React.useMemo(
    () => (regEmail.trim() ? validateGmailAddress(regEmail) : null),
    [regEmail]
  )
  const regPasswordEval = React.useMemo(
    () => evaluatePasswordStrength(regPassword, { email: regEmail, name: regName }),
    [regPassword, regEmail, regName]
  )

  const handleStepLogout = async () => {
    await logout()
    setCurrentUser(null)
    setRequiredStep(null)
    setError(null)
    setErrorCode(null)
    setSuccessMsg(null)
    setPendingMergeEmail(null)
    setPendingOAuthPayload(null)
  }

  const handleConfirmMerge = async () => {
    if (!pendingOAuthPayload) return
    setGoogleLoading(true)
    setError(null)
    setErrorCode(null)
    try {
      const cloudSync = await syncGoogleUserToCloud({
        accessToken: pendingOAuthPayload.accessToken,
        profile: pendingOAuthPayload.profile,
        linkMode: pendingOAuthPayload.linkMode,
        confirmMerge: true,
      })
      if (!cloudSync.success || !cloudSync.user) {
        throw new Error(cloudSync.error || 'Could not complete account merge with Google.')
      }
      const realUser = cloudSync.user
      saveStoredUser(realUser)
      saveActivePersonId(realUser.id)
      setCurrentUser(realUser)
      if (realUser.phone || realUser.hasTelegram) {
        markTelegramLoginUnlocked()
        setTelegramUnlocked(true)
      }
      setPendingMergeEmail(null)
      setPendingOAuthPayload(null)
      setGoogleLoading(false)
      setRequiredStep(null)
      setSuccessMsg(`Google (${realUser.email}) merged & linked onto your existing account!`)
      setTimeout(() => {
        onSuccess?.()
        router.push('/split')
      }, 600)
    } catch (err: any) {
      setGoogleLoading(false)
      setError(err?.message || 'Failed to merge Google account.')
    }
  }

  const completeGoogleAccessToken = React.useCallback(
    async (accessToken: string, linkMode = false) => {
      try {
        const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
        })

        if (!res.ok) {
          throw new Error('Failed to retrieve Google profile data.')
        }

        const profile = await res.json()

        const cloudSync = await syncGoogleUserToCloud({
          accessToken,
          profile,
          linkMode,
        })

        if (!cloudSync.success || !cloudSync.user) {
          if (cloudSync.code === 'DUPLICATE_GOOGLE_ACCOUNT') {
            setPendingOAuthPayload({
              accessToken,
              profile,
              linkMode,
            })
            setPendingMergeEmail(cloudSync.duplicateEmail || profile?.email || null)
            setGoogleLoading(false)
            return
          }
          throw new Error(cloudSync.error || 'Could not sign in with Google on the server.')
        }

        setPendingMergeEmail(null)
        setPendingOAuthPayload(null)
        clearSessionExpiredNotice()
        setSessionExpiredBanner(null)
        const realUser = cloudSync.user
        saveStoredUser(realUser)
        saveActivePersonId(realUser.id)
        setCurrentUser(realUser)
        setGoogleLoading(false)

        if (!realUser.phone) {
          setSuccessMsg(null)
          setError(null)
          setErrorCode(null)
          setRequiredStep('verify-telegram')
          return
        }

        markTelegramLoginUnlocked()
        setTelegramUnlocked(true)
        setRequiredStep(null)
        setSuccessMsg(`Welcome, ${realUser.name}! Signed in with Google & WhatsApp.`)
        setTimeout(() => {
          onSuccess?.()
          router.push('/split')
        }, 600)
      } catch (err: any) {
        setGoogleLoading(false)
        setError(err.message || 'Could not fetch Google profile.')
      }
    },
    [onSuccess, router]
  )

  React.useEffect(() => {
    const oauthHash = consumeGoogleOAuthHash()
    if (!oauthHash) return
    if (oauthHash.error) {
      setError(
        oauthHash.error === 'access_denied'
          ? 'Google sign-in was cancelled.'
          : oauthHash.errorDescription || `Google error: ${oauthHash.error}`
      )
      return
    }
    if (oauthHash.accessToken) {
      setGoogleLoading(true)
      void completeGoogleAccessToken(oauthHash.accessToken, oauthHash.linkMode)
    }
  }, [completeGoogleAccessToken])

  const handleGoogleLogin = (linkMode = false) => {
    setError(null)
    setErrorCode(null)
    const clientId =
      process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
      '683073470249-2jfttvl111jep9huk95ma5a5860vs8kb.apps.googleusercontent.com'

    if (typeof window === 'undefined') return

    // If window.open was removed/overwritten (e.g. strict privacy browser, extension, or webview),
    // skip GSI popup (which throws `d.open is not a function`) and use full-page OAuth redirect.
    if (!isPopupWindowAvailable()) {
      setGoogleLoading(true)
      startGoogleOAuthRedirect(clientId, linkMode)
      return
    }

    const launchOAuth = () => {
      const google = (window as unknown as { google?: any }).google
      if (!google?.accounts?.oauth2) {
        setError('Connecting to Google services... Please click Google again.')
        return
      }

      if (!isPopupWindowAvailable()) {
        setGoogleLoading(true)
        startGoogleOAuthRedirect(clientId, linkMode)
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
                setError('Google sign-in was cancelled.')
              } else {
                setError(`Google error: ${tokenResponse.error_description || tokenResponse.error}`)
              }
              return
            }

            if (tokenResponse.access_token) {
              await completeGoogleAccessToken(tokenResponse.access_token, linkMode)
            } else {
              setGoogleLoading(false)
            }
          },
          error_callback: (err: any) => {
            setGoogleLoading(false)
            if (err?.type === 'popup_closed') {
              setError('Google login popup was closed.')
            } else if (err?.type === 'popup_failed_to_open' || isOpenFnError(err)) {
              setGoogleLoading(true)
              startGoogleOAuthRedirect(clientId, linkMode)
            } else {
              setError(
                err?.message?.includes('origin')
                  ? 'Google origin mismatch: please ensure http://localhost:3000 is added in Google Cloud Console.'
                  : `Google sign-in: ${err?.message || 'closed'}`
              )
            }
          },
        })

        client.requestAccessToken({ prompt: 'select_account' })
      } catch (err: any) {
        if (isOpenFnError(err)) {
          startGoogleOAuthRedirect(clientId, linkMode)
          return
        }
        setGoogleLoading(false)
        setError(`Failed to open Google login: ${err?.message || err}`)
      }
    }

    if (!(window as any).google?.accounts?.oauth2) {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src*="accounts.google.com/gsi/client"]'
      )
      if (!existing) {
        const script = document.createElement('script')
        script.src = 'https://accounts.google.com/gsi/client'
        script.async = true
        script.onload = () => launchOAuth()
        script.onerror = () => startGoogleOAuthRedirect(clientId, linkMode)
        document.body.appendChild(script)
      } else {
        existing.addEventListener('load', () => launchOAuth(), { once: true })
        existing.addEventListener('error', () => startGoogleOAuthRedirect(clientId, linkMode), {
          once: true,
        })
      }
    } else {
      launchOAuth()
    }
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setErrorCode(null)

    const gmailCheck = validateGmailAddress(loginEmail)
    if (!gmailCheck.valid || !gmailCheck.normalizedEmail) {
      setErrorCode('INVALID_GMAIL')
      setError(gmailCheck.error || 'Please sign in with a valid @gmail.com address.')
      return
    }

    const passwordCheck = validateStrongPassword(loginPassword, { email: gmailCheck.normalizedEmail })
    if (!passwordCheck.valid) {
      setErrorCode('WEAK_PASSWORD')
      setError(
        passwordCheck.error ||
          'Please enter a quality password (8+ chars with uppercase, lowercase, number, and symbol).'
      )
      setWrongPasswordNonce((n) => n + 1)
      return
    }

    setLoading(true)
    const result = await loginWithCredentials(gmailCheck.normalizedEmail, loginPassword)
    setLoading(false)

    if (!result.success || !result.user) {
      setErrorCode(result.code || null)
      setError(result.error || 'Login failed. Please check your Gmail and password.')
      if (
        result.code === 'INVALID_CREDENTIALS' ||
        result.code === 'WEAK_PASSWORD' ||
        /password|credentials/i.test(result.error || '')
      ) {
        setWrongPasswordNonce((n) => n + 1)
      }
      return
    }

    clearSessionExpiredNotice()
    setSessionExpiredBanner(null)
    const loggedInUser = result.user
    setCurrentUser(loggedInUser)
    saveActivePersonId(loggedInUser.id)

    if (!loggedInUser.phone) {
      setSuccessMsg(null)
      setError(null)
      setErrorCode(null)
      setRequiredStep('verify-telegram')
      return
    }

    markTelegramLoginUnlocked()
    setTelegramUnlocked(true)
    setSuccessMsg(
      loggedInUser.name
        ? `Welcome back, ${loggedInUser.name}! Redirecting to SplitLedger...`
        : 'Authenticated successfully! Redirecting...'
    )
    setSuccessPasswordNonce((n) => n + 1)

    setTimeout(() => {
      onSuccess?.()
      router.push('/split')
    }, 1800)
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setErrorCode(null)

    // Preserve active session if already signed in with same Gmail
    if (currentUser) {
      const cleanEmail = regEmail.trim().toLowerCase()
      if (!cleanEmail || cleanEmail === currentUser.email?.toLowerCase()) {
        saveActivePersonId(currentUser.id)
        if (!currentUser.phone) {
          setSuccessMsg(null)
          setRequiredStep('verify-telegram')
          return
        }
        setSuccessMsg(
          `You are already signed in as ${currentUser.name}! Your bill data and active session are preserved.`
        )
        setTimeout(() => {
          onSuccess?.()
          router.push('/split')
        }, 600)
        return
      }
    }

    const cleanName = regName.trim()
    if (!cleanName || cleanName.length < 2 || !/[a-zA-Z]/.test(cleanName) || isEmailLikeName(cleanName)) {
      setError('Please enter your full name (at least 2 letters, not an email address).')
      return
    }

    const gmailCheck = validateGmailAddress(regEmail)
    if (!gmailCheck.valid || !gmailCheck.normalizedEmail) {
      setErrorCode('INVALID_GMAIL')
      setError(gmailCheck.error || 'Please enter a valid @gmail.com address.')
      return
    }
    const cleanEmail = gmailCheck.normalizedEmail

    const passwordCheck = validateStrongPassword(regPassword, {
      email: cleanEmail,
      name: cleanName,
    })
    if (!passwordCheck.valid) {
      setErrorCode('WEAK_PASSWORD')
      setError(passwordCheck.error || 'Please choose a stronger password.')
      setWrongPasswordNonce((n) => n + 1)
      return
    }

    if (regPassword !== regConfirmPassword) {
      setErrorCode('PASSWORD_MISMATCH')
      setError('Passwords do not match. Please re-enter.')
      setWrongPasswordNonce((n) => n + 1)
      return
    }

    if (!agreeTerms) {
      setError('Please agree to the Terms of Service to continue.')
      return
    }

    setLoading(true)
    const result = await registerWithCredentials(cleanName, cleanEmail, regPassword)
    setLoading(false)

    if (!result.success || !result.user) {
      setErrorCode(result.code || null)
      setError(result.error || 'Registration failed. Please try again.')
      return
    }

    clearSessionExpiredNotice()
    setSessionExpiredBanner(null)
    const createdUser = result.user
    setCurrentUser(createdUser)
    saveActivePersonId(createdUser.id)

    if (!createdUser.phone) {
      setSuccessMsg(null)
      setError(null)
      setErrorCode(null)
      setRequiredStep('verify-telegram')
      return
    }

    markTelegramLoginUnlocked()
    setTelegramUnlocked(true)
    setSuccessMsg(`Welcome, ${createdUser.name}! Redirecting to SplitLedger...`)
    setSuccessPasswordNonce((n) => n + 1)

    setTimeout(() => {
      onSuccess?.()
      router.push('/split')
    }, 1800)
  }

  if (requiredStep === 'verify-telegram') {
    const primaryLabel = currentUser?.hasGoogle ? 'Google' : 'Gmail'
    return (
      <div className="w-full space-y-4 animate-in fade-in">
        <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-800">
              <CheckCircle2 className="size-3" />
              Step 1 Complete • {primaryLabel}
            </span>
            <p className="mt-1 text-xs font-bold text-slate-900 truncate">
              {pickBestDisplayName(currentUser?.name, formatNameFromEmail(currentUser?.email)) || `${primaryLabel} User`}
            </p>
            {currentUser?.email && (
              <p className="text-[11px] text-slate-600 truncate">{currentUser.email}</p>
            )}
          </div>
          <span className="rounded-xl bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-700 border border-emerald-200 shrink-0">
            Step 2 of 2
          </span>
        </div>

        <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-3.5 text-xs text-sky-950">
          <p className="font-bold flex items-center gap-1.5 text-sky-900">
            <ShieldCheck className="size-4 text-[#229ED9]" />
            <span>Verify with Telegram Phone Inside SplitLedger</span>
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-sky-900/80">
            Complete 1-tap Telegram SIM verification to connect your number and unlock direct Telegram sign-in for future visits. One phone number can only be connected to one account.
          </p>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-xl bg-red-50 border border-red-200/80 p-3 text-xs font-medium text-red-700">
            <AlertCircle className="size-4 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border border-emerald-200/80 p-3 text-xs font-medium text-emerald-800">
            <Check className="size-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        <PhoneVerificationCard
          showNameInput={false}
          redirectOnSuccess={false}
          onSuccess={(_phone, details) => {
            markTelegramLoginUnlocked()
            setTelegramUnlocked(true)
            if (details?.user) {
              setCurrentUser(details.user)
            }
            setSuccessMsg(
              `${primaryLabel} and WhatsApp verified! WhatsApp login is now unlocked for future visits. Redirecting...`
            )
            setTimeout(() => {
              onSuccess?.()
              router.push('/split')
            }, 600)
          }}
        />

        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={handleStepLogout}
            className="inline-flex items-center gap-1.5 font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <LogOut className="size-3.5" />
            <span>Sign out &amp; switch account</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onSuccess?.()
              router.push('/split')
            }}
            className="inline-flex items-center gap-1 font-bold text-[#2563EB] hover:text-blue-800 underline cursor-pointer"
          >
            <span>Skip for now &amp; continue</span>
            <ArrowRight className="size-3" />
          </button>
        </div>
      </div>
    )
  }

  if (requiredStep === 'verify-google') {
    return (
      <div className="w-full space-y-4 animate-in fade-in">
        <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-800">
              <CheckCircle2 className="size-3" />
              Step 1 Complete • Telegram SIM
            </span>
            <p className="mt-1 font-mono text-xs font-bold text-slate-900 truncate">
              {currentUser?.phone ? formatPhoneDisplay(currentUser.phone) : 'Phone Verified'}
            </p>
          </div>
          <span className="rounded-xl bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-700 border border-emerald-200 shrink-0">
            Step 2 of 2
          </span>
        </div>

        <div className="rounded-2xl border border-blue-200/80 bg-[#EFF5FF] p-3.5 text-xs text-slate-900">
          <p className="font-bold flex items-center gap-1.5 text-slate-950">
            <ShieldCheck className="size-4 text-[#2563EB]" />
            <span>Connect Your Google Account</span>
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
            Now connect 1 Google account inside SplitLedger to complete sign-in. One phone number cannot be connected to two Google accounts.
          </p>
        </div>

        {error && (
          <div
            className={`rounded-xl p-3 text-xs font-medium animate-in fade-in ${
              error.includes('two Google') ||
              error.includes('already connected') ||
              error.includes('Profile Settings')
                ? 'bg-amber-50 border border-amber-300 text-amber-900 space-y-1'
                : 'flex items-start gap-2 bg-red-50 border border-red-200/80 text-red-700'
            }`}
          >
            {error.includes('two Google') ||
            error.includes('already connected') ||
            error.includes('Profile Settings') ? (
              <>
                <div className="flex items-center gap-1.5 font-bold text-amber-800">
                  <AlertCircle className="size-4 shrink-0 text-amber-600" />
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

        {successMsg && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border border-emerald-200/80 p-3 text-xs font-medium text-emerald-800">
            <Check className="size-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        {pendingMergeEmail && pendingOAuthPayload && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-3.5 text-xs text-amber-950 space-y-2.5">
            <p className="font-bold text-amber-900">
              Existing Google Account Found ({pendingMergeEmail})
            </p>
            <p className="text-[11px] leading-relaxed text-amber-900/90">
              A separate SplitLedger account exists for <strong>{pendingMergeEmail}</strong> without Telegram linked. Confirm safe merge to attach Google onto your existing Telegram account UUID and keep all your bills &amp; history.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleConfirmMerge}
                disabled={googleLoading}
                className="flex-1 rounded-xl bg-amber-600 py-2 px-3 text-xs font-bold text-white hover:bg-amber-700 transition-colors cursor-pointer disabled:opacity-60"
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
                className="rounded-xl border border-amber-300 bg-white py-2 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100/60 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => handleGoogleLogin(true)}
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

        <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={async () => {
              await handleStepLogout()
              setMode('whatsapp')
            }}
            className="inline-flex items-center gap-1.5 font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <LogOut className="size-3.5" />
            <span>Sign out &amp; use another number</span>
          </button>
          <Link
            href="/split"
            onClick={onSuccess}
            className="font-medium text-slate-400 hover:text-slate-700 underline"
          >
            Continue as Guest →
          </Link>
        </div>
      </div>
    )
  }

  const strengthColor =
    regPasswordEval.score >= 4
      ? 'bg-emerald-500'
      : regPasswordEval.score === 3
      ? 'bg-sky-500'
      : regPasswordEval.score === 2
      ? 'bg-amber-500'
      : 'bg-rose-500'

  return (
    <div className="w-full">
      {sessionExpiredBanner && (
        <div
          role="alert"
          className="mb-4 rounded-2xl border border-amber-300 bg-amber-50/95 p-3.5 text-xs text-amber-950 animate-in fade-in"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="size-4 shrink-0 text-amber-600 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-extrabold text-amber-950">Session Expired — Please Log In Again</p>
              <p className="text-[11px] leading-relaxed text-amber-900/90">{sessionExpiredBanner}</p>
            </div>
          </div>
        </div>
      )}

      {/* 3-Step Visual Flow Stepper */}
      {(() => {
        const hasPrimary = Boolean(
          currentUser?.hasGoogle || currentUser?.hasGmail || (currentUser?.email && isGmailEmail(currentUser.email))
        )
        const hasPhone = Boolean(currentUser?.phone || currentUser?.hasTelegram)
        const step2Active = mode === 'whatsapp' || (hasPrimary && !hasPhone)
        const step3Active = hasPrimary && hasPhone

        return (
          <div
            aria-label="Account setup steps"
            className="mb-6 flex items-start justify-center gap-2 px-2"
          >
            <div className="flex flex-col items-center w-20 text-center">
              <div
                className={`flex size-11 items-center justify-center rounded-2xl transition-colors ${
                  hasPrimary
                    ? 'bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200/80'
                    : 'bg-[#E8F1FF] text-[#2563EB] ring-1 ring-blue-200/70'
                }`}
              >
                <UserPlus className="size-[18px]" />
              </div>
              <span
                className={`mt-2 text-[11px] leading-tight ${
                  !step2Active && !step3Active ? 'font-bold text-slate-950' : 'font-semibold text-slate-700'
                }`}
              >
                Create
                <br />
                Account
              </span>
            </div>

            <div className="mt-5 h-px flex-1 max-w-[44px] bg-slate-200/90" />

            <div className="flex flex-col items-center w-20 text-center">
              <div
                className={`flex size-11 items-center justify-center rounded-2xl transition-colors ${
                  hasPhone
                    ? 'bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200/80'
                    : step2Active
                    ? 'bg-[#E8F1FF] text-[#2563EB] ring-1 ring-blue-200/70'
                    : 'bg-slate-100/90 text-slate-500'
                }`}
              >
                <Send className="size-[17px]" />
              </div>
              <span
                className={`mt-2 text-[11px] leading-tight ${
                  step2Active ? 'font-bold text-slate-950' : 'font-semibold text-slate-700'
                }`}
              >
                Connect
                <br />
                Telegram
              </span>
            </div>

            <div className="mt-5 h-px flex-1 max-w-[44px] bg-slate-200/90" />

            <div className="flex flex-col items-center w-20 text-center">
              <div
                className={`flex size-11 items-center justify-center rounded-2xl transition-colors ${
                  step3Active
                    ? 'bg-[#E8F1FF] text-[#2563EB] ring-1 ring-blue-200/70'
                    : 'bg-slate-100/90 text-slate-500'
                }`}
              >
                <Layers className="size-[18px]" />
              </div>
              <span
                className={`mt-2 text-[11px] leading-tight ${
                  step3Active ? 'font-bold text-slate-950' : 'font-semibold text-slate-700'
                }`}
              >
                Start
                <br />
                Splitting
              </span>
            </div>
          </div>
        )
      })()}

      {/* Connected Account Banner (single clean banner, no duplicate stacking) */}
      {currentUser && (() => {
        const hasPrimaryAccount = Boolean(
          currentUser.hasGoogle || currentUser.hasGmail || isGmailEmail(currentUser.email)
        )
        const hasPhoneAccount = Boolean(currentUser.phone)
        const needsTelegramStep = hasPrimaryAccount && !hasPhoneAccount
        const needsGoogleStep = hasPhoneAccount && !hasPrimaryAccount

        if (needsTelegramStep || needsGoogleStep) {
          return (
            <div className="mb-4 flex items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 shadow-xs">
              <div className="min-w-0">
                <p className="font-bold text-amber-900 truncate">
                  {needsTelegramStep
                    ? 'WhatsApp Verification Required'
                    : 'Google Connection Required'}
                </p>
                <p className="text-[11px] text-amber-800 truncate">
                  Connected as <strong>{currentUser.name}</strong>
                  {currentUser.email ? ` (${currentUser.email})` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setError(null)
                    setErrorCode(null)
                    setSuccessMsg(null)
                    setRequiredStep(needsTelegramStep ? 'verify-telegram' : 'verify-google')
                  }}
                  className="flex items-center gap-1 rounded-xl bg-amber-600 px-3 py-1.5 font-bold text-white hover:bg-amber-700 transition-colors cursor-pointer"
                >
                  <span>{needsTelegramStep ? 'Verify Phone' : 'Connect Google'}</span>
                  <ArrowRight className="size-3" />
                </button>
                <button
                  type="button"
                  aria-label="Sign out current user"
                  onClick={handleStepLogout}
                  className="rounded-xl border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100/70 transition-colors cursor-pointer"
                >
                  Log out
                </button>
              </div>
            </div>
          )
        }

        return (
          <div className="mb-4 flex items-center justify-between rounded-2xl border border-emerald-200/80 bg-emerald-50/80 px-4 py-3 text-xs text-emerald-950 shadow-xs">
            <div className="flex items-center gap-2">
              <span className="flex size-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>
                Connected as <strong>{currentUser.name}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                onSuccess?.()
                router.push('/split')
              }}
              className="flex items-center gap-1 font-bold text-emerald-700 hover:text-emerald-900 transition-colors cursor-pointer"
            >
              Go to App <ArrowRight className="size-3" />
            </button>
          </div>
        )
      })()}

      {/* Tab Switcher: Gliding capsule indicator + Sign In / Create Account / Telegram */}
      {(() => {
        const showTelegramTab = telegramUnlocked || mode === 'whatsapp'
        const tabCount = showTelegramTab ? 3 : 2
        const activeTabIndex = mode === 'login' ? 0 : mode === 'register' ? 1 : 2

        return (
          <div className="relative flex rounded-full bg-[#EEF3FA] p-1 mb-5 border border-slate-200/70">
            <div aria-hidden="true" className="pointer-events-none absolute inset-1">
              <div
                data-testid="auth-tab-slider"
                style={{
                  width: `${100 / tabCount}%`,
                  transform: `translate3d(${activeTabIndex * 100}%, 0, 0)`,
                }}
                className={`h-full rounded-full transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  mode === 'whatsapp'
                    ? 'bg-[#229ED9] shadow-md shadow-sky-500/25'
                    : 'bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] shadow-md shadow-blue-600/25'
                }`}
              />
            </div>

            <button
              type="button"
              aria-pressed={mode === 'login'}
              onClick={() => switchMode('login')}
              className={`relative z-10 flex-1 min-w-0 rounded-full py-2.5 text-xs font-bold transition-colors duration-200 cursor-pointer ${
                mode === 'login' ? 'text-white' : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              aria-pressed={mode === 'register'}
              onClick={() => switchMode('register')}
              className={`relative z-10 flex-1 min-w-0 rounded-full py-2.5 text-xs font-bold transition-colors duration-200 cursor-pointer ${
                mode === 'register' ? 'text-white' : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              Create Account
            </button>
            {showTelegramTab && (
              <button
                type="button"
                aria-pressed={mode === 'whatsapp'}
                onClick={() => switchMode('whatsapp')}
                className={`relative z-10 flex-1 min-w-0 rounded-full py-2.5 text-xs font-bold transition-colors duration-200 flex items-center justify-center gap-1.5 cursor-pointer ${
                  mode === 'whatsapp' ? 'text-white' : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                <Smartphone className="size-3.5" />
                <span>WhatsApp</span>
              </button>
            )}
          </div>
        )
      })()}

      {/* Mode Content Panel with directional horizontal slide transition */}
      <div
        key={`auth-mode-panel-${mode}-${tabSwitchNonce}`}
        data-testid="auth-mode-panel"
        className={
          tabSwitchNonce > 0
            ? slideDirection === 'right'
              ? 'animate-tab-slide-right'
              : 'animate-tab-slide-left'
            : ''
        }
      >
      {/* Primary Registration / Sign-In Section (Image 1 Google + Email Stack) */}
      {mode !== 'whatsapp' && (
        <div className="mb-4 space-y-3">
          {/* Option 1: Continue with Google */}
          <button
            type="button"
            aria-label="Google"
            onClick={() => handleGoogleLogin(false)}
            disabled={googleLoading}
            className="w-full flex items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white py-3.5 px-4 text-xs sm:text-[13px] font-bold text-slate-950 hover:border-blue-300 hover:bg-[#F7FAFF] transition-all shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:shadow-sm cursor-pointer disabled:opacity-60"
          >
            <span className="flex size-5 shrink-0 items-center justify-center">
              {googleLoading ? (
                <span className="inline-block size-4 animate-spin rounded-full border-2 border-[#2563EB] border-t-transparent" />
              ) : (
                <svg className="size-[18px]" viewBox="0 0 24 24">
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
            </span>
            <span className="flex-1 text-center font-bold text-slate-950">
              {googleLoading ? 'Connecting...' : 'Continue with Google'}
            </span>
            <ChevronRight className="size-4 shrink-0 text-[#2563EB]" />
          </button>

          {/* Option 2: Continue with Email — inauguration ceremony fallen lounge banner / rises on fold */}
          <div ref={emailBannerRef} className={`relative z-20 transition-[margin] duration-500 ${emailExpanded ? 'mb-3' : 'mb-0'}`}>
            {(emailExpanded || emailFolding) && (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                className={`pointer-events-none absolute -top-3.5 -left-2.5 size-6 text-[#2563EB] ${
                  emailFolding ? 'animate-lounge-banner-sparks-out' : 'animate-lounge-banner-sparks'
                }`}
              >
                <path
                  d="M15 9L13 2.5M9.5 12L3.5 6.5M6.5 17L1.5 15.5"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </svg>
            )}
            <button
              key={`email-banner-${
                emailExpanded ? `fall-${emailDropNonce}` : emailFolding ? `rise-${emailFoldNonce}` : 'level'
              }`}
              type="button"
              aria-expanded={emailExpanded}
              onClick={() => {
                setError(null)
                setErrorCode(null)
                if (emailExpanded) {
                  const prefersReducedMotion = Boolean(
                    typeof window !== 'undefined' &&
                      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
                  )
                  if (emailFoldTimerRef.current) {
                    clearTimeout(emailFoldTimerRef.current)
                  }
                  setEmailExpanded(false)
                  setEmailFoldNonce((n) => n + 1)
                  if (prefersReducedMotion) {
                    setEmailFolding(false)
                    ;(authPageMotion ?? authCardRibbon?.setRibbonState)?.({
                      expanded: false,
                      folding: false,
                    })
                    return
                  }
                  setEmailFolding(true)
                  ;(authPageMotion ?? authCardRibbon?.setRibbonState)?.({
                    expanded: false,
                    folding: true,
                  })
                  emailFoldTimerRef.current = setTimeout(() => {
                    setEmailFolding(false)
                    emailFoldTimerRef.current = null
                  }, 520)
                } else {
                  if (emailFoldTimerRef.current) {
                    clearTimeout(emailFoldTimerRef.current)
                    emailFoldTimerRef.current = null
                  }
                  setEmailFolding(false)
                  setEmailExpanded(true)
                  setEmailDropNonce((n) => n + 1)
                  ;(authPageMotion ?? authCardRibbon?.setRibbonState)?.({
                    expanded: true,
                    folding: false,
                  })
                }
              }}
              className={`w-full flex items-center justify-between gap-3 rounded-2xl border py-3.5 px-4 text-xs sm:text-[13px] font-bold transition-colors cursor-pointer ${
                emailExpanded
                  ? 'border-blue-300/90 bg-gradient-to-r from-[#EFF6FF] to-[#E5EFFF] text-slate-950 shadow-md shadow-blue-500/10 animate-lounge-banner-fall'
                  : emailFolding
                  ? 'border-slate-200/90 bg-white text-slate-950 shadow-sm animate-lounge-banner-rise'
                  : 'border-slate-200/90 bg-white text-slate-950 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-blue-300 hover:bg-[#F7FAFF] hover:shadow-sm'
              }`}
            >
              <Mail className="size-[18px] shrink-0 text-[#2563EB]" />
              <span className="flex-1 text-center font-bold text-slate-950">
                Continue with Email
              </span>
              <ChevronRight
                className={`size-4 shrink-0 text-[#2563EB] transition-transform duration-300 ${
                  emailExpanded ? 'translate-x-0.5' : ''
                }`}
              />
            </button>
          </div>
        </div>
      )}

      {/* Error & Success Alerts */}
      {error && (
        <div
          key={isWrongPasswordError ? `wrong-pwd-${wrongPasswordNonce}` : 'auth-error'}
          role="alert"
          data-wrong-password-alert={isWrongPasswordError ? 'true' : undefined}
          className={`mb-4 rounded-xl bg-red-50 border p-3 text-xs font-medium text-red-700 [overflow-wrap:anywhere] animate-in fade-in ${
            isWrongPasswordError
              ? 'border-red-300 shadow-[0_10px_24px_-10px_rgba(220,38,38,0.28)]'
              : 'border-red-200/80 space-y-2'
          }`}
        >
          <div className={isWrongPasswordError ? 'flex items-center gap-3' : 'space-y-2'}>
            {isWrongPasswordError && (
              <WrongPasswordCharacter
                active
                inline
                triggerNonce={wrongPasswordNonce}
                className={isModal ? 'shrink-0' : 'shrink-0 lg:hidden'}
              />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              {isWrongPasswordError && (
                <div className="inline-flex items-center gap-1 rounded-full bg-red-100 border border-red-200 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-red-700">
                  <Lock className="size-3" />
                  <span>Wrong Password</span>
                </div>
              )}
              <div className="flex items-start gap-2">
                <AlertCircle className="size-4 shrink-0 text-red-600 mt-0.5" />
                <span>{error}</span>
              </div>
              {errorCode === 'ACCOUNT_NOT_FOUND' && (
                <button
                  type="button"
                  onClick={() => {
                    setRegEmail(loginEmail.trim().toLowerCase())
                    switchMode('register', { expandEmail: true })
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-700 transition-colors cursor-pointer"
                >
                  <span>Create Account with this Gmail</span>
                  <ArrowRight className="size-3" />
                </button>
              )}
              {(errorCode === 'ACCOUNT_ALREADY_EXISTS' || errorCode === 'USE_GOOGLE_OAUTH' || errorCode === 'GOOGLE_ACCOUNT_EXISTS') && (
                <button
                  type="button"
                  onClick={() => {
                    if (errorCode === 'ACCOUNT_ALREADY_EXISTS') {
                      setLoginEmail(regEmail.trim().toLowerCase())
                      switchMode('login', { expandEmail: true })
                    } else {
                      handleGoogleLogin(false)
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-black transition-colors cursor-pointer"
                >
                  <span>{errorCode === 'ACCOUNT_ALREADY_EXISTS' ? 'Switch to Sign In' : 'Continue with Google'}</span>
                  <ArrowRight className="size-3" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {successMsg && (
        <div
          data-testid="auth-success-alert"
          className="mb-4 flex items-center gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200/80 p-3 text-xs font-medium text-emerald-800 animate-in fade-in"
        >
          <SuccessPasswordCharacter
            active
            inline
            triggerNonce={successPasswordNonce}
            className={isModal ? 'shrink-0' : 'shrink-0 lg:hidden'}
          />
          <Check className="size-4 shrink-0 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* DROPPED EMAIL & STRONG PASSWORD ITEMS (cascades down on open, folds smoothly upward on close) */}
      {mode !== 'whatsapp' && (emailExpanded || emailFolding) && (() => {
        const dividerAnim = getEmailItemAnim(0, mode === 'login' ? 5 : 7)
        const l1 = getEmailItemAnim(1, 5)
        const l2 = getEmailItemAnim(2, 5)
        const l3 = getEmailItemAnim(3, 5)
        const l4 = getEmailItemAnim(4, 5)
        const r1 = getEmailItemAnim(1, 7)
        const r2 = getEmailItemAnim(2, 7)
        const r3 = getEmailItemAnim(3, 7)
        const r4 = getEmailItemAnim(4, 7)
        const r5 = getEmailItemAnim(5, 7)
        const r6 = getEmailItemAnim(6, 7)

        return (
          <div
            data-testid="email-accordion"
            aria-hidden={emailFolding || undefined}
            className={`grid transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              emailFolding ? 'grid-rows-[0fr] opacity-0 pointer-events-none' : 'grid-rows-[1fr] opacity-100'
            }`}
          >
            <div className={emailFolding ? 'min-h-0 overflow-hidden' : 'min-h-0'}>
              <div
                ref={emailFormRef}
                key={`email-drop-items-${mode}-${emailDropNonce}`}
                data-testid="email-drop-items"
                className="pt-1 space-y-4"
              >
                <div
                  className={`relative pt-1 text-center ${dividerAnim.className}`}
                  style={dividerAnim.style}
                >
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-blue-200/70" />
                  </div>
                  <span className="relative bg-white px-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    Or use Gmail &amp; strong password
                  </span>
                </div>

                {/* LOGIN FORM */}
                {mode === 'login' && (
                  <form onSubmit={handleLogin} className="space-y-4">
                    <div className={l1.className} style={l1.style}>
                      <label htmlFor="login-gmail" className="block text-xs font-bold text-slate-800 mb-1.5">
                        Gmail Address
                      </label>
                      <div className="relative">
                        <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                        <input
                          id="login-gmail"
                          type="email"
                          value={loginEmail}
                          onChange={(e) => setLoginEmail(e.target.value)}
                          placeholder="yourname@gmail.com"
                          required
                          className="w-full rounded-xl border border-blue-200/80 bg-[#FAFCFF] py-2.5 pl-10 pr-3.5 text-xs text-slate-900 outline-none transition-all placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:ring-4 focus:ring-blue-500/10"
                        />
                      </div>
                      <p className="mt-1 text-[10px] text-slate-400">
                        Only personal @gmail.com / @googlemail.com addresses (or Continue with Google above).
                      </p>
                    </div>

                    <div className={l2.className} style={l2.style}>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="login-password" className="text-xs font-bold text-slate-800">
                          Password
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setErrorCode('FORGOT_PASSWORD_HINT')
                            setError('Use Continue with Google to recover access, or verify your strong account password.')
                          }}
                          className="text-[11px] font-semibold text-[#2563EB] hover:text-blue-700 hover:underline cursor-pointer"
                        >
                          Forgot password?
                        </button>
                      </div>
                      <div className="relative">
                        <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          value={loginPassword}
                          onChange={(e) => {
                            setLoginPassword(e.target.value)
                            if (isWrongPasswordError) {
                              setError(null)
                              setErrorCode(null)
                            }
                          }}
                          placeholder="Enter your strong password (8+ chars)"
                          required
                          className="w-full rounded-xl border border-blue-200/80 bg-[#FAFCFF] py-2.5 pl-10 pr-10 text-xs text-slate-900 outline-none transition-all placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:ring-4 focus:ring-blue-500/10"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                        >
                          {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </button>
                      </div>
                    </div>

                    <div
                      className={`flex items-center justify-between pt-1 ${l3.className}`}
                      style={l3.style}
                    >
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="size-4 rounded border-blue-300 text-[#2563EB] accent-[#2563EB] focus:ring-blue-500"
                        />
                        <span className="text-xs font-medium text-slate-600">Remember this device</span>
                      </label>
                    </div>

                    <div className={l4.className} style={l4.style}>
                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#2563EB] py-3 text-xs font-bold text-white shadow-md shadow-blue-600/20 hover:bg-blue-700 hover:shadow-lg transition-all active:scale-[0.99] disabled:opacity-60 cursor-pointer mt-1"
                      >
                        {loading ? (
                          <span>Signing in...</span>
                        ) : (
                          <>
                            <span>Sign In to SplitLedger</span>
                            <ArrowRight className="size-3.5" />
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}

                {/* REGISTER FORM */}
                {mode === 'register' && (
                  <form onSubmit={handleRegister} className="space-y-3.5">
                    <div className={r1.className} style={r1.style}>
                      <label htmlFor="reg-name" className="block text-xs font-bold text-slate-800 mb-1.5">
                        Full Name
                      </label>
                      <div className="relative">
                        <User className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                        <input
                          id="reg-name"
                          type="text"
                          value={regName}
                          onChange={(e) => setRegName(e.target.value)}
                          placeholder="e.g. Maya Sharma"
                          required
                          className="w-full rounded-xl border border-blue-200/80 bg-[#FAFCFF] py-2.5 pl-10 pr-3.5 text-xs text-slate-900 outline-none transition-all placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:ring-4 focus:ring-blue-500/10"
                        />
                      </div>
                    </div>

                    <div className={r2.className} style={r2.style}>
                      <label htmlFor="reg-gmail" className="block text-xs font-bold text-slate-800 mb-1.5">
                        Gmail Address
                      </label>
                      <div className="relative">
                        <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                        <input
                          id="reg-gmail"
                          type="email"
                          value={regEmail}
                          onChange={(e) => setRegEmail(e.target.value)}
                          placeholder="yourname@gmail.com"
                          required
                          className="w-full rounded-xl border border-blue-200/80 bg-[#FAFCFF] py-2.5 pl-10 pr-3.5 text-xs text-slate-900 outline-none transition-all placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:ring-4 focus:ring-blue-500/10"
                        />
                      </div>
                      {regEmailCheck && regEmail.includes('@') && (
                        <p
                          className={`mt-1 text-[10px] font-medium ${
                            regEmailCheck.valid ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {regEmailCheck.valid ? 'Valid personal Gmail format' : regEmailCheck.error}
                        </p>
                      )}
                    </div>

                    <div className={r3.className} style={r3.style}>
                      <label htmlFor="reg-password" className="block text-xs font-bold text-slate-800 mb-1.5">
                        Strong Password
                      </label>
                      <div className="relative">
                        <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                        <input
                          id="reg-password"
                          type={showPassword ? 'text' : 'password'}
                          value={regPassword}
                          onChange={(e) => {
                            setRegPassword(e.target.value)
                            if (isWrongPasswordError) {
                              setError(null)
                              setErrorCode(null)
                            }
                          }}
                          placeholder="Min 8 chars: A-Z, a-z, 0-9 & !@#$"
                          required
                          minLength={8}
                          className="w-full rounded-xl border border-blue-200/80 bg-[#FAFCFF] py-2.5 pl-10 pr-10 text-xs text-slate-900 outline-none transition-all placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:ring-4 focus:ring-blue-500/10"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                        >
                          {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </button>
                      </div>

                      {regPassword.length > 0 && (
                        <div className="mt-2 rounded-xl border border-blue-200/70 bg-[#F5F9FF] p-2.5 space-y-2">
                          <div className="flex items-center justify-between text-[10px] font-bold">
                            <span className="text-slate-500">Password Quality</span>
                            <span
                              className={
                                regPasswordEval.valid
                                  ? 'text-emerald-700'
                                  : regPasswordEval.score >= 2
                                  ? 'text-amber-700'
                                  : 'text-rose-600'
                              }
                            >
                              {regPasswordEval.label}
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-1">
                            {[1, 2, 3, 4].map((bar) => (
                              <div
                                key={bar}
                                className={`h-1.5 rounded-full transition-colors ${
                                  regPasswordEval.score >= bar ? strengthColor : 'bg-slate-200'
                                }`}
                              />
                            ))}
                          </div>
                          <div className="grid grid-cols-2 gap-1 text-[10px]">
                            <span className={regPasswordEval.checks.minLength ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                              {regPasswordEval.checks.minLength ? '✓' : '•'} 8+ characters
                            </span>
                            <span
                              className={
                                regPasswordEval.checks.hasUpper && regPasswordEval.checks.hasLower
                                  ? 'text-emerald-700 font-semibold'
                                  : 'text-slate-500'
                              }
                            >
                              {regPasswordEval.checks.hasUpper && regPasswordEval.checks.hasLower ? '✓' : '•'} Upper &amp; lowercase
                            </span>
                            <span className={regPasswordEval.checks.hasNumber ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                              {regPasswordEval.checks.hasNumber ? '✓' : '•'} Number (0–9)
                            </span>
                            <span className={regPasswordEval.checks.hasSpecial ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                              {regPasswordEval.checks.hasSpecial ? '✓' : '•'} Symbol (!@#$)
                            </span>
                          </div>
                          {(!regPasswordEval.checks.noCommonPattern ||
                            !regPasswordEval.checks.noPersonalInfo ||
                            !regPasswordEval.checks.noSpaces) && (
                            <p className="text-[10px] font-semibold text-rose-600">
                              {!regPasswordEval.checks.noSpaces
                                ? 'Remove spaces from password.'
                                : !regPasswordEval.checks.noPersonalInfo
                                ? 'Password cannot contain your name or Gmail username.'
                                : 'Avoid common words or sequences like 1234 or password.'}
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    <div className={r4.className} style={r4.style}>
                      <label htmlFor="reg-confirm-password" className="block text-xs font-bold text-slate-800 mb-1.5">
                        Confirm Password
                      </label>
                      <div className="relative">
                        <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                        <input
                          id="reg-confirm-password"
                          type={showPassword ? 'text' : 'password'}
                          value={regConfirmPassword}
                          onChange={(e) => {
                            setRegConfirmPassword(e.target.value)
                            if (isWrongPasswordError) {
                              setError(null)
                              setErrorCode(null)
                            }
                          }}
                          placeholder="Re-enter strong password"
                          required
                          className="w-full rounded-xl border border-blue-200/80 bg-[#FAFCFF] py-2.5 pl-10 pr-3.5 text-xs text-slate-900 outline-none transition-all placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:ring-4 focus:ring-blue-500/10"
                        />
                      </div>
                    </div>

                    <div className={`pt-1 ${r5.className}`} style={r5.style}>
                      <label className="flex items-start gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={agreeTerms}
                          onChange={(e) => setAgreeTerms(e.target.checked)}
                          className="mt-0.5 size-4 rounded border-blue-300 text-[#2563EB] accent-[#2563EB] focus:ring-blue-500"
                        />
                        <span className="text-[11px] leading-tight text-slate-600">
                          I agree to the <span className="font-semibold text-slate-900">Terms of Service</span> and acknowledge private, client-side encryption.
                        </span>
                      </label>
                    </div>

                    <div className={r6.className} style={r6.style}>
                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#2563EB] py-3 text-xs font-bold text-white shadow-md shadow-blue-600/20 hover:bg-blue-700 hover:shadow-lg transition-all active:scale-[0.99] disabled:opacity-60 cursor-pointer mt-1"
                      >
                        {loading ? (
                          <span>Creating your account...</span>
                        ) : (
                          <>
                            <span>Create Free Account</span>
                            <ArrowRight className="size-3.5" />
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        )
      })()}

      {/* Returning Telegram Quick Sign-In Option (Sign In mode only) */}
      {mode === 'login' && (
        <div className={`transition-[margin,padding] duration-500 ${emailExpanded || emailFolding ? 'mt-4 pt-3 border-t border-blue-100' : 'mt-3'}`}>
          <button
            type="button"
            onClick={() => switchMode('whatsapp')}
            className="w-full flex items-center justify-between gap-3 rounded-2xl border border-sky-200/90 bg-[#F0F9FF] py-3 px-4 text-xs sm:text-[13px] font-bold text-slate-900 hover:bg-sky-100/75 hover:border-sky-300 transition-colors shadow-xs cursor-pointer"
          >
            <Smartphone className="size-[18px] shrink-0 text-[#229ED9]" />
            <span className="flex-1 text-center font-bold text-slate-900">
              {telegramUnlocked ? 'Sign in with WhatsApp (Unlocked)' : 'Sign in with WhatsApp'}
            </span>
            {!telegramUnlocked ? (
              <span className="rounded-full bg-white/95 border border-sky-200 px-2 py-0.5 text-[10px] font-bold text-sky-700 shrink-0">
                Verified Users
              </span>
            ) : (
              <ChevronRight className="size-4 shrink-0 text-[#229ED9]" />
            )}
          </button>
        </div>
      )}

      {/* STAGE 3: RETURNING TELEGRAM LOGIN (accessible anytime from Sign In for verified users; backend enforces TELEGRAM_NOT_LINKED) */}
      {mode === 'whatsapp' && (
        <div className="space-y-3">
          {!currentUser?.hasGoogle ? (
            <div
              role="alert"
              className="rounded-2xl border border-amber-300 bg-amber-50/95 p-4 text-xs text-amber-950 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="size-4 shrink-0 text-amber-600 mt-0.5" />
                <div className="space-y-1">
                  <h4 className="text-xs font-extrabold text-amber-950">
                    Connect with Google first
                  </h4>
                  <p className="text-[11px] leading-relaxed text-amber-900">
                    WhatsApp sign-in is only enabled after your account is connected with Google.
                    Please continue with Google first, then verify your WhatsApp number.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={googleLoading}
                onClick={() => handleGoogleLogin(false)}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-slate-950 py-2.5 px-3 text-xs font-bold text-white hover:bg-black transition-colors cursor-pointer disabled:opacity-60"
              >
                <span>{googleLoading ? 'Opening Google...' : 'Continue with Google'}</span>
              </button>
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2.5 text-[11px] text-sky-950 leading-relaxed">
                <strong>WhatsApp Verification:</strong> Your Google account ({currentUser.email}) is
                connected. Verify your WhatsApp number to complete login.
              </div>
              <WhatsAppVerify
                redirectOnSuccess={false}
                onRequireGoogleFirst={() => handleGoogleLogin(false)}
                onSuccess={(_phone, details) => {
              clearSessionExpiredNotice()
              setSessionExpiredBanner(null)
              markTelegramLoginUnlocked()
              setTelegramUnlocked(true)
              if (details?.user) {
                setCurrentUser(details.user)
              }
              if (
                details?.hasGoogle ||
                details?.user?.hasGmail ||
                (details?.user?.email && isGmailEmail(details.user.email))
              ) {
                setRequiredStep(null)
                setSuccessMsg('WhatsApp verified! Redirecting to SplitLedger...')
                setTimeout(() => {
                  onSuccess?.()
                  router.push('/split')
                }, 500)
              } else {
                setError(null)
                setErrorCode(null)
                setSuccessMsg(null)
                setRequiredStep('verify-google')
              }
            }}
          />
          </>
          )}
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className="font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              ← Use Google or Gmail instead
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className="font-bold text-blue-600 hover:text-blue-800 cursor-pointer"
            >
              New user? Create Account →
            </button>
          </div>
        </div>
      )}
      </div>

      {/* Guest Mode fallback */}
      <div ref={guestLinkRef} className="mt-5 text-center">
        <Link
          href="/split"
          onClick={onSuccess}
          className="text-xs font-medium text-slate-500 hover:text-slate-800 transition-colors underline"
        >
          Continue as Guest without account →
        </Link>
      </div>
    </div>
  )
}
