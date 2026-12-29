'use client'

import * as React from 'react'

/**
 * Anchors an absolutely positioned element to the bottom of its offset parent,
 * while never letting it sink below the visible viewport.
 *
 * Auth cards routinely grow taller than a laptop screen. A mascot pinned to the
 * card's true bottom would therefore sit off-screen until the user scrolls all
 * the way down. This keeps the mascot peeking above the fold (at the viewport
 * bottom) and lets it settle onto the card bottom once that edge is visible.
 *
 * The computed offset is written to the `--sg-peek-top` custom property so the
 * element can opt in with `style={{ top: 'var(--sg-peek-top, 0px)' }}` without
 * causing a React render on every scroll frame.
 */
export function useViewportBottomAnchor(
  ref: React.RefObject<HTMLElement | null>,
  active: boolean,
  margin = 20
) {
  React.useLayoutEffect(() => {
    if (!active) return
    const element = ref.current
    const parent = element?.parentElement
    if (!element || !parent) return

    let frame = 0

    const apply = () => {
      frame = 0
      const parentRect = parent.getBoundingClientRect()
      const height = element.offsetHeight
      if (!height) return

      const naturalTop = parentRect.bottom - margin - height
      const viewportTop = window.innerHeight - margin - height
      const top = Math.max(
        parentRect.top + margin,
        Math.min(naturalTop, viewportTop)
      )
      element.style.setProperty('--sg-peek-top', `${Math.round(top - parentRect.top)}px`)
    }

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(apply)
    }

    apply()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    observer?.observe(parent)
    observer?.observe(element)

    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      observer?.disconnect()
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [ref, active, margin])
}
