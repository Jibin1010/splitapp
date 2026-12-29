'use client'

import * as React from 'react'
import {
  PeekingGirlCharacter,
  useAuthPasswordPeekActive,
  useWaOtpPeekActive,
} from '@/components/PhoneVerification/PeekingGirlCharacter'
import {
  WrongPasswordCharacter,
  useWrongPasswordErrorActive,
} from './WrongPasswordCharacter'
import {
  SuccessPasswordCharacter,
  useSuccessPasswordActive,
} from './SuccessPasswordCharacter'

export interface AuthCardRibbonState {
  expanded: boolean
  folding: boolean
}

type MotionSetter = (next: AuthCardRibbonState) => void

interface AuthCardRibbonContextValue {
  setRibbonState: MotionSetter
}

const AuthCardRibbonContext = React.createContext<AuthCardRibbonContextValue | null>(null)
const AuthPageMotionReadContext = React.createContext<AuthCardRibbonState | null>(null)
const AuthPageMotionWriteContext = React.createContext<MotionSetter | null>(null)

export function useAuthCardRibbon() {
  return React.useContext(AuthCardRibbonContext)
}

export function useAuthPageMotion() {
  return React.useContext(AuthPageMotionWriteContext)
}

export function AuthPageMotionProvider({ children }: { children: React.ReactNode }) {
  const [motionState, setMotionState] = React.useState<AuthCardRibbonState>({
    expanded: false,
    folding: false,
  })

  const updateMotionState = React.useCallback<MotionSetter>((next) => {
    setMotionState((prev) =>
      prev.expanded === next.expanded && prev.folding === next.folding ? prev : next
    )
  }, [])

  return (
    <AuthPageMotionWriteContext.Provider value={updateMotionState}>
      <AuthPageMotionReadContext.Provider value={motionState}>
        {children}
      </AuthPageMotionReadContext.Provider>
    </AuthPageMotionWriteContext.Provider>
  )
}

export function AuthHeroSpotlight({ children }: { children: React.ReactNode }) {
  const motionState = React.useContext(AuthPageMotionReadContext)
  const expanded = Boolean(motionState?.expanded)
  const folding = Boolean(!expanded && motionState?.folding)
  const heroMotionState = expanded ? 'unfolded' : folding ? 'folding' : 'normal'

  return (
    <div className="lg:col-span-5 lg:self-stretch">
      <div data-testid="hero-sticky-frame" className="lg:sticky lg:top-8 lg:pt-16">
        <div
          data-testid="hero-spotlight-content"
          data-hero-motion={heroMotionState}
          className={`space-y-6 transition-transform motion-reduce:transition-none ${
            expanded
              ? 'lg:translate-y-20 duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
              : 'translate-y-0 duration-[540ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
          }`}
        >
          {children}
        </div>
      </div>
    </div>
  )
}

interface AuthCardShellProps {
  wavePrefix: string
  header: React.ReactNode
  children: React.ReactNode
}

