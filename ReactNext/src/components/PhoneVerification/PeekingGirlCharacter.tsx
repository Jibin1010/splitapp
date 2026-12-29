'use client'

import * as React from 'react'
import { motion, AnimatePresence } from 'motion/react'

import { preloadWebpBlob, prefetchWebpBlob } from '@/lib/animated-webp'
import { WebpStageImage } from '@/components/animations/WebpStageImage'

const PEEK_EVENT = 'splitledger:wa-otp-peek'
const PASSWORD_PEEK_EVENT = 'splitledger:auth-password-peek'
const EYES_CLOSED_EVENT = 'splitledger:wa-otp-eyes-closed'
const ENTER_DURATION_MS = 6280 // 151 frames @ 42ms (~6342ms) ending cleanly at rest frame #150
const PEEK_EMERGE_MIN_MS = 1200 // Wait for initial emerge from behind edge before closing if user types immediately
const CLOSE_ENTER_DURATION_MS = 2720 // 64 frames (2762ms, 2x optical-flow slowed) ending cleanly at rest frame #285

let warmedAssets = false
let latestWaOtpEyesClosed = false
let latestAuthPasswordPeek = false

/**
 * Hints the browser HTTP cache to prefetch the WhatsApp OTP character WebPs early
 * (e.g. while entering the phone number) so immediate typing has zero network stall.
 */
export function warmWaOtpGirlAssets() {
  if (typeof document === 'undefined' || warmedAssets) return
  warmedAssets = true
  const urls = [
    '/animations/girl-peek-enter.webp',
    '/animations/girl-peek-loop.webp',
    '/animations/girl-eyes-closed-enter.webp',
    '/animations/girl-eyes-closed-loop.webp',
    '/animations/girl-wrong-password-enter.webp?v=d2c6a56a',
    '/animations/girl-wrong-password-loop.webp?v=d2c6a56a',
    '/animations/girl-success-enter.webp',
    '/animations/girl-success-loop.webp',
  ]
  // Fetch into the shared in-memory Blob cache. A `<link rel="prefetch">`
  // would only duplicate each request and cannot feed the blob-URL pipeline.
  if (process.env.NODE_ENV !== 'test') {
    for (const href of urls) {
      void prefetchWebpBlob(href)
    }
  }
}

export function dispatchWaOtpPeek(active: boolean) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(PEEK_EVENT, { detail: { active } }))
}

export function dispatchAuthPasswordPeek(active: boolean) {
  latestAuthPasswordPeek = active
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(PASSWORD_PEEK_EVENT, { detail: { active } }))
}

export function dispatchWaOtpEyesClosed(closed: boolean) {
  latestWaOtpEyesClosed = closed
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(EYES_CLOSED_EVENT, { detail: { closed } }))
}

export function useWaOtpPeekActive(): boolean {
  const [active, setActive] = React.useState(false)

  React.useEffect(() => {
    const syncFromDom = () => {
      const present = Boolean(document.querySelector('[data-wa-otp-screen="true"]'))
      setActive(present)
    }

    syncFromDom()

    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail
      if (typeof detail?.active === 'boolean') {
        setActive(detail.active)
      } else {
        syncFromDom()
      }
    }

    window.addEventListener(PEEK_EVENT, onEvent)
    return () => {
      window.removeEventListener(PEEK_EVENT, onEvent)
    }
  }, [])

  return active
}

export function useAuthPasswordPeekActive(): boolean {
  const [active, setActive] = React.useState(() => latestAuthPasswordPeek)

  React.useEffect(() => {
    setActive(latestAuthPasswordPeek)
    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail as { active?: unknown } | undefined
      if (typeof detail?.active === 'boolean') {
        setActive(detail.active)
      }
    }
    window.addEventListener(PASSWORD_PEEK_EVENT, onEvent)
    return () => window.removeEventListener(PASSWORD_PEEK_EVENT, onEvent)
  }, [])

  return active
}

/**
 * Closes eyes immediately on the 2nd typed character (`charCount >= 2`) or
 * `delayMs` (1 second) after typing the 1st character, reopening when cleared.
 */
