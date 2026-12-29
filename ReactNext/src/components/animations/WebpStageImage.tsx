'use client'

import * as React from 'react'

interface WebpStageImageProps {
  enterSrc: string | null
  loopSrc: string | null
  posterSrc?: string | null
  showLoop: boolean
  onEnterLoad?: () => void
  keyPrefix: string
  width?: number
  height?: number
}

/**
 * Plays a one-shot enter animated WebP and crossfades into the idle loop.
 *
 * Both sources are preloaded and decoded before this component mounts, so the
 * swap never fetches or decodes on the error path. The loop starts mounted only
 * when `showLoop` flips; because its blob URL is already decoded its first frame
 * paints immediately while the enter image fades underneath. The enter image is
 * released once the crossfade completes so the decoded one-shot never stays in
 * memory during a long-running loop.
 *
 * When a stage mounts with `showLoop` already true (for example the peeking
 * character's eyes-open layer remounting after the user clears the OTP), the
 * enter image is skipped entirely: the loop is already decoded and replaying
 * the offscreen emerge would flash the wrong pose.
 */
export function WebpStageImage({
  enterSrc,
  loopSrc,
  posterSrc = null,
  showLoop,
  onEnterLoad,
  keyPrefix,
  width = 418,
  height = 510,
}: WebpStageImageProps) {
  const mountedInLoop = React.useRef(showLoop).current
  const [loopReady, setLoopReady] = React.useState(showLoop)
  const [enterReleased, setEnterReleased] = React.useState(false)

  React.useEffect(() => {
    if (!showLoop) {
      setLoopReady(false)
      setEnterReleased(false)
      return
    }
    const fallback = setTimeout(() => setLoopReady(true), 250)
    return () => clearTimeout(fallback)
  }, [showLoop, loopSrc])

  React.useEffect(() => {
    if (!showLoop || !loopReady) return
    const release = setTimeout(() => setEnterReleased(true), 200)
    return () => clearTimeout(release)
  }, [showLoop, loopReady])

  const showEnter =
    Boolean(enterSrc) && !enterReleased && !(mountedInLoop && showLoop)

  return (
    <>
      {!enterSrc && posterSrc && (
        <img
          key={`${keyPrefix}-poster-${posterSrc}`}
          src={posterSrc}
          width={width}
          height={height}
          decoding="async"
          data-stage="poster"
          data-visible="true"
          alt=""
          draggable={false}
          className="absolute inset-0 h-full w-full object-contain"
        />
      )}
      {showEnter && (
        <img
          key={`${keyPrefix}-enter-${enterSrc}`}
          src={enterSrc!}
          width={width}
          height={height}
          decoding="async"
          onLoad={onEnterLoad}
          onError={onEnterLoad}
          data-stage="enter"
          data-visible={showLoop && loopReady ? 'false' : 'true'}
          alt=""
          draggable={false}
          className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-150 ease-out ${
            showLoop && loopReady ? 'opacity-0' : 'opacity-100'
          }`}
        />
      )}
      {showLoop && loopSrc && (
        <img
          key={`${keyPrefix}-loop-${loopSrc}`}
          src={loopSrc}
          width={width}
          height={height}
          decoding="async"
          onLoad={() => setLoopReady(true)}
          onError={() => setLoopReady(true)}
          data-stage="loop"
          data-visible={loopReady ? 'true' : 'false'}
          alt=""
          draggable={false}
          className={`absolute inset-0 z-10 h-full w-full object-contain transition-opacity duration-150 ease-out ${
            loopReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </>
  )
}
