'use client'

import * as React from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { preloadWebpUrl } from '@/lib/animated-webp'
import { useViewportBottomAnchor } from '@/lib/use-viewport-bottom-anchor'
import { WebpStageImage } from '@/components/animations/WebpStageImage'

const WRONG_PASSWORD_EVENT = 'splitledger:auth-wrong-password'
// 104 transitions at 42ms; the final 200ms hold is replaced by the loop whose
// first frame is byte-identical to the enter's last frame.
const WRONG_PASSWORD_ENTER_DURATION_MS = 4368

const WRONG_PASSWORD_ENTER_URL = '/animations/girl-wrong-password-enter.webp?v=d2c6a56a'
const WRONG_PASSWORD_LOOP_URL = '/animations/girl-wrong-password-loop.webp?v=d2c6a56a'
const WRONG_PASSWORD_POSTER_URL = '/animations/girl-wrong-password-poster.webp?v=d2c6a56a'

interface WrongPasswordAssets {
  enterSrc: string | null
  loopSrc: string | null
  posterSrc: string | null
}

let wrongPasswordAssetsPromise: Promise<WrongPasswordAssets> | null = null

function preloadWrongPasswordAssets(): Promise<WrongPasswordAssets> {
  if (typeof window === 'undefined') {
    return Promise.resolve({ enterSrc: null, loopSrc: null, posterSrc: null })
  }
  if (!wrongPasswordAssetsPromise) {
    wrongPasswordAssetsPromise = Promise.all([
      preloadWebpUrl(WRONG_PASSWORD_ENTER_URL),
      preloadWebpUrl(WRONG_PASSWORD_LOOP_URL),
      preloadWebpUrl(WRONG_PASSWORD_POSTER_URL),
    ]).then(([enterSrc, loopSrc, posterSrc]) => ({ enterSrc, loopSrc, posterSrc }))
  }
  return wrongPasswordAssetsPromise
}

let latestWrongPasswordActive = false

export function dispatchWrongPasswordError(active: boolean, nonce?: number) {
  latestWrongPasswordActive = active
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent(WRONG_PASSWORD_EVENT, { detail: { active, nonce } })
  )
}

export function useWrongPasswordErrorActive(): { active: boolean; nonce: number } {
  const [state, setState] = React.useState<{ active: boolean; nonce: number }>(() => ({
    active: latestWrongPasswordActive,
    nonce: 0,
  }))

  React.useEffect(() => {
    setState((prev) =>
      prev.active === latestWrongPasswordActive
        ? prev
        : { active: latestWrongPasswordActive, nonce: prev.nonce + 1 }
    )
    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail as Record<string, unknown> | undefined
      const val = detail?.active
      const incomingNonce = typeof detail?.nonce === 'number' ? detail.nonce : undefined
      if (typeof val === 'boolean') {
        setState((prev) => ({
          active: val,
          nonce: incomingNonce ?? (val ? prev.nonce + 1 : prev.nonce),
        }))
      }
    }
    window.addEventListener(WRONG_PASSWORD_EVENT, onEvent)
    return () => {
      window.removeEventListener(WRONG_PASSWORD_EVENT, onEvent)
    }
  }, [])

  return state
}

interface WrongPasswordCharacterProps {
  active: boolean
  triggerNonce?: number
  inline?: boolean
  softWhiteBlend?: boolean
  className?: string
}

/**
 * Animated full-body 3D girl stepping out beside the card holding the red padlock
 * wrong-password / wrong-code error placard when authentication fails due to an invalid
 * password or WhatsApp OTP code. Plays once from Frame 0 (#114), then swaps cleanly
 * at rest frame #150 to a seamless 24fps zero-smile idle ping-pong loop.
 */