export function useSecondCharOrDelayClose(
  charCount: number,
  active: boolean,
  delayMs = 1000
): boolean {
  const [timedClosed, setTimedClosed] = React.useState(false)

  React.useEffect(() => {
    if (!active || charCount <= 0) {
      setTimedClosed(false)
      return
    }
    if (charCount >= 2) {
      setTimedClosed(true)
      return
    }
    if (timedClosed) return
    const timer = setTimeout(() => {
      setTimedClosed(true)
    }, delayMs)
    return () => clearTimeout(timer)
  }, [charCount, active, delayMs, timedClosed])

  return active && charCount > 0 && (charCount >= 2 || timedClosed)
}

export function useWaOtpEyesClosed(): boolean {
  const [closed, setClosed] = React.useState(() => latestWaOtpEyesClosed)

  React.useEffect(() => {
    setClosed(latestWaOtpEyesClosed)
    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail as { closed?: unknown } | undefined
      if (typeof detail?.closed === 'boolean') {
        setClosed(detail.closed)
      }
    }
    window.addEventListener(EYES_CLOSED_EVENT, onEvent)
    return () => window.removeEventListener(EYES_CLOSED_EVENT, onEvent)
  }, [])

  return closed
}

interface PeekingGirlCharacterProps {
  active: boolean
  eyesClosed?: boolean
  softWhiteBlend?: boolean
  className?: string
}

/**
 * Animated transparent peeking character that slides out from behind the left edge
 * of the card while the user is on the WhatsApp OTP verification screen.
 * Plays the peek-in sequence once from Frame 0, swaps cleanly at rest frame #150
 * to a 24fps blink loop, and smoothly closes her eyes once the user starts typing.
 */
