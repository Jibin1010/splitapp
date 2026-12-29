import * as React from 'react'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { PeekingGirlCharacter } from '@/components/PhoneVerification/PeekingGirlCharacter'
import { VerificationStatus } from '@/components/PhoneVerification/VerificationStatus'

describe('PeekingGirlCharacter eye-closing on OTP typing', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe() { }
        unobserve() { }
        disconnect() { }
      } as unknown as typeof ResizeObserver
    }
    if (typeof document.elementFromPoint !== 'function') {
      document.elementFromPoint = vi.fn(() => null)
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        const blob = new Blob([url], { type: 'image/webp' })
        Object.assign(blob, { __url: url })
        return { blob: async () => blob } as unknown as Response
      })
    )

    URL.createObjectURL = vi.fn((obj: Blob | MediaSource) => {
      const tagged = (obj as unknown as { __url?: string }).__url || 'unknown'
      return `blob:${tagged}`
    })
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('starts peeking with open eyes, closes eyes when typing OTP digits, transitions to closed loop, and reopens on clear', async () => {
    render(
      <div>
        <PeekingGirlCharacter active />
        <VerificationStatus
          challengeId="challenge-test-1"
          channel="whatsapp"
          phoneNumber="+919207293021"
          onCancel={() => { }}
        />
      </div>
    )

    // Wait for preloaded WebP promises to flush
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const character = screen.getByTestId('peeking-girl-character')
    expect(character).toHaveAttribute('data-eyes-closed', 'false')
    expect(character.querySelector('img')).toHaveAttribute(
      'src',
      'blob:/animations/girl-peek-enter.webp'
    )

    // First digit leaves eyes open initially; typing the 2nd digit closes her eyes immediately
    const otpInput = document.querySelector('input[data-input-otp="true"]') as HTMLInputElement
    expect(otpInput).toBeTruthy()
    fireEvent.change(otpInput, { target: { value: '4' } })
    expect(character).toHaveAttribute('data-eyes-closed', 'false')

    fireEvent.change(otpInput, { target: { value: '48' } })
    expect(character).toHaveAttribute('data-eyes-closed', 'true')
    const closeEnterImg = character.querySelector(
      'img[src="blob:/animations/girl-eyes-closed-enter.webp"]'
    ) as HTMLImageElement
    expect(closeEnterImg).toBeTruthy()

    // After 2x slowed close-enter (2762ms) triggers loop mount + overlap settles, enter unmounts with zero flash
    fireEvent.load(closeEnterImg)
    act(() => {
      vi.advanceTimersByTime(2730)
    })
    const closeLoopImg = character.querySelector(
      'img[src="blob:/animations/girl-eyes-closed-loop.webp"]'
    ) as HTMLImageElement
    expect(closeLoopImg).toBeTruthy()
    fireEvent.load(closeLoopImg)
    expect(closeLoopImg).toHaveAttribute('data-visible', 'true')
    expect(closeEnterImg).toHaveAttribute('data-visible', 'false')
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(
      character.querySelector('img[src="blob:/animations/girl-eyes-closed-enter.webp"]')
    ).toBeNull()

    // Typing additional digits keeps her eyes closed
    fireEvent.change(otpInput, { target: { value: '482910' } })
    expect(character).toHaveAttribute('data-eyes-closed', 'true')

    // Clearing all digits returns directly to open-eye blink loop (never offscreen enter again)
    fireEvent.change(otpInput, { target: { value: '' } })
    expect(character).toHaveAttribute('data-eyes-closed', 'false')
    act(() => {
      vi.advanceTimersByTime(400)
    })
    const visibleImgsAfterClear = Array.from(character.querySelectorAll('img'))
      .filter((el) => el.getAttribute('data-visible') !== 'false')
      .map((el) => el.getAttribute('src'))
    expect(visibleImgsAfterClear).toContain('blob:/animations/girl-peek-loop.webp')
    expect(visibleImgsAfterClear).not.toContain('blob:/animations/girl-peek-enter.webp')
  })

  it('waits smoothly for initial peek emergence when user starts immediate typing right after mount', async () => {
    render(
      <div>
        <PeekingGirlCharacter active />
        <VerificationStatus
          challengeId="challenge-test-2"
          channel="whatsapp"
          phoneNumber="+919207293021"
          onCancel={() => { }}
        />
      </div>
    )

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const character = screen.getByTestId('peeking-girl-character')
    const enterImg = character.querySelector(
      'img[src="blob:/animations/girl-peek-enter.webp"]'
    ) as HTMLImageElement
    expect(enterImg).toBeTruthy()
    fireEvent.load(enterImg)

    // User immediately types 2 digits at t=200ms while character is still sliding out
    act(() => {
      vi.advanceTimersByTime(200)
    })
    const otpInput = document.querySelector('input[data-input-otp="true"]') as HTMLInputElement
    fireEvent.change(otpInput, { target: { value: '73' } })

    // Does NOT snap abruptly mid-slide at t=200ms
    expect(character).toHaveAttribute('data-eyes-closed', 'false')

    // Once initial emergence (~1200ms) completes (+1000ms remaining), transitions smoothly to close-enter
    act(() => {
      vi.advanceTimersByTime(1050)
    })
    expect(character).toHaveAttribute('data-eyes-closed', 'true')
    expect(
      character.querySelector('img[src="blob:/animations/girl-eyes-closed-enter.webp"]')
    ).toBeTruthy()
  })

  it('closes eyes automatically 1 second after typing a single OTP character', async () => {
    render(
      <div>
        <PeekingGirlCharacter active />
        <VerificationStatus
          challengeId="challenge-test-timeout-1"
          channel="whatsapp"
          phoneNumber="+919207293021"
          onCancel={() => {}}
        />
      </div>
    )

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const character = screen.getByTestId('peeking-girl-character')
    const otpInput = document.querySelector('input[data-input-otp="true"]') as HTMLInputElement
    expect(otpInput).toBeTruthy()

    // Single character typed: stays open at 900ms, then closes cleanly at 1000ms
    fireEvent.change(otpInput, { target: { value: '4' } })
    expect(character).toHaveAttribute('data-eyes-closed', 'false')

    act(() => {
      vi.advanceTimersByTime(900)
    })
    expect(character).toHaveAttribute('data-eyes-closed', 'false')

    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(character).toHaveAttribute('data-eyes-closed', 'true')

    // Clearing input reopens eyes cleanly
    fireEvent.change(otpInput, { target: { value: '' } })
    expect(character).toHaveAttribute('data-eyes-closed', 'false')
  })
})
