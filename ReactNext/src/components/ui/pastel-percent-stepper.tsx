'use client'

import * as React from 'react'
import { ChevronUp, ChevronDown, Percent } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface PastelPercentStepperProps {
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  variant?: 'dark-emerald' | 'pastel-violet'
  className?: string
  disabled?: boolean
  id?: string
  'aria-label'?: string
}

export const PastelPercentStepper = React.forwardRef<HTMLInputElement, PastelPercentStepperProps>(
  (
    {
      value,
      onChange,
      min = 0,
      max = 100,
      step = 1,
      variant = 'pastel-violet',
      className,
      disabled = false,
      id,
      'aria-label': ariaLabel = 'Percentage share',
    },
    ref
  ) => {
    // Keep local string state during typing so decimals and editing are natural
    const [isFocused, setIsFocused] = React.useState(false)
    const [localStr, setLocalStr] = React.useState<string>(() =>
      Number.isFinite(value) ? value.toFixed(1) : '0.0'
    )

    // Sync external value when not focused
    React.useEffect(() => {
      if (!isFocused) {
        setLocalStr(Number.isFinite(value) ? value.toFixed(1) : '0.0')
      }
    }, [value, isFocused])

    const commitValue = React.useCallback(
      (newVal: number) => {
        const clamped = Math.max(min, Math.min(max, Math.round(newVal * 10) / 10))
        onChange(clamped)
        setLocalStr(clamped.toFixed(1))
      },
      [min, max, onChange]
    )

    const handleIncrement = (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (disabled) return
      const current = parseFloat(localStr) || 0
      const incrementStep = e.shiftKey ? 0.1 : step
      commitValue(current + incrementStep)
    }

    const handleDecrement = (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (disabled) return
      const current = parseFloat(localStr) || 0
      const decrementStep = e.shiftKey ? 0.1 : step
      commitValue(current - decrementStep)
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (disabled) return
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        const current = parseFloat(localStr) || 0
        const incrementStep = e.shiftKey ? 0.1 : step
        commitValue(current + incrementStep)
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        const current = parseFloat(localStr) || 0
        const decrementStep = e.shiftKey ? 0.1 : step
        commitValue(current - decrementStep)
      } else if (e.key === 'Enter') {
        e.currentTarget.blur()
      }
    }

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const text = e.target.value
      setLocalStr(text)
      const parsed = parseFloat(text)
      if (!isNaN(parsed)) {
        const clamped = Math.max(min, Math.min(max, parsed))
        onChange(clamped)
      }
    }

    const handleBlur = () => {
      setIsFocused(false)
      const parsed = parseFloat(localStr)
      if (isNaN(parsed)) {
        commitValue(value || 0)
      } else {
        commitValue(parsed)
      }
    }

    const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
      setIsFocused(true)
      e.target.select()
    }

    const isDark = variant === 'dark-emerald'

    return (
      <div
        className={cn(
          // Outer pill capsule
          'relative inline-flex items-center gap-1 rounded-2xl p-1 transition-all duration-200 select-none',
          isDark
            ? // Dark Obsidian & Neon Emerald Glow (Exact Edit-dark.jpg)
              [
                'bg-[#0C1515] border-[1.5px] border-[#00E599] ring-1 ring-[#00E599]/40',
                'shadow-[0_0_12px_rgba(0,229,153,0.35),inset_0_0_8px_rgba(0,229,153,0.12)]',
                'hover:shadow-[0_0_16px_rgba(0,229,153,0.5),inset_0_0_10px_rgba(0,229,153,0.18)]',
                'focus-within:border-[#00E599] focus-within:ring-2 focus-within:ring-[#00E599]/80 focus-within:shadow-[0_0_20px_rgba(0,229,153,0.65)]',
              ]
            : // Pastel Violet Glow (Light Mode)
              [
                'bg-white border-[1.5px] border-[#C7D2FE]/90 ring-2 ring-[#8B5CF6]/20',
                'shadow-[0_2px_10px_-2px_rgba(139,92,246,0.18)]',
                'hover:border-[#A5B4FC] hover:ring-[#8B5CF6]/30',
                'focus-within:border-[#6366F1] focus-within:ring-3 focus-within:ring-[#6366F1]/25',
              ],
          disabled && 'opacity-40 pointer-events-none',
          className
        )}
      >
        {/* 1. Left Squircle Badge with % glyph */}
        <div
          className={cn(
            'flex size-6.5 sm:size-7 items-center justify-center rounded-xl shrink-0 transition-colors',
            isDark
              ? 'bg-[#07261C] border border-[#00E599]/30 shadow-[inset_0_1px_1px_rgba(0,229,153,0.15)]'
              : 'bg-gradient-to-b from-[#F6F4FE] to-[#ECE7FE] border border-white/80 shadow-[0_2px_6px_rgba(139,92,246,0.12)]'
          )}
          aria-hidden="true"
        >
          <Percent
            className={cn('size-3.5', isDark ? 'text-[#00E599]' : 'text-[#5C3DF5]')}
            strokeWidth={3}
          />
        </div>

        {/* 2. Center Inset Input Box with Value + Neon Caret + % */}
        <div
          className={cn(
            'flex items-center justify-center rounded-lg px-1 py-0.5 min-w-[50px] sm:min-w-[56px] transition-colors',
            isDark
              ? 'bg-[#151E20] border border-white/5 shadow-[inset_0_1px_2px_rgba(0,0,0,0.5)]'
              : 'bg-white border border-slate-100/60 shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)]'
          )}
        >
          <input
            ref={ref}
            id={id}
            type="text"
            inputMode="decimal"
            aria-label={ariaLabel}
            value={localStr}
            onChange={handleChange}
            onFocus={handleFocus}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            className={cn(
              'w-9 sm:w-10 bg-transparent text-right font-black text-xs sm:text-sm tracking-tight outline-none',
              'tabular-nums p-0 m-0',
              isDark
                ? 'text-white caret-[#00E599]'
                : 'text-slate-900 caret-[#5C3DF5]',
              '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none'
            )}
          />
          {/* Subtle separator bar when focused or muted % indicator */}
          <span
            className={cn(
              'font-bold text-[11px] sm:text-xs ml-0.5 select-none pointer-events-none',
              isDark ? 'text-[#6D9183]' : 'text-[#8E9AA8]'
            )}
          >
            %
          </span>
        </div>

        {/* 3. Right Stacked Stepper Buttons */}
        <div className="flex flex-col gap-0.5 shrink-0">
          <button
            type="button"
            tabIndex={-1}
            onClick={handleIncrement}
            disabled={disabled || value >= max}
            aria-label="Increase percentage"
            className={cn(
              'flex h-3 sm:h-3.5 w-4.5 sm:w-5 items-center justify-center rounded-[5px] transition-all duration-150',
              'active:scale-90 shadow-2xs disabled:opacity-25 disabled:cursor-not-allowed',
              isDark
                ? 'bg-[#07261C] hover:bg-[#0E3D2E] border border-[#00E599]/30 text-[#00E599]'
                : 'bg-[#F0EDFD] hover:bg-[#E5E0FD] border border-indigo-100/60 text-[#3E279A]'
            )}
          >
            <ChevronUp className="size-2.5 sm:size-3" strokeWidth={3.2} />
          </button>
          <button
            type="button"
            tabIndex={-1}
            onClick={handleDecrement}
            disabled={disabled || value <= min}
            aria-label="Decrease percentage"
            className={cn(
              'flex h-3 sm:h-3.5 w-4.5 sm:w-5 items-center justify-center rounded-[5px] transition-all duration-150',
              'active:scale-90 shadow-2xs disabled:opacity-25 disabled:cursor-not-allowed',
              isDark
                ? 'bg-[#07261C] hover:bg-[#0E3D2E] border border-[#00E599]/30 text-[#00E599]'
                : 'bg-[#F0EDFD] hover:bg-[#E5E0FD] border border-indigo-100/60 text-[#3E279A]'
            )}
          >
            <ChevronDown className="size-2.5 sm:size-3" strokeWidth={3.2} />
          </button>
        </div>
      </div>
    )
  }
)

PastelPercentStepper.displayName = 'PastelPercentStepper'
