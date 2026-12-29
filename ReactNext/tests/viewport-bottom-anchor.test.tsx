import * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { useViewportBottomAnchor } from '@/lib/use-viewport-bottom-anchor'

function Probe() {
  const ref = React.useRef<HTMLDivElement>(null)
  useViewportBottomAnchor(ref, true)
  return (
    <div
      ref={ref}
      data-testid="peek-anchor"
      style={{ top: 'var(--sg-peek-top, 0px)' }}
    >
      <div style={{ height: 300 }} />
    </div>
  )
}

function rect(top: number, bottom: number): DOMRect {
  return {
    top,
    bottom,
    left: 0,
    right: 100,
    width: 100,
    height: bottom - top,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

describe('useViewportBottomAnchor', () => {
  let rectSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300)
    rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute('data-testid') === 'anchor-shell') return rect(-200, 1200)
        return rect(0, 0)
      })
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver
    }
  })

  afterEach(() => {
    cleanup()
    rectSpy.mockRestore()
    vi.restoreAllMocks()
  })

  it('clamps a bottom-anchored mascot above the viewport fold on a tall card', () => {
    const { getByTestId } = render(
      <div data-testid="anchor-shell">
        <Probe />
      </div>
    )
    const anchor = getByTestId('peek-anchor')
    // Viewport top limit: 900 - 20 margin - 300 height = 580.
    // Stored relative to the card top (-200): 580 + 200 = 780.
    expect(anchor.style.getPropertyValue('--sg-peek-top')).toBe('780px')
  })

  it('settles on the card bottom once that edge is inside the viewport', () => {
    rectSpy.mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('data-testid') === 'anchor-shell') return rect(100, 800)
      return rect(0, 0)
    })
    const { getByTestId } = render(
      <div data-testid="anchor-shell">
        <Probe />
      </div>
    )
    const anchor = getByTestId('peek-anchor')
    // natural top 800 - 20 - 300 = 480; stored relative to card top 100 = 380.
    expect(anchor.style.getPropertyValue('--sg-peek-top')).toBe('380px')
  })
})