export function AuthCardShell({ wavePrefix, header, children }: AuthCardShellProps) {
  const uid = React.useId().replace(/:/g, '')
  const pageMotionState = React.useContext(AuthPageMotionReadContext)
  const pageMotionWrite = React.useContext(AuthPageMotionWriteContext)
  const [localRibbonState, setLocalRibbonState] = React.useState<AuthCardRibbonState>({
    expanded: false,
    folding: false,
  })

  const updateLocalState = React.useCallback<MotionSetter>((next) => {
    setLocalRibbonState((prev) =>
      prev.expanded === next.expanded && prev.folding === next.folding ? prev : next
    )
  }, [])

  const effectiveState = pageMotionState ?? localRibbonState
  const setEffectiveState = pageMotionWrite ?? updateLocalState
  const contextValue = React.useMemo(() => ({ setRibbonState: setEffectiveState }), [setEffectiveState])

  const ribbonVisible = effectiveState.expanded || effectiveState.folding
  const ribbonFolding = !effectiveState.expanded && effectiveState.folding
  const stateLabel = effectiveState.expanded ? 'unfolded' : ribbonFolding ? 'folding' : 'normal'
  const waOtpPeekActive = useWaOtpPeekActive()
  const passwordPeekActive = useAuthPasswordPeekActive()
  const wrongPasswordState = useWrongPasswordErrorActive()
  const successPasswordState = useSuccessPasswordActive()

  return (
    <AuthCardRibbonContext.Provider value={contextValue}>
      <div
        data-testid="auth-card-shell"
        data-ribbon-state={stateLabel}
        className="relative"
      >
        {!wrongPasswordState.active && !successPasswordState.active && (
          <PeekingGirlCharacter
            active={waOtpPeekActive || passwordPeekActive}
            softWhiteBlend
            className={ribbonVisible ? '!bottom-[88px]' : ''}
          />
        )}
        <WrongPasswordCharacter
          active={wrongPasswordState.active && !successPasswordState.active}
          triggerNonce={wrongPasswordState.nonce}
          softWhiteBlend
        />
        <SuccessPasswordCharacter
          active={successPasswordState.active}
          triggerNonce={successPasswordState.nonce}
          softWhiteBlend
        />
        <div
          className={
            ribbonVisible
              ? 'relative drop-shadow-[0_20px_38px_rgba(37,99,235,0.13)]'
              : 'relative'
          }
        >
        <div
          className={`relative z-20 bg-white p-6 sm:p-8 ${
            ribbonVisible
              ? 'rounded-t-3xl rounded-b-none border-t border-l border-r border-slate-200/75'
              : 'rounded-3xl border border-slate-200/75 shadow-[0_20px_50px_-12px_rgba(37,99,235,0.12)] backdrop-blur-xl'
          }`}
        >
          {/* Top-Right Decorative Sky Wave Wash (clipped inside card bounds) */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 overflow-hidden ${
              ribbonVisible ? 'rounded-t-3xl' : 'rounded-3xl'
            }`}
          >
            <svg
              viewBox="0 0 360 220"
              fill="none"
              className="absolute top-0 right-0 w-72 h-44 select-none opacity-85"
            >
              <defs>
                <linearGradient id={`${wavePrefix}CardWaveOuter`} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#EFF6FF" stopOpacity="0.4" />
                  <stop offset="100%" stopColor="#BFDBFE" stopOpacity="0.65" />
                </linearGradient>
                <linearGradient id={`${wavePrefix}CardWaveInner`} x1="15%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#DBEAFE" stopOpacity="0.3" />
                  <stop offset="100%" stopColor="#93C5FD" stopOpacity="0.52" />
                </linearGradient>
              </defs>
              <path
                d="M115 -10 C150 45, 225 45, 265 88 C302 128, 325 148, 365 148 L365 -10 Z"
                fill={`url(#${wavePrefix}CardWaveOuter)`}
              />
              <path
                d="M195 -10 C222 36, 275 42, 305 82 C328 112, 342 122, 365 124 L365 -10 Z"
                fill={`url(#${wavePrefix}CardWaveInner)`}
              />
            </svg>
          </div>

          <div className="relative z-10">
            {header}
            {children}
          </div>
        </div>

        {/* Folded Ribbon Bottom Tail & Blue Folded Corner Ears (visible only when Continue with Email unfolds) */}
        {ribbonVisible && (
          <div
            aria-hidden="true"
            data-testid="auth-card-ribbon"
            className={`relative z-10 -mt-[18px] sm:-mt-[22px] grid pointer-events-none select-none transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              ribbonFolding ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'
            }`}
          >
            <div className={ribbonFolding ? 'min-h-0 overflow-hidden' : 'min-h-0'}>
              <svg
                viewBox="0 0 460 88"
                preserveAspectRatio="none"
                fill="none"
                className="block w-full h-[68px] sm:h-[84px] overflow-visible"
              >
                <defs>
                  <linearGradient id={`ribbon-blue-left-${uid}`} x1="78%" y1="15%" x2="12%" y2="92%">
                    <stop offset="0%" stopColor="#0A36BD" />
                    <stop offset="42%" stopColor="#1D4ED8" />
                    <stop offset="100%" stopColor="#3B82F6" />
                  </linearGradient>
                  <linearGradient id={`ribbon-blue-right-${uid}`} x1="22%" y1="15%" x2="88%" y2="92%">
                    <stop offset="0%" stopColor="#0A36BD" />
                    <stop offset="42%" stopColor="#1D4ED8" />
                    <stop offset="100%" stopColor="#3B82F6" />
                  </linearGradient>
                  <filter id={`ribbon-ear-shadow-${uid}`} x="-35%" y="-30%" width="170%" height="185%">
                    <feDropShadow dx="0" dy="5" stdDeviation="4.5" floodColor="#2563EB" floodOpacity="0.28" />
                  </filter>
                  <filter id={`ribbon-crease-${uid}`} x="-20%" y="-20%" width="140%" height="160%">
                    <feDropShadow dx="0" dy="3" stdDeviation="2.5" floodColor="#1E3A8A" floodOpacity="0.09" />
                  </filter>
                </defs>

                {/* Back layer: Left & Right blue folded ribbon corner ears tucked behind the white V-tail */}
                <g
                  data-testid="auth-card-ribbon-ear-left"
                  filter={`url(#ribbon-ear-shadow-${uid})`}
                  className={ribbonFolding ? 'animate-ribbon-ear-left-fold' : 'animate-ribbon-ear-left'}
                >
                  <path
                    d="M 20 18 L 32 54 Q 35 61.5, 43 59.5 L 106 49.5 L 100 34 Z"
                    fill={`url(#ribbon-blue-left-${uid})`}
                  />
                </g>

                <g
                  data-testid="auth-card-ribbon-ear-right"
                  filter={`url(#ribbon-ear-shadow-${uid})`}
                  className={ribbonFolding ? 'animate-ribbon-ear-right-fold' : 'animate-ribbon-ear-right'}
                >
                  <path
                    d="M 440 18 L 428 54 Q 425 61.5, 417 59.5 L 354 49.5 L 360 34 Z"
                    fill={`url(#ribbon-blue-right-${uid})`}
                  />
                </g>

                {/* Front layer: White folded chevron banner point seamlessly continuing the card */}
                <g
                  data-testid="auth-card-ribbon-tail"
                  filter={`url(#ribbon-crease-${uid})`}
                  className={ribbonFolding ? 'animate-ribbon-chevron-fold' : 'animate-ribbon-chevron-unfold'}
                >
                  <path
                    d="M 0.5 -2 L 459.5 -2 L 459.5 6 C 459.5 18, 452 24, 438 27.5 L 250 77 Q 230 82.5, 210 77 L 22 27.5 C 8 24, 0.5 18, 0.5 6 Z"
                    fill="#FFFFFF"
                  />
                  <path
                    d="M 0.5 -2 L 0.5 6 C 0.5 18, 8 24, 22 27.5 L 210 77 Q 230 82.5, 250 77 L 438 27.5 C 452 24, 459.5 18, 459.5 6 L 459.5 -2"
                    fill="none"
                    stroke="rgba(226, 232, 240, 0.85)"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                    strokeLinecap="round"
                  />
                </g>
              </svg>
            </div>
          </div>
        )}
        </div>
      </div>
    </AuthCardRibbonContext.Provider>
  )
}