export function WrongPasswordCharacter({
  active,
  triggerNonce = 0,
  inline = false,
  softWhiteBlend = false,
  className = '',
}: WrongPasswordCharacterProps) {
  const [assets, setAssets] = React.useState<WrongPasswordAssets | null>(null)
  const [showLoop, setShowLoop] = React.useState(false)
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const anchorRef = React.useRef<HTMLDivElement>(null)

  // Decode both animations and the poster while the auth page is idle. The
  // error path only flips React state; it never waits on the network.
  React.useEffect(() => {
    let cancelled = false
    preloadWrongPasswordAssets().then((loaded) => {
      if (!cancelled) setAssets(loaded)
    })
    return () => {
      cancelled = true
    }
  }, [])

  React.useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    setShowLoop(false)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [active, triggerNonce])

  const handleEnterLoaded = React.useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setShowLoop(true)
    }, WRONG_PASSWORD_ENTER_DURATION_MS)
  }, [])

  const enterSrc = assets?.enterSrc ?? null
  const loopSrc = assets?.loopSrc ?? null
  const posterSrc = assets?.posterSrc ?? null
  const hasAsset = Boolean(enterSrc || loopSrc)
  const hasVisual = hasAsset || Boolean(posterSrc)
  useViewportBottomAnchor(anchorRef, active && !inline && hasVisual)

  if (inline) {
    if (!active || !hasVisual) return null
    return (
      <div
        aria-hidden="true"
        data-testid="wrong-password-character-inline"
        data-asset-state={hasAsset ? 'ready' : 'poster'}
        className={`pointer-events-none select-none relative w-[108px] aspect-[524/510] shrink-0 ${className}`}
      >
        <WebpStageImage
          keyPrefix={`wp-inline-${triggerNonce}`}
          enterSrc={enterSrc}
          loopSrc={loopSrc}
          posterSrc={posterSrc}
          showLoop={showLoop}
          onEnterLoad={handleEnterLoaded}
        />
      </div>
    )
  }

  return (
    <AnimatePresence>
      {active && hasVisual && (
        <motion.div
          ref={anchorRef}
          aria-hidden="true"
          data-testid="wrong-password-character"
          data-wrong-password="true"
          data-asset-state={hasAsset ? 'ready' : 'poster'}
          initial={{ opacity: 0, x: '-92%' }}
          animate={{ opacity: 1, x: '-92%' }}
          exit={{ opacity: 0, x: '-92%' }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          style={{ top: 'var(--sg-peek-top, 0px)' }}
          className={`pointer-events-none select-none will-change-transform hidden lg:block absolute left-0 z-30 w-[232px] md:w-[264px] xl:w-[298px] aspect-[524/510] ${className}`}
        >
          {softWhiteBlend && (
            <div
              aria-hidden="true"
              data-testid="wrong-password-white-blend"
              className="pointer-events-none absolute -inset-x-4 -inset-y-2 right-[8%] -z-10"
              style={{
                background: [
                  'radial-gradient(ellipse 48% 26% at 58% 89%, rgba(255,255,255,0.97) 0%, rgba(255,255,255,0.82) 52%, rgba(255,255,255,0) 94%)',
                  'radial-gradient(ellipse 32% 24% at 56% 72%, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0.68) 48%, rgba(255,255,255,0) 92%)',
                  'radial-gradient(ellipse 36% 28% at 94% 58%, rgba(255,255,255,0.96) 0%, rgba(255,255,255,0.72) 52%, rgba(255,255,255,0) 96%)',
                  'radial-gradient(ellipse 62% 64% at 58% 52%, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0.76) 46%, rgba(255,255,255,0.32) 74%, rgba(255,255,255,0) 100%)',
                ].join(', '),
              }}
            />
          )}
          <WebpStageImage
            keyPrefix={`wp-${triggerNonce}`}
            enterSrc={enterSrc}
            loopSrc={loopSrc}
            posterSrc={posterSrc}
            showLoop={showLoop}
            onEnterLoad={handleEnterLoaded}
          />
        </motion.div>
      )}
    </AnimatePresence>
  )
}
