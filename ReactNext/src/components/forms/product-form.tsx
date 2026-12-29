'use client'

import * as React from 'react'
import { Plus } from 'lucide-react'
import type { ProductItem } from '@/types/split'
import { newId } from '@/lib/id'
import { useBillStore } from '@/lib/store'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { IntInput, MoneyInput } from '@/components/ui/smart-input'
import { cn } from '@/lib/utils'

function measureElementTextWidth(el: HTMLElement, text: string): number {
  if (!text) return 0
  if (typeof document !== 'undefined' && typeof navigator !== 'undefined' && !navigator.userAgent.includes('jsdom')) {
    try {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      if (ctx) {
        const style = window.getComputedStyle(el)
        ctx.font = `${style.fontWeight || '700'} ${style.fontSize || '14px'} ${style.fontFamily || 'sans-serif'}`
        const measured = ctx.measureText(text).width
        if (measured > 0) {
          const padLeft = parseFloat(style.paddingLeft) || 0
          const padRight = parseFloat(style.paddingRight) || 0
          return Math.ceil(measured + padLeft + padRight)
        }
      }
    } catch {
      // Fall back to DOM scrollWidth (e.g. JSDOM tests)
    }
  }
  return Math.ceil(el.scrollWidth)
}

/**
 * Measures horizontal text overflow for a product name so we can:
 * 1. Animate it smoothly back-and-forth when it doesn't fit.
 * 2. Pause and reveal the entire name in one piece on hover or cursor focus.
 */
function useTextOverflow(text: string) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const measureTargetRef = React.useRef<HTMLElement | null>(null)
  const [metrics, setMetrics] = React.useState({ overflowPx: 0, textWidth: 0 })

  const recalc = React.useCallback(() => {
    const container = containerRef.current
    const target = measureTargetRef.current || container
    if (!container || !target || !text) {
      setMetrics({ overflowPx: 0, textWidth: 0 })
      return
    }
    const textWidth = measureElementTextWidth(target, text)
    const containerWidth = container.clientWidth
    const delta = textWidth - containerWidth
    setMetrics({
      overflowPx: delta > 2 ? delta + 8 : 0,
      textWidth,
    })
  }, [text])

  React.useLayoutEffect(() => {
    recalc()
  }, [recalc])

  React.useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => recalc())
    ro.observe(container)
    return () => ro.disconnect()
  }, [recalc])

  return {
    containerRef,
    measureTargetRef,
    overflowPx: metrics.overflowPx,
    textWidth: metrics.textWidth,
    isOverflowing: metrics.overflowPx > 0,
  }
}

function OverflowFullNamePill({ text }: { text: string }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 z-30 w-max max-w-[min(75vw,440px)] rounded-lg border border-indigo-200/90 bg-white px-2 py-1 font-bold text-sm text-slate-900 shadow-lg ring-2 ring-indigo-500/15 whitespace-nowrap"
    >
      {text}
    </div>
  )
}

/**
 * Inline-editable inputs for one product row. Each edit commits straight to
 * the store, so every dependent figure (line total, bill total, allocations,
 * summary cards) updates immediately.
 */
export function ProductNameInput({ item, className }: { item: ProductItem; className?: string }) {
  const { dispatch } = useBillStore()
  const [isHovered, setIsHovered] = React.useState(false)
  const [isFocused, setIsFocused] = React.useState(false)
  const displayText = item.name || ''
  const { containerRef, measureTargetRef, textWidth, isOverflowing } = useTextOverflow(displayText)

  const showFullExpanded = isOverflowing && isHovered && !isFocused && displayText.length > 0

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className="relative min-w-0 w-full"
    >
      <Input
        ref={(node) => {
          measureTargetRef.current = node
        }}
        value={item.name}
        onChange={(event) => dispatch({ type: 'UPDATE_ITEM', itemId: item.id, patch: { name: event.target.value.slice(0, 300) } })}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        placeholder="Product name"
        aria-label="Product name"
        title={isOverflowing ? displayText : undefined}
        style={
          isFocused && isOverflowing
            ? { width: `min(max(100%, ${textWidth + 20}px), 440px)` }
            : undefined
        }
        className={cn(
          'h-8 border-transparent bg-transparent hover:border-slate-200 focus-visible:bg-white focus-visible:border-indigo-400 font-semibold text-sm transition-all',
          className,
          isFocused && isOverflowing && 'relative z-30 bg-white shadow-lg border-indigo-400 rounded-lg px-2',
        )}
      />

      {showFullExpanded && <OverflowFullNamePill text={displayText} />}
    </div>
  )
}

/** Read-only product name with static truncation and full-name overlay on hover. */
export function ProductNameDisplay({
  name,
  className,
}: {
  name: string
  className?: string
}) {
  const [isHovered, setIsHovered] = React.useState(false)
  const displayText = name || 'Untitled item'
  const { containerRef, measureTargetRef, isOverflowing } = useTextOverflow(displayText)

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      title={isOverflowing ? displayText : undefined}
      className={cn('relative min-w-0 w-full cursor-default', className)}
    >
      <span
        ref={(node) => {
          measureTargetRef.current = node
        }}
        className={cn('block truncate', isOverflowing && isHovered && 'opacity-0')}
      >
        {displayText}
      </span>

      {isOverflowing && isHovered && <OverflowFullNamePill text={displayText} />}
    </div>
  )
}

export function ProductQuantityInput({ item, className }: { item: ProductItem; className?: string }) {
  const { dispatch } = useBillStore()
  return (
    <IntInput
      value={item.quantity}
      onCommit={(quantity) => dispatch({ type: 'UPDATE_ITEM', itemId: item.id, patch: { quantity } })}
      min={1}
      max={1_000_000}
      aria-label={`Quantity for ${item.name || 'product'}`}
      className={cn('h-8 border-transparent bg-transparent text-right tabular-nums hover:border-slate-200 focus:bg-white focus:border-indigo-400 text-xs sm:w-16 rounded-md transition-all', className)}
    />
  )
}

export function ProductUnitPriceInput({ item, className }: { item: ProductItem; className?: string }) {
  const { dispatch } = useBillStore()
  return (
    <MoneyInput
      value={item.unitPrice}
      onCommit={(unitPrice) => dispatch({ type: 'UPDATE_ITEM', itemId: item.id, patch: { unitPrice } })}
      aria-label={`Unit price for ${item.name || 'product'}`}
      className={cn('h-8 border-transparent bg-transparent text-right tabular-nums hover:border-slate-200 focus:bg-white focus:border-indigo-400 text-xs sm:w-24 rounded-md transition-all', className)}
    />
  )
}

/** Appends a new empty product row — never navigates away from the dashboard. */
export function AddProductButton({ className }: { className?: string }) {
  const { dispatch } = useBillStore()

  const handleAdd = () => {
    dispatch({
      type: 'ADD_ITEM',
      item: {
        id: newId('item'),
        name: '',
        quantity: 1,
        unitPrice: 0,
        allocation: { mode: 'equal', participantIds: [] },
      },
    })
  }

  return (
    <Button variant="outline" onClick={handleAdd} className={className}>
      <Plus aria-hidden />
      Add Product
    </Button>
  )
}
