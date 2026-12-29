import * as React from 'react'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { AuthCardShell } from '@/components/auth/auth-card-shell'
import { AuthForm } from '@/components/auth/auth-form'
import { VerificationStatus } from '@/components/PhoneVerification/VerificationStatus'

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}))

describe('WrongPasswordCharacter on AuthCardShell & AuthForm', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    window.localStorage.clear()
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver
    }
    if (typeof document.elementFromPoint !== 'function') {
      document.elementFromPoint = vi.fn(() => null)
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/cloud-auth/login')) {
          return new Response(
            JSON.stringify({
              success: false,
              code: 'INVALID_CREDENTIALS',
              error: 'Incorrect password',
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url.includes('/api/wa/otp/verify')) {
          return new Response(
            JSON.stringify({
              success: false,
              error: 'Invalid verification code',
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          )
        }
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

  it('shows the animated wrong-password character on invalid password, loops smoothly, and clears when retyping or clicking Forgot password', async () => {
    render(
      <AuthCardShell wavePrefix="login-test" header={<h2>Access Account</h2>}>
        <AuthForm initialMode="login" />
      </AuthCardShell>
    )

    // Unfold Email & Strong Password form
    fireEvent.click(screen.getByRole('button', { name: /continue with email/i }))

    // Initially no wrong-password character
    expect(screen.queryByTestId('wrong-password-character')).toBeNull()

    // Clicking Forgot password should stay a normal hint (not wrong-password character)
    fireEvent.click(screen.getByRole('button', { name: /forgot password\?/i }))
    expect(screen.getByRole('alert')).not.toHaveAttribute('data-wrong-password-alert')
    expect(screen.queryByTestId('wrong-password-character')).toBeNull()

    // Enter valid Gmail + wrong strong password and submit
    fireEvent.change(screen.getByLabelText(/gmail address/i), {
      target: { value: 'alex@gmail.com' },
    })
    const pwdInput = screen.getByLabelText(/^password$/i)
    fireEvent.change(pwdInput, {
      target: { value: 'WrongPass@2026!' },
    })
    await act(async () => {
      fireEvent.submit(pwdInput.closest('form')!)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    // Wrong password alert & floating character appear cleanly
    expect(screen.getByRole('alert')).toHaveAttribute('data-wrong-password-alert', 'true')
    const wpChar = screen.getByTestId('wrong-password-character')
    expect(wpChar).toHaveAttribute('data-wrong-password', 'true')
    expect(screen.getByTestId('wrong-password-white-blend')).toBeTruthy()

    const enterImg = wpChar.querySelector('img[data-stage="enter"]') as HTMLImageElement
    expect(enterImg).toBeTruthy()
    expect(enterImg.getAttribute('src')).toContain('/animations/girl-wrong-password-enter.webp')

    // Hands off at the loop's first frame (104 x 42ms transitions), then crossfades
    fireEvent.load(enterImg)
    act(() => {
      vi.advanceTimersByTime(4400)
    })
    const wpLoopImg = wpChar.querySelector('img[data-stage="loop"]') as HTMLImageElement
    expect(wpLoopImg).toBeTruthy()
    expect(wpLoopImg.getAttribute('src')).toContain('/animations/girl-wrong-password-loop.webp')
    fireEvent.load(wpLoopImg)
    expect(wpLoopImg).toHaveAttribute('data-visible', 'true')
    expect(enterImg).toHaveAttribute('data-visible', 'false')
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(wpChar.querySelector('img[data-stage="enter"]')).toBeNull()

    // Editing the password input clears the wrong-password error and dispatches active=false
    const events: boolean[] = []
    const onWpEvent = (e: Event) => {
      events.push(Boolean((e as CustomEvent)?.detail?.active))
    }
    window.addEventListener('splitledger:auth-wrong-password', onWpEvent)
    fireEvent.change(pwdInput, { target: { value: 'NewTry@2026!' } })
    window.removeEventListener('splitledger:auth-wrong-password', onWpEvent)

    expect(screen.queryByRole('alert')).toBeNull()
    expect(events).toContain(false)
  })

  it('shows the wrong-code character when WhatsApp OTP is incorrect, loops cleanly, and resumes peeking on edit', async () => {
    render(
      <AuthCardShell wavePrefix="wa-otp-test" header={<h2>Verify Phone</h2>}>
        <VerificationStatus
          challengeId="challenge-wrong-otp-1"
          channel="whatsapp"
          phoneNumber="+919207293021"
          onCancel={() => {}}
        />
      </AuthCardShell>
    )

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.getByTestId('peeking-girl-character')).toBeTruthy()
    expect(screen.queryByTestId('wrong-password-character')).toBeNull()

    // Type an incorrect 6-digit OTP and submit
    const otpInput = document.querySelector('input[data-input-otp="true"]') as HTMLInputElement
    expect(otpInput).toBeTruthy()
    fireEvent.change(otpInput, { target: { value: '123456' } })
    await act(async () => {
      fireEvent.submit(otpInput.closest('form')!)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveAttribute('data-wrong-otp-alert', 'true')
    expect(alert.textContent).toContain('Invalid verification code')

    const wpChar = screen.getByTestId('wrong-password-character')
    expect(wpChar).toHaveAttribute('data-wrong-password', 'true')
    expect(screen.getByTestId('wrong-password-white-blend')).toBeTruthy()
    expect(screen.getByTestId('wrong-password-character-inline')).toBeTruthy()

    const enterImg = wpChar.querySelector('img[data-stage="enter"]') as HTMLImageElement
    expect(enterImg).toBeTruthy()
    fireEvent.load(enterImg)

    // Let PeekingGirlCharacter finish exit + crossfade enter->loop at 4368ms
    act(() => {
      vi.advanceTimersByTime(4400)
    })
    expect(screen.queryByTestId('peeking-girl-character')).toBeNull()

    const wpLoopImg = wpChar.querySelector('img[data-stage="loop"]') as HTMLImageElement
    expect(wpLoopImg).toBeTruthy()
    fireEvent.load(wpLoopImg)
    expect(wpLoopImg).toHaveAttribute('data-visible', 'true')
    expect(enterImg).toHaveAttribute('data-visible', 'false')
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(wpChar.querySelector('img[data-stage="enter"]')).toBeNull()

    // Editing the OTP clears the wrong-code state and resumes the peeking eyes-closed character
    const wpEvents: boolean[] = []
    const onWpEvent = (e: Event) => {
      wpEvents.push(Boolean((e as CustomEvent)?.detail?.active))
    }
    window.addEventListener('splitledger:auth-wrong-password', onWpEvent)
    fireEvent.change(otpInput, { target: { value: '123450' } })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      vi.advanceTimersByTime(50)
    })
    window.removeEventListener('splitledger:auth-wrong-password', onWpEvent)

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByTestId('wrong-password-character-inline')).toBeNull()
    expect(wpEvents).toContain(false)
    const peekChar = screen.getByTestId('peeking-girl-character')
    expect(peekChar).toHaveAttribute('data-eyes-closed', 'true')
  })

  it('peeks when Continue with Email opens and closes eyes on the 2nd password character or after 1 second', async () => {
    render(
      <AuthCardShell wavePrefix="pwd-peek-test" header={<h2>Access Account</h2>}>
        <AuthForm initialMode="login" />
      </AuthCardShell>
    )

    // Not peeking before expanding Email & Strong Password form
    expect(screen.queryByTestId('peeking-girl-character')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /continue with email/i }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    const peekChar = screen.getByTestId('peeking-girl-character')
    expect(peekChar).toHaveAttribute('data-eyes-closed', 'false')

    const pwdInput = screen.getByLabelText(/^password$/i)

    // Case 1: 1st password character waits 1 second before closing eyes
    fireEvent.change(pwdInput, { target: { value: 'W' } })
    expect(peekChar).toHaveAttribute('data-eyes-closed', 'false')
    act(() => {
      vi.advanceTimersByTime(900)
    })
    expect(peekChar).toHaveAttribute('data-eyes-closed', 'false')
    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(peekChar).toHaveAttribute('data-eyes-closed', 'true')

    // Clearing password reopens her eyes cleanly
    fireEvent.change(pwdInput, { target: { value: '' } })
    expect(peekChar).toHaveAttribute('data-eyes-closed', 'false')

    // Case 2: 2nd password character closes eyes immediately without waiting 1 second
    fireEvent.change(pwdInput, { target: { value: 'W' } })
    expect(peekChar).toHaveAttribute('data-eyes-closed', 'false')
    fireEvent.change(pwdInput, { target: { value: 'Wr' } })
    expect(peekChar).toHaveAttribute('data-eyes-closed', 'true')

    // Submitting wrong password switches to WrongPasswordCharacter, then editing restores closed-eye peek
    fireEvent.change(screen.getByLabelText(/gmail address/i), {
      target: { value: 'alex@gmail.com' },
    })
    fireEvent.change(pwdInput, { target: { value: 'WrongPass@2026!' } })
    await act(async () => {
      fireEvent.submit(pwdInput.closest('form')!)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.queryByTestId('peeking-girl-character')).toBeNull()
    expect(screen.getByTestId('wrong-password-character')).toBeTruthy()

    fireEvent.change(pwdInput, { target: { value: 'WrongPass@2026?' } })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByTestId('peeking-girl-character')).toHaveAttribute(
      'data-eyes-closed',
      'true'
    )
  })

  it('blocks ?preview=wrong-password in production and on non-localhost hosts for safety', () => {
    window.history.pushState({}, '', '/login?preview=wrong-password')
    vi.stubEnv('NODE_ENV', 'production')
    render(
      <AuthCardShell wavePrefix="prod-preview-block" header={<h2>Access Account</h2>}>
        <AuthForm initialMode="login" />
      </AuthCardShell>
    )
    expect(screen.queryByTestId('wrong-password-character')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByLabelText(/^password$/i)).toBeNull()
    vi.unstubAllEnvs()

    // Even if NODE_ENV were development, a remote host (e.g. *.vercel.app) must block preview bypass
    vi.stubEnv('NODE_ENV', 'development')
    const origLoc = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...origLoc, hostname: 'splitledger.vercel.app', search: '?preview=wrong-password' },
    })
    render(
      <AuthCardShell wavePrefix="remote-preview-block" header={<h2>Access Account</h2>}>
        <AuthForm initialMode="login" />
      </AuthCardShell>
    )
    expect(screen.queryByTestId('wrong-password-character')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    Object.defineProperty(window, 'location', { configurable: true, value: origLoc })
    vi.unstubAllEnvs()
    window.history.pushState({}, '', '/login')
  })
})
