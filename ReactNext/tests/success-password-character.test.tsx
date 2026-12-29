import * as React from 'react'
import fs from 'fs'
import path from 'path'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import sharp from 'sharp'
import { AuthCardShell } from '@/components/auth/auth-card-shell'
import { AuthForm } from '@/components/auth/auth-form'

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}))

describe('SuccessPasswordCharacter UI & Asset QA', () => {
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

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/cloud-auth/login')) {
          return new Response(
            JSON.stringify({
              success: true,
              user: {
                id: 'u_ok_1',
                name: 'Alex',
                email: 'alex@gmail.com',
                phone: '+919876543210',
                hasTelegram: true,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url.includes('/api/cloud-auth/session')) {
          return new Response(JSON.stringify({ authenticated: false }), { status: 200 })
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
    vi.unstubAllEnvs()
  })

  it('shows celebratory thumbs-up girl on successful password login and swaps seamlessly into loop', async () => {
    render(
      <AuthCardShell wavePrefix="success-test" header={<h2>Access Account</h2>}>
        <AuthForm initialMode="login" />
      </AuthCardShell>
    )

    fireEvent.click(screen.getByRole('button', { name: /continue with email/i }))
    fireEvent.change(screen.getByLabelText(/gmail address/i), {
      target: { value: 'alex@gmail.com' },
    })
    const pwdInput = screen.getByLabelText(/^password$/i)
    fireEvent.change(pwdInput, {
      target: { value: 'StrongPass@2026!' },
    })

    await act(async () => {
      fireEvent.submit(pwdInput.closest('form')!)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.getByTestId('auth-success-alert')).toBeTruthy()
    const spChar = screen.getByTestId('success-password-character')
    expect(spChar).toHaveAttribute('data-success-password', 'true')
    expect(screen.getByTestId('success-password-white-blend')).toBeTruthy()
    expect(screen.queryByTestId('wrong-password-character')).toBeNull()
    expect(screen.queryByTestId('peeking-girl-character')).toBeNull()

    const enterImg = spChar.querySelector('img[data-stage="enter"]') as HTMLImageElement
    expect(enterImg).toBeTruthy()
    expect(enterImg.getAttribute('src')).toContain('/animations/girl-success-enter.webp')

    fireEvent.load(enterImg)
    act(() => {
      vi.advanceTimersByTime(6140)
    })
    const loopImg = spChar.querySelector('img[data-stage="loop"]') as HTMLImageElement
    expect(loopImg).toBeTruthy()
    expect(loopImg.getAttribute('src')).toContain('/animations/girl-success-loop.webp')
    fireEvent.load(loopImg)
    expect(loopImg).toHaveAttribute('data-visible', 'true')
    expect(enterImg).toHaveAttribute('data-visible', 'false')
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(spChar.querySelector('img[data-stage="enter"]')).toBeNull()
  })

  it('blocks ?preview=success-password in production and non-localhost hosts', () => {
    window.history.pushState({}, '', '/login?preview=success-password')
    vi.stubEnv('NODE_ENV', 'production')
    render(
      <AuthCardShell wavePrefix="prod-success-block" header={<h2>Access Account</h2>}>
        <AuthForm initialMode="login" />
      </AuthCardShell>
    )
    expect(screen.queryByTestId('success-password-character')).toBeNull()
    expect(screen.queryByTestId('auth-success-alert')).toBeNull()
    vi.unstubAllEnvs()

    vi.stubEnv('NODE_ENV', 'development')
    const origLoc = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...origLoc, hostname: 'splitapp-ruddy.vercel.app', search: '?preview=success-password' },
    })
    render(
      <AuthCardShell wavePrefix="remote-success-block" header={<h2>Access Account</h2>}>
        <AuthForm initialMode="login" />
      </AuthCardShell>
    )
    expect(screen.queryByTestId('success-password-character')).toBeNull()
    expect(screen.queryByTestId('auth-success-alert')).toBeNull()
    Object.defineProperty(window, 'location', { configurable: true, value: origLoc })
    window.history.pushState({}, '', '/login')
  })

  it('verifies lossless 526x692 WebPs, manifest, 0 watermark overlap, and 0.00 enter-to-loop seam', async () => {
    const enterPath = path.resolve(process.cwd(), 'public/animations/girl-success-enter.webp')
    const loopPath = path.resolve(process.cwd(), 'public/animations/girl-success-loop.webp')
    const manifestPath = path.resolve(process.cwd(), 'public/animations/success-password-manifest.json')

    expect(fs.existsSync(enterPath)).toBe(true)
    expect(fs.existsSync(loopPath)).toBe(true)
    expect(fs.existsSync(manifestPath)).toBe(true)

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
    expect(manifest.source_video.watermark_overlap).toBe(false)
    expect(manifest.canonical.width).toBe(526)
    expect(manifest.canonical.height).toBe(692)

    const enterMeta = await sharp(enterPath, { pages: -1 }).metadata()
    const loopMeta = await sharp(loopPath, { pages: -1 }).metadata()
    expect(enterMeta.width).toBe(526)
    expect(enterMeta.pageHeight).toBe(692)
    expect(enterMeta.pages).toBe(145)
    expect(loopMeta.width).toBe(526)
    expect(loopMeta.pageHeight).toBe(692)
    expect(loopMeta.pages).toBe(16)

    const { data: lastEnter } = await sharp(enterPath, { page: 144 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const { data: firstLoop } = await sharp(loopPath, { page: 0 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    let maxAlphaDiff = 0
    let maxPremulDiff = 0
    for (let i = 0; i < 526 * 692; i++) {
      const o = i * 4
      const a1 = lastEnter[o + 3]
      const a2 = firstLoop[o + 3]
      maxAlphaDiff = Math.max(maxAlphaDiff, Math.abs(a1 - a2))
      for (let c = 0; c < 3; c++) {
        maxPremulDiff = Math.max(maxPremulDiff, Math.abs(lastEnter[o + c] * (a1 / 255) - firstLoop[o + c] * (a2 / 255)))
      }
    }
    expect(maxAlphaDiff).toBe(0)
    expect(maxPremulDiff).toBeLessThan(0.01)
  })
})
