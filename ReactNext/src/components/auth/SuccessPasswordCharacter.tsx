'use client'

import * as React from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { preloadWebpUrl } from '@/lib/animated-webp'
import { useViewportBottomAnchor } from '@/lib/use-viewport-bottom-anchor'
import { WebpStageImage } from '@/components/animations/WebpStageImage'

const SUCCESS_PASSWORD_EVENT = 'splitledger:auth-success-password'
const SUCCESS_ENTER_DURATION_MS = 6120 // 145 frames @ 1x 24fps (6248ms total ending with 200ms motionless rest hold [6048..6248ms])

const SUCCESS_ENTER_URL = '/animations/girl-success-enter.webp'
const SUCCESS_LOOP_URL = '/animations/girl-success-loop.webp'
const SUCCESS_POSTER_URL = '/animations/girl-success-poster.webp'

interface SuccessPasswordAssets {
  enterSrc: string | null
  loopSrc: string | null
  posterSrc: string | null
}

let successPasswordAssetsPromise: Promise<SuccessPasswordAssets> | null = null

function preloadSuccessPasswordAssets(): Promise<SuccessPasswordAssets> {
  if (typeof window === 'undefined') {
    return Promise.resolve({ enterSrc: null, loopSrc: null, posterSrc: null })
  }
  if (!successPasswordAssetsPromise) {
    successPasswordAssetsPromise = Promise.all([
      preloadWebpUrl(SUCCESS_ENTER_URL),
      preloadWebpUrl(SUCCESS_LOOP_URL),
      preloadWebpUrl(SUCCESS_POSTER_URL),
    ]).then(([enterSrc, loopSrc, posterSrc]) => ({ enterSrc, loopSrc, posterSrc }))
  }
  return successPasswordAssetsPromise
}

let latestSuccessPasswordActive = false

export function dispatchSuccessPassword(active: boolean, nonce?: number) {
  latestSuccessPasswordActive = active
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent(SUCCESS_PASSWORD_EVENT, { detail: { active, nonce } })
  )
}

export function useSuccessPasswordActive(): { active: boolean; nonce: number } {
  const [state, setState] = React.useState<{ active: boolean; nonce: number }>(() => ({
    active: latestSuccessPasswordActive,
    nonce: 0,
  }))

  React.useEffect(() => {
    setState((prev) =>
      prev.active === latestSuccessPasswordActive
        ? prev
        : { active: latestSuccessPasswordActive, nonce: prev.nonce + 1 }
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
    window.addEventListener(SUCCESS_PASSWORD_EVENT, onEvent)
    return () => {
      window.removeEventListener(SUCCESS_PASSWORD_EVENT, onEvent)
    }
  }, [])

  return state
}

interface SuccessPasswordCharacterProps {
  active: boolean
  triggerNonce?: number
  inline?: boolean
  softWhiteBlend?: boolean
  className?: string
}

/**
 * Animated full-body 3D girl celebrating a successful password / authentication
 * beside the card with a bright smile and thumbs-up gesture. Plays once cleanly
 * from thoughtful pose to joyful thumbs-up, then holds a smooth breathing loop.
 */
export function SuccessPasswordCharacter({
  active,
  triggerNonce = 0,
  inline = false,
  softWhiteBlend = false,
  className = '',
}: SuccessPasswordCharacterProps) {
  const [assets, setAssets] = React.useState<SuccessPasswordAssets | null>(null)
  const [showLoop, setShowLoop] = React.useState(false)
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const anchorRef = React.useRef<HTMLDivElement>(null)

  // First activation downloads, decodes and caches all three assets. Later
  // triggers reuse the cached object URLs, so a repeat success never touches
  // the network or replays the enter download.
  React.useEffect(() => {
    if (!active) return
    let cancelled = false
    preloadSuccessPasswordAssets().then((loaded) => {
      if (!cancelled) setAssets(loaded)
    })
    return () => {
      cancelled = true
    }
  }, [active])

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
    }, SUCCESS_ENTER_DURATION_MS)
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
        data-testid="success-password-character-inline"
        data-asset-state={hasAsset ? 'ready' : 'poster'}
        className={`pointer-events-none select-none relative w-[74px] aspect-[526/692] shrink-0 ${className}`}
      >
        <WebpStageImage
          keyPrefix={`sp-inline-${triggerNonce}`}
          enterSrc={enterSrc}
          loopSrc={loopSrc}
          posterSrc={posterSrc}
          showLoop={showLoop}
          onEnterLoad={handleEnterLoaded}
          width={526}
          height={692}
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
          data-testid="success-password-character"
          data-success-password="true"
          data-asset-state={hasAsset ? 'ready' : 'poster'}
          initial={{ opacity: 0, x: '-79.85%' }}
          animate={{ opacity: 1, x: '-79.85%' }}
          exit={{ opacity: 0, x: '-79.85%' }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          style={{ top: 'var(--sg-peek-top, 0px)' }}
          className={`pointer-events-none select-none will-change-transform hidden lg:block absolute left-0 z-30 w-[186px] md:w-[212px] xl:w-[234px] aspect-[526/692] ${className}`}
        >
          {softWhiteBlend && (
            <div
              aria-hidden="true"
              data-testid="success-password-white-blend"
              className="pointer-events-none absolute -inset-x-4 -inset-y-2 right-[20.15%] -z-10"
              style={{
                background: [
                  'radial-gradient(ellipse 48% 26% at 58% 89%, rgba(255,255,255,0.97) 0%, rgba(255,255,255,0.82) 52%, rgba(255,255,255,0) 94%)',
                  'radial-gradient(ellipse 32% 24% at 56% 72%, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0.68) 48%, rgba(255,255,255,0) 92%)',
                  'radial-gradient(ellipse 62% 64% at 58% 52%, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0.76) 46%, rgba(255,255,255,0.32) 74%, rgba(255,255,255,0) 100%)',
                ].join(', '),
              }}
            />
          )}
          <WebpStageImage
            keyPrefix={`sp-${triggerNonce}`}
            enterSrc={enterSrc}
            loopSrc={loopSrc}
            posterSrc={posterSrc}
            showLoop={showLoop}
            onEnterLoad={handleEnterLoaded}
            width={526}
            height={692}
          />
        </motion.div>
      )}
    </AnimatePresence>
  )
}