export function PeekingGirlCharacter({
  active,
  eyesClosed: controlledEyesClosed,
  softWhiteBlend = false,
  className = '',
}: PeekingGirlCharacterProps) {
  const eventEyesClosed = useWaOtpEyesClosed()
  const eyesClosed = controlledEyesClosed ?? eventEyesClosed

  const [enterSrc, setEnterSrc] = React.useState<string | null>(null)
  const [loopSrc, setLoopSrc] = React.useState<string | null>(null)
  const [closeEnterSrc, setCloseEnterSrc] = React.useState<string | null>(null)
  const [closeLoopSrc, setCloseLoopSrc] = React.useState<string | null>(null)

  const [showLoop, setShowLoop] = React.useState(false)
  const [closeReady, setCloseReady] = React.useState(false)
  const [showClosedLoop, setShowClosedLoop] = React.useState(false)

  const peekTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeDelayTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const enterStartedAtRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    if (!active) {
      if (peekTimerRef.current) clearTimeout(peekTimerRef.current)
      if (closeDelayTimerRef.current) clearTimeout(closeDelayTimerRef.current)
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
      enterStartedAtRef.current = null
      setShowLoop(false)
      setCloseReady(false)
      setShowClosedLoop(false)
      return
    }

    let cancelled = false
    const revokedUrls: string[] = []
    enterStartedAtRef.current = null
    setShowLoop(false)
    setCloseReady(false)
    setShowClosedLoop(false)

    // Preload all four WebP animations as fresh Blob URLs so each stage starts cleanly
    // at Frame 0 the exact millisecond it mounts.
    const isCancelled = () => cancelled
    preloadWebpBlob('/animations/girl-peek-enter.webp', setEnterSrc, revokedUrls, isCancelled)
    preloadWebpBlob('/animations/girl-peek-loop.webp', setLoopSrc, revokedUrls, isCancelled)
    preloadWebpBlob('/animations/girl-eyes-closed-enter.webp', setCloseEnterSrc, revokedUrls, isCancelled)
    preloadWebpBlob('/animations/girl-eyes-closed-loop.webp', setCloseLoopSrc, revokedUrls, isCancelled)

    return () => {
      cancelled = true
      if (peekTimerRef.current) clearTimeout(peekTimerRef.current)
      if (closeDelayTimerRef.current) clearTimeout(closeDelayTimerRef.current)
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
      for (const u of revokedUrls) URL.revokeObjectURL(u)
      enterStartedAtRef.current = null
      setEnterSrc(null)
      setLoopSrc(null)
      setCloseEnterSrc(null)
      setCloseLoopSrc(null)
    }
  }, [active])

  React.useEffect(() => {
    if (!active) return
    if (closeDelayTimerRef.current) {
      clearTimeout(closeDelayTimerRef.current)
      closeDelayTimerRef.current = null
    }

    if (eyesClosed) {
      // Wait for initial peek emergence (~1.2s) if the user begins typing immediately,
      // avoiding an abrupt mid-slide teleport into the eye-closing sequence.
      const startedAt = enterStartedAtRef.current
      const elapsed = startedAt ? Date.now() - startedAt : PEEK_EMERGE_MIN_MS
      const remaining = showLoop || !startedAt ? 0 : Math.max(0, PEEK_EMERGE_MIN_MS - elapsed)

      const activateClose = () => {
        if (peekTimerRef.current) clearTimeout(peekTimerRef.current)
        setShowLoop(true)
        setShowClosedLoop(false)
        setCloseReady(true)
      }

      if (remaining === 0) {
        activateClose()
      } else {
        closeDelayTimerRef.current = setTimeout(activateClose, remaining)
      }
    } else {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
      setCloseReady(false)
      setShowClosedLoop(false)
    }
  }, [active, eyesClosed, showLoop])

  const handleEnterLoaded = React.useCallback(() => {
    if (enterStartedAtRef.current === null) {
      enterStartedAtRef.current = Date.now()
    }
    if (peekTimerRef.current) clearTimeout(peekTimerRef.current)
    peekTimerRef.current = setTimeout(() => {
      setShowLoop(true)
    }, ENTER_DURATION_MS)
  }, [])

  const handleCloseEnterLoaded = React.useCallback(() => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      setShowClosedLoop(true)
    }, CLOSE_ENTER_DURATION_MS)
  }, [])

  const isClosedActive = eyesClosed && closeReady && Boolean(closeEnterSrc || closeLoopSrc)
  const hasAnyAsset = Boolean(enterSrc || loopSrc || closeEnterSrc || closeLoopSrc)

  return (
    <AnimatePresence>
      {active && hasAnyAsset && (
        <motion.div
          aria-hidden="true"
          data-testid="peeking-girl-character"
          data-eyes-closed={isClosedActive ? 'true' : 'false'}
          initial={{ opacity: 0, x: '-72%' }}
          animate={{ opacity: 1, x: '-89.1%' }}
          exit={{ opacity: 0, x: '-72%' }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          className={`pointer-events-none select-none will-change-transform hidden sm:block absolute left-0 bottom-5 z-30 w-[156px] md:w-[178px] xl:w-[196px] aspect-[340/416] ${
            softWhiteBlend
              ? 'drop-shadow-[0_0_1px_rgba(255,255,255,0.92)] drop-shadow-[0_6px_12px_rgba(15,23,42,0.05)]'
              : 'drop-shadow-[0_12px_20px_rgba(15,23,42,0.14)]'
          } ${className}`}
        >
          {softWhiteBlend && (
            <div
              aria-hidden="true"
              data-testid="peeking-girl-white-blend"
              className="pointer-events-none absolute -inset-x-3 -inset-y-2 right-[10.9%] -z-10"
              style={{
                background:
                  'radial-gradient(ellipse 58% 56% at 60% 54%, rgba(255,255,255,0.94) 0%, rgba(255,255,255,0.72) 48%, rgba(255,255,255,0.28) 74%, rgba(255,255,255,0) 100%)',
              }}
            />
          )}
          <AnimatePresence mode="sync" initial={false}>
            {isClosedActive ? (
              <motion.div
                key="eyes-closed-layer"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0"
              >
                <WebpStageImage
                  keyPrefix="close"
                  enterSrc={closeEnterSrc}
                  loopSrc={closeLoopSrc}
                  showLoop={showClosedLoop}
                  onEnterLoad={handleCloseEnterLoaded}
                />
              </motion.div>
            ) : (
              <motion.div
                key="eyes-open-layer"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0"
              >
                <WebpStageImage
                  keyPrefix="peek"
                  enterSrc={enterSrc}
                  loopSrc={loopSrc}
                  showLoop={showLoop}
                  onEnterLoad={handleEnterLoaded}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
