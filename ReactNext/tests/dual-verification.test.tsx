import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const mockPush = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
}))

vi.mock('@/components/PhoneVerification/deep-links', () => ({
  openTelegramApp: vi.fn(() => true),
  openWhatsAppApp: vi.fn(() => true),
  getTelegramLinks: vi.fn((web: string, app: string) => ({
    botUsername: 'SplitLedgerVerifyBot',
    startParam: 'ch_test',
    appUrl: app,
    webUrl: web,
    androidIntentUrl: web,
  })),
  detectDevice: vi.fn(() => ({
    isDesktop: true,
    isMobile: false,
    isMac: true,
    isWindows: false,
    osName: 'macOS',
  })),
}))

import { AuthForm } from '@/components/auth/auth-form'
import RegisterPage from '@/app/register/page'
import LoginPage from '@/app/login/page'
import { VerificationGate } from '@/components/auth/verification-gate'

function installMockGoogleSdk(accessToken = 'goog_tok_123') {
  ;(window as any).google = {
    accounts: {
      oauth2: {
        initTokenClient: ({ callback }: { callback: (resp: any) => void }) => ({
          requestAccessToken: () => {
            callback({ access_token: accessToken })
          },
        }),
      },
    },
  }
}

beforeEach(() => {
  window.localStorage.clear()
  document.cookie = 'cloud_session_active=; Max-Age=0; path=/'
  mockPush.mockReset()
  delete (window as any).google
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  delete (window as any).google
})

describe('Inside-Website Mutual Cross-Verification (Google <-> Telegram)', () => {
  it('1. Google sign-in without phone forces Step 2 Telegram verification inside website before redirecting to /split', async () => {
    const user = userEvent.setup()
    installMockGoogleSdk('tok_google_first')

    let challengePollCount = 0
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('googleapis.com/oauth2/v3/userinfo')) {
        return new Response(
          JSON.stringify({ sub: 'sub_g_1', email: 'jibin@gmail.com', name: 'Jibin Google' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.includes('/api/cloud-auth/google')) {
        return new Response(
          JSON.stringify({
            success: true,
            hasGoogle: true,
            hasPhone: false,
            user: {
              id: 'uuid-jibin-1',
              name: 'Jibin Google',
              email: 'jibin@gmail.com',
              phone: null,
              hasGoogle: true,
              hasPhone: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.endsWith('/api/phone-verification/challenges') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            success: true,
            challengeId: 'ch_step2_tg',
            channel: 'telegram',
            e164: '+919207293021',
            telegramUrl: 'https://t.me/SplitLedgerVerifyBot?start=ch_step2_tg',
            telegramAppUrl: 'tg://resolve?domain=SplitLedgerVerifyBot&start=ch_step2_tg',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.includes('/api/phone-verification/challenges/ch_step2_tg')) {
        challengePollCount += 1
        return new Response(
          JSON.stringify({
            success: true,
            challengeId: 'ch_step2_tg',
            status: 'verified',
            phoneNumber: '+919207293021',
            hasGoogle: true,
            hasPhone: true,
            identityId: 'uuid-jibin-1',
            userId: 'uuid-jibin-1',
            user: {
              id: 'uuid-jibin-1',
              name: 'Jibin Google',
              email: 'jibin@gmail.com',
              phone: '+919207293021',
              hasGoogle: true,
              hasPhone: true,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.includes('/api/cloud-auth/session')) {
        return new Response(JSON.stringify({ authenticated: false }), { status: 200 })
      }
      return new Response(JSON.stringify({}), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const onSuccess = vi.fn()
    render(<AuthForm onSuccess={onSuccess} />)

    await user.click(screen.getByRole('button', { name: 'Google' }))

    // Step 2 Telegram screen appears inside the website — NO redirect yet
    expect(await screen.findByText('Verify with Telegram Phone Inside SplitLedger')).toBeInTheDocument()
    expect(screen.getByText('Step 2 of 2')).toBeInTheDocument()
    expect(mockPush).not.toHaveBeenCalled()

    // Enter mobile number and submit inside Step 2
    const phoneInput = screen.getByPlaceholderText(/98765/i)
    await user.type(phoneInput, '9207293021')
    await user.click(screen.getByRole('button', { name: /Verify with Telegram/i }))

    await waitFor(() => expect(challengePollCount).toBeGreaterThanOrEqual(1))

    // Wait for PhoneVerificationCard 900ms + AuthForm 600ms transition
    await waitFor(
      () => {
        expect(mockPush).toHaveBeenCalledWith('/split')
      },
      { timeout: 3000 }
    )
    expect(onSuccess).toHaveBeenCalled()
  })

  it('2. Telegram sign-in without Google forces Step 2 Google connection inside website and blocks conflicting 2nd Google phone links', async () => {
    const user = userEvent.setup()

    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/cloud-auth/session')) {
        return new Response(JSON.stringify({ authenticated: false }), { status: 200 })
      }
      if (url.endsWith('/api/phone-verification/challenges') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            success: true,
            challengeId: 'ch_tg_first',
            channel: 'telegram',
            e164: '+919207293021',
            telegramUrl: 'https://t.me/SplitLedgerVerifyBot?start=ch_tg_first',
            telegramAppUrl: 'tg://resolve?domain=SplitLedgerVerifyBot&start=ch_tg_first',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.includes('/api/phone-verification/challenges/ch_tg_first')) {
        return new Response(
          JSON.stringify({
            success: true,
            challengeId: 'ch_tg_first',
            status: 'verified',
            phoneNumber: '+919207293021',
            hasGoogle: false,
            hasPhone: true,
            identityId: 'uuid-tg-1',
            userId: 'uuid-tg-1',
            user: {
              id: 'uuid-tg-1',
              name: 'Mr 10',
              email: '',
              phone: '+919207293021',
              hasGoogle: false,
              hasPhone: true,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.includes('googleapis.com/oauth2/v3/userinfo')) {
        return new Response(
          JSON.stringify({ sub: 'sub_conflict', email: 'other@gmail.com', name: 'Other Google' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.includes('/api/cloud-auth/google')) {
        const body = JSON.parse(String(init?.body || '{}'))
        expect(body.linkMode).toBe(true)
        if (body.profile?.email === 'other@gmail.com') {
          return new Response(
            JSON.stringify({
              success: false,
              code: 'GOOGLE_ALREADY_HAS_PHONE',
              error:
                'This Google account (other@gmail.com) is already connected to another phone number (+91•••••9999).',
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } }
          )
        }
        return new Response(
          JSON.stringify({
            success: true,
            hasGoogle: true,
            hasPhone: true,
            user: {
              id: 'uuid-tg-1',
              name: 'Mr 10',
              email: 'jibin@gmail.com',
              phone: '+919207293021',
              hasGoogle: true,
              hasPhone: true,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(JSON.stringify({}), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<AuthForm initialMode="whatsapp" />)

    // Verify phone first
    const phoneInput = screen.getByPlaceholderText(/98765/i)
    await user.type(phoneInput, '9207293021')
    await user.click(screen.getByRole('button', { name: /Verify with Telegram/i }))

    // Must switch to Step 2 Connect Google inside website (no redirect yet)
    expect(await screen.findByText('Connect Your Google Account')).toBeInTheDocument()
    expect(mockPush).not.toHaveBeenCalled()

    // Try conflicting Google account (409)
    installMockGoogleSdk('tok_conflict')
    await user.click(screen.getByRole('button', { name: /Connect Google Account/i }))

    expect(
      await screen.findByText('Account Protection: 1 Phone = 1 Google Account')
    ).toBeInTheDocument()
    expect(mockPush).not.toHaveBeenCalled()

    // Switch mock OAuth response to clean Google account and link
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('googleapis.com/oauth2/v3/userinfo')) {
        return new Response(
          JSON.stringify({ sub: 'sub_clean', email: 'jibin@gmail.com', name: 'Jibin' }),
          { status: 200 }
        )
      }
      if (url.includes('/api/cloud-auth/google')) {
        return new Response(
          JSON.stringify({
            success: true,
            hasGoogle: true,
            hasPhone: true,
            user: {
              id: 'uuid-tg-1',
              name: 'Jibin',
              email: 'jibin@gmail.com',
              phone: '+919207293021',
              hasGoogle: true,
              hasPhone: true,
            },
          }),
          { status: 200 }
        )
      }
      return new Response(JSON.stringify({}), { status: 200 })
    })

    await user.click(screen.getByRole('button', { name: /Connect Google Account/i }))
    await waitFor(
      () => {
        expect(mockPush).toHaveBeenCalledWith('/split')
      },
      { timeout: 2500 }
    )
  })

  it('3. Returning user who already has BOTH Google and Telegram skips Step 2 and redirects straight to /split', async () => {
    const user = userEvent.setup()
    installMockGoogleSdk('tok_returning')

    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes('googleapis.com/oauth2/v3/userinfo')) {
        return new Response(
          JSON.stringify({ sub: 'sub_ret', email: 'jibin@gmail.com', name: 'Jibin' }),
          { status: 200 }
        )
      }
      if (url.includes('/api/cloud-auth/google')) {
        return new Response(
          JSON.stringify({
            success: true,
            hasGoogle: true,
            hasPhone: true,
            user: {
              id: 'uuid-ret',
              name: 'Jibin',
              email: 'jibin@gmail.com',
              phone: '+919207293021',
              hasGoogle: true,
              hasPhone: true,
            },
          }),
          { status: 200 }
        )
      }
      return new Response(JSON.stringify({ authenticated: false }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<AuthForm />)
    await user.click(screen.getByRole('button', { name: 'Google' }))

    expect(await screen.findByText(/Signed in with Google & Telegram/i)).toBeInTheDocument()
    expect(screen.queryByText('Verify with Telegram Phone Inside SplitLedger')).not.toBeInTheDocument()

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/split'), { timeout: 2000 })
  })

  it('4. VerificationGate: allows Guest Mode, shows non-blocking banner for Google-without-Telegram, blocks legacy Telegram-without-Google on /split, and supports safe merge confirmation', async () => {
    const user = userEvent.setup()

    // 4a. Guest Mode -> returns null
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ authenticated: false }), { status: 401 }))
    )
    const { rerender } = render(<VerificationGate alwaysCheckServer />)
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Telegram Link Recommendation' })).not.toBeInTheDocument()
    })

    // 4b. Authenticated Google without phone -> Google login ALLOWED (non-blocking banner, NO blocking dialog)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            authenticated: true,
            hasGoogle: true,
            hasPhone: false,
            phone: null,
            user: {
              id: 'uuid-g-only',
              displayName: 'Google Only',
              email: 'gonly@gmail.com',
              phone: null,
              hasGoogle: true,
              hasPhone: false,
            },
            unified: null,
          }),
          { status: 200 }
        )
      )
    )
    rerender(<VerificationGate alwaysCheckServer key="g-only" />)

    const banner = await screen.findByRole('region', { name: 'Telegram Link Recommendation' })
    expect(banner).toHaveTextContent(/Telegram not linked/i)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Clicking "Link Telegram" opens dismissible dialog
    await user.click(screen.getByRole('button', { name: 'Link Telegram' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('Link Telegram Account')
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    // 4c. Legacy Telegram without Google -> non-dismissible migration dialog demanding Google + supports DUPLICATE_GOOGLE_ACCOUNT safe merge confirmation
    let completed = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/api/cloud-auth/me')) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              hasGoogle: completed,
              hasPhone: true,
              phone: '+919207293021',
              user: {
                id: 'uuid-tg-only',
                displayName: 'Mr 10',
                email: completed ? 'jibin@gmail.com' : '',
                phone: '+919207293021',
                hasGoogle: completed,
                hasPhone: true,
              },
              unified: null,
            }),
            { status: 200 }
          )
        }
        if (url.includes('googleapis.com/oauth2/v3/userinfo')) {
          return new Response(
            JSON.stringify({ sub: 'sub_ok', email: 'jibin@gmail.com', name: 'Jibin' }),
            { status: 200 }
          )
        }
        if (url.includes('/api/cloud-auth/google')) {
          const reqBody = JSON.parse(String(init?.body || '{}'))
          if (!reqBody.confirmMerge) {
            return new Response(
              JSON.stringify({
                success: false,
                code: 'DUPLICATE_GOOGLE_ACCOUNT',
                duplicateEmail: 'jibin@gmail.com',
                error:
                  'A separate SplitLedger account already exists for jibin@gmail.com without Telegram linked.',
              }),
              { status: 409 }
            )
          }
          completed = true
          return new Response(
            JSON.stringify({
              success: true,
              hasGoogle: true,
              hasPhone: true,
              user: {
                id: 'uuid-tg-only',
                name: 'Jibin',
                email: 'jibin@gmail.com',
                phone: '+919207293021',
                hasGoogle: true,
                hasPhone: true,
              },
            }),
            { status: 200 }
          )
        }
        return new Response(JSON.stringify({}), { status: 200 })
      })
    )

    installMockGoogleSdk('tok_complete')
    rerender(<VerificationGate alwaysCheckServer key="tg-only" />)

    const tgDialog = await screen.findByRole('dialog')
    expect(tgDialog).toHaveTextContent('Connect Your Google Account')
    expect(tgDialog).toHaveTextContent('+91 92072 93021')

    await user.click(screen.getByRole('button', { name: /Connect Google Account/i }))
    expect(await screen.findByText(/Existing Google Account Found/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Confirm Safe Merge & Connect Google/i }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('5. AuthForm blocks unlinked Telegram login with exact copy, switches back to Google, and allows skipping Step 2 after Google sign-in', async () => {
    const user = userEvent.setup()

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/api/cloud-auth/session')) {
          return new Response(JSON.stringify({ authenticated: false }), { status: 200 })
        }
        if (url.endsWith('/api/phone-verification/challenges') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              success: false,
              code: 'TELEGRAM_NOT_LINKED',
              errorTitle: 'Sign up with Google or Gmail first',
              error:
                "This Telegram account isn't linked to any SplitLedger profile yet. First sign up (or sign in) with Google or Gmail, verify Telegram inside your account, and then sign in anytime with Telegram.",
            }),
            { status: 403 }
          )
        }
        if (url.includes('googleapis.com/oauth2/v3/userinfo')) {
          return new Response(
            JSON.stringify({ sub: 'sub_skip', email: 'skip@gmail.com', name: 'Skip User' }),
            { status: 200 }
          )
        }
        if (url.includes('/api/cloud-auth/google')) {
          return new Response(
            JSON.stringify({
              success: true,
              hasGoogle: true,
              hasPhone: false,
              user: {
                id: 'uuid-skip-1',
                name: 'Skip User',
                email: 'skip@gmail.com',
                phone: null,
                hasGoogle: true,
                hasPhone: false,
              },
            }),
            { status: 200 }
          )
        }
        return new Response(JSON.stringify({}), { status: 200 })
      })
    )

    render(<AuthForm initialMode="whatsapp" />)

    // Unlinked Telegram attempt -> exact error message + Sign up with Google or Gmail First button
    await user.type(screen.getByPlaceholderText(/98765/i), '9876543210')
    await user.click(screen.getByRole('button', { name: /Verify with Telegram/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Sign up with Google or Gmail first')
    expect(alert).toHaveTextContent("This Telegram account isn't linked to any SplitLedger profile yet.")
    expect(alert).toHaveTextContent(
      'First sign up (or sign in) with Google or Gmail, verify Telegram inside your account, and then sign in anytime with Telegram.'
    )

    // Switch back to Google/Gmail and register, then skip Step 2
    await user.click(screen.getByRole('button', { name: 'Sign up with Google or Gmail First' }))
    installMockGoogleSdk('tok_skip')
    await user.click(screen.getByRole('button', { name: 'Google' }))

    expect(await screen.findByText('Verify with Telegram Phone Inside SplitLedger')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Skip for now & continue/i }))
    expect(mockPush).toHaveBeenCalledWith('/split')
  })

  it('6. Progressive AuthForm hides direct Telegram on Create Account, enforces strong Gmail+password, forces Stage 2 Telegram, and reveals unlocked Telegram tab after linking', async () => {
    const user = userEvent.setup()

    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/cloud-auth/session')) {
        return new Response(JSON.stringify({ authenticated: false }), { status: 200 })
      }
      if (url.includes('/api/cloud-auth/register')) {
        return new Response(
          JSON.stringify({
            success: true,
            hasGoogle: false,
            hasGmail: true,
            hasPhone: false,
            hasTelegram: false,
            user: {
              id: 'uuid-gmail-1',
              name: 'Maya Sharma',
              email: 'maya.sharma@gmail.com',
              phone: null,
              hasGoogle: false,
              hasGmail: true,
              hasPhone: false,
              hasTelegram: false,
            },
          }),
          { status: 201 }
        )
      }
      if (url.endsWith('/api/phone-verification/challenges') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            success: true,
            challengeId: 'ch_gmail_tg',
            channel: 'telegram',
            e164: '+919876543210',
            telegramUrl: 'https://t.me/SplitLedgerVerifyBot?start=ch_gmail_tg',
            telegramAppUrl: 'tg://resolve?domain=SplitLedgerVerifyBot&start=ch_gmail_tg',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          }),
          { status: 201 }
        )
      }
      if (url.includes('/api/phone-verification/challenges/ch_gmail_tg')) {
        return new Response(
          JSON.stringify({
            success: true,
            challengeId: 'ch_gmail_tg',
            status: 'verified',
            phoneNumber: '+919876543210',
            hasGoogle: false,
            hasGmail: true,
            hasPhone: true,
            hasTelegram: true,
            identityId: 'uuid-gmail-1',
            userId: 'uuid-gmail-1',
            user: {
              id: 'uuid-gmail-1',
              name: 'Maya Sharma',
              email: 'maya.sharma@gmail.com',
              phone: '+919876543210',
              hasGoogle: false,
              hasGmail: true,
              hasPhone: true,
              hasTelegram: true,
            },
          }),
          { status: 200 }
        )
      }
      return new Response(JSON.stringify({}), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const { unmount } = render(<AuthForm initialMode="register" />)

    // Stage 1 (Create Account): NO direct Telegram button or tab for first-time registration, renders 3-step visual flow (Create Account -> Connect Telegram -> Start Splitting) and Continue with Google / Email stack
    expect(screen.queryByRole('button', { name: /Telegram/i })).not.toBeInTheDocument()
    expect(screen.queryByText('1. Google / Gmail')).not.toBeInTheDocument()
    const stepper = screen.getByLabelText('Account setup steps')
    expect(stepper).toHaveTextContent(/Create\s*Account/i)
    expect(stepper).toHaveTextContent(/Connect\s*Telegram/i)
    expect(stepper).toHaveTextContent(/Start\s*Splitting/i)
    expect(screen.getByRole('button', { name: 'Google' })).toBeInTheDocument()
    const regEmailTrigger = screen.getByRole('button', { name: /Continue with Email/i })
    expect(regEmailTrigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText(/Full Name/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Gmail Address/i)).not.toBeInTheDocument()

    // Switch to Sign In to verify 3-step flow + Continue with Google / Email / Telegram stack, then drop Email items on click
    await user.click(screen.getByRole('button', { name: 'Sign In' }))
    expect(screen.getByLabelText('Account setup steps')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Google' })).toBeInTheDocument()
    const loginEmailTrigger = screen.getByRole('button', { name: /Continue with Email/i })
    expect(loginEmailTrigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText(/Gmail Address/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Sign in with Telegram/i })).toBeInTheDocument()

    // Press Continue with Email -> fallen lounge banner animation + cascading email fields drop
    await user.click(loginEmailTrigger)
    const droppedLoginBtn = screen.getByRole('button', { name: /Continue with Email/i })
    expect(droppedLoginBtn).toHaveAttribute('aria-expanded', 'true')
    expect(droppedLoginBtn.className).toContain('animate-lounge-banner-fall')
    expect(document.querySelector('.animate-lounge-banner-sparks')).not.toBeNull()
    expect(document.querySelectorAll('.animate-form-item-fall').length).toBeGreaterThanOrEqual(5)

    await user.type(screen.getByLabelText(/Gmail Address/i), 'maya@yahoo.com')
    await user.type(screen.getByLabelText(/^Password$/i), '1234')
    await user.click(screen.getByRole('button', { name: /Sign In to SplitLedger/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('@gmail.com')
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/api/cloud-auth/login'), expect.anything())

    // Gmail + trivial password (1234) blocked client-side
    await user.clear(screen.getByLabelText(/Gmail Address/i))
    await user.type(screen.getByLabelText(/Gmail Address/i), 'maya.sharma@gmail.com')
    await user.click(screen.getByRole('button', { name: /Sign In to SplitLedger/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 8 characters|quality password/i)
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/api/cloud-auth/login'), expect.anything())

    // Switch back to Create Account, click Continue with Email -> fallen banner + cascading registration fields -> Stage 2 Telegram verification
    await user.click(screen.getByRole('button', { name: 'Create Account' }))
    expect(screen.queryByRole('button', { name: /Telegram/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Full Name/i)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Continue with Email/i }))
    const droppedRegBtn = screen.getByRole('button', { name: /Continue with Email/i })
    expect(droppedRegBtn).toHaveAttribute('aria-expanded', 'true')
    expect(droppedRegBtn.className).toContain('animate-lounge-banner-fall')
    expect(document.querySelectorAll('.animate-form-item-fall').length).toBeGreaterThanOrEqual(7)

    await user.type(screen.getByLabelText(/Full Name/i), 'Maya Sharma')
    await user.type(screen.getByLabelText(/Gmail Address/i), 'maya.sharma@gmail.com')
    await user.type(screen.getByLabelText(/Strong Password/i), 'K7$mPq9!xR2w')
    await user.type(screen.getByLabelText(/Confirm Password/i), 'K7$mPq9!xR2w')
    await user.click(screen.getByRole('button', { name: /Create Free Account/i }))

    expect(await screen.findByText('Verify with Telegram Phone Inside SplitLedger')).toBeInTheDocument()
    expect(screen.getByText(/Step 1 Complete • Gmail/i)).toBeInTheDocument()
    expect(mockPush).not.toHaveBeenCalled()

    // Link Telegram in Stage 2
    await user.type(screen.getByPlaceholderText(/98765/i), '9876543210')
    await user.click(screen.getByRole('button', { name: /Verify with Telegram/i }))

    await waitFor(
      () => {
        expect(mockPush).toHaveBeenCalledWith('/split')
      },
      { timeout: 3000 }
    )

    // Stage 3: On next login visit (even without active user session), Telegram tab & unlocked button appear
    window.localStorage.removeItem('splitledger.auth_user.v1')
    unmount()
    render(<AuthForm />)
    expect(screen.getByRole('button', { name: 'Telegram' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Sign in with Telegram \(Unlocked\)/i })).toBeInTheDocument()
  })

  it('7. Clears stale local session and shows Session Expired — Log In Again when DB data is lost', async () => {
    window.localStorage.setItem(
      'splitledger.auth_user.v1',
      JSON.stringify({
        id: 'uuid-wiped-1',
        name: 'Jibin',
        email: 'jibin@gmail.com',
        phone: '+919207293021',
        hasGoogle: true,
        hasTelegram: true,
        createdAt: '2026-11-11T00:00:00.000Z',
      })
    )
    window.localStorage.setItem('splitledger.telegram_unlocked.v1', '1')
    document.cookie = 'cloud_session_active=1; path=/'

    let meCalls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        if (url.includes('/api/cloud-auth/me')) {
          meCalls += 1
          return new Response(
            JSON.stringify({
              authenticated: false,
              sessionExpired: true,
              code: 'SESSION_EXPIRED',
              error: 'Session expired. Please log in again.',
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url.includes('/api/cloud-auth/session')) {
          return new Response(
            JSON.stringify({
              authenticated: false,
              sessionExpired: true,
              code: 'SESSION_EXPIRED',
              error: 'Session expired or account data is no longer in the database. Please log in again.',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        return new Response(JSON.stringify({}), { status: 404 })
      })
    )

    const { unmount } = render(<VerificationGate />)

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Session Expired — Log In Again')
    expect(screen.getByRole('link', { name: /Log In Again/i })).toHaveAttribute('href', '/login?expired=1')
    expect(window.localStorage.getItem('splitledger.auth_user.v1')).toBeNull()
    expect(window.localStorage.getItem('splitledger.telegram_unlocked.v1')).toBeNull()
    expect(meCalls).toBe(1)

    unmount()

    // Re-seed stale local session to verify AuthForm also checks /api/cloud-auth/session instead of trusting localStorage
    window.localStorage.setItem(
      'splitledger.auth_user.v1',
      JSON.stringify({
        id: 'uuid-wiped-1',
        name: 'Jibin',
        email: 'jibin@gmail.com',
        phone: '+919207293021',
        hasGoogle: true,
        hasTelegram: true,
        createdAt: '2026-11-11T00:00:00.000Z',
      })
    )
    window.localStorage.setItem('splitledger.telegram_unlocked.v1', '1')
    render(<AuthForm />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Session Expired — Please Log In Again')
    await waitFor(() => {
      expect(window.localStorage.getItem('splitledger.auth_user.v1')).toBeNull()
      expect(window.localStorage.getItem('splitledger.telegram_unlocked.v1')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Telegram' })).not.toBeInTheDocument()
      expect(screen.queryByText(/Connected as/i)).not.toBeInTheDocument()
    })
    // User can still re-sign-in via Google OR Telegram
    expect(screen.getByRole('button', { name: 'Google' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Sign in with Telegram/i })).toBeInTheDocument()
  })

  it('8. Telegram-verified user in a fresh browser can switch to Sign In on /register and log in with Google OR Telegram', async () => {
    const user = userEvent.setup()

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/api/cloud-auth/session')) {
          return new Response(JSON.stringify({ authenticated: false }), { status: 200 })
        }
        if (url.endsWith('/api/phone-verification/challenges') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              success: true,
              challengeId: 'ch_fresh_browser_tg',
              channel: 'telegram',
              e164: '+919207293021',
              telegramUrl: 'https://t.me/SplitLedgerVerifyBot?start=ch_fresh_browser_tg',
              telegramAppUrl: 'tg://resolve?domain=SplitLedgerVerifyBot&start=ch_fresh_browser_tg',
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            }),
            { status: 201 }
          )
        }
        if (url.includes('/api/phone-verification/challenges/ch_fresh_browser_tg')) {
          return new Response(
            JSON.stringify({
              success: true,
              challengeId: 'ch_fresh_browser_tg',
              status: 'verified',
              phoneNumber: '+919207293021',
              hasGoogle: false,
              hasGmail: true,
              hasPhone: true,
              hasTelegram: true,
              identityId: 'uuid-gmail-tg-1',
              userId: 'uuid-gmail-tg-1',
              user: {
                id: 'uuid-gmail-tg-1',
                name: 'Maya Sharma',
                email: 'maya.sharma@gmail.com',
                phone: '+919207293021',
                hasGoogle: false,
                hasGmail: true,
                hasPhone: true,
                hasTelegram: true,
              },
            }),
            { status: 200 }
          )
        }
        return new Response(JSON.stringify({}), { status: 404 })
      })
    )

    render(<AuthForm initialMode="register" />)

    // On Create Account, no direct Telegram option
    expect(screen.queryByRole('button', { name: /Telegram/i })).not.toBeInTheDocument()

    // Switch to Sign In -> Google AND Telegram both available immediately, even with empty localStorage
    await user.click(screen.getByRole('button', { name: 'Sign In' }))
    expect(screen.getByRole('button', { name: 'Google' })).toBeInTheDocument()
    const tgBtn = screen.getByRole('button', { name: /Sign in with Telegram/i })
    expect(tgBtn).toBeInTheDocument()

    // Clicking Sign in with Telegram opens Telegram login form immediately
    await user.click(tgBtn)
    const phoneInput = await screen.findByPlaceholderText(/98765/i)
    expect(screen.getByRole('button', { name: /Use Google or Gmail instead/i })).toBeInTheDocument()

    await user.type(phoneInput, '9207293021')
    await user.click(screen.getByRole('button', { name: /Verify with Telegram/i }))

    // Gmail + Telegram user redirects straight to /split without being stuck on Connect Google
    await waitFor(
      () => {
        expect(mockPush).toHaveBeenCalledWith('/split')
      },
      { timeout: 3000 }
    )
    expect(window.localStorage.getItem('splitledger.telegram_unlocked.v1')).toBe('1')
  })

  it('9. RegisterPage and LoginPage keep the Left Hero Column top-anchored and apply directional slide animations when switching tabs', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ authenticated: false }), { status: 200 }))
    )

    const { container, unmount } = render(<RegisterPage />)
    const regMain = container.querySelector('main')
    const regGrid = regMain?.firstElementChild
    expect(regMain?.className).not.toContain('my-auto')
    expect(regGrid?.className).toContain('items-start')
    expect(regGrid?.className).not.toContain('items-center')

    // Starts on Create Account (slider at 100%)
    const regSlider = screen.getByTestId('auth-tab-slider')
    expect(regSlider.style.transform).toBe('translate3d(100%, 0, 0)')

    // Toggle Create Account -> Sign In: slider glides left (0%) and panel gets left slide class while hero stays top-anchored
    await user.click(screen.getByRole('button', { name: 'Sign In' }))
    expect(regSlider.style.transform).toBe('translate3d(0%, 0, 0)')
    expect(screen.getByTestId('auth-mode-panel').className).toContain('animate-tab-slide-left')
    expect(regGrid?.className).toContain('items-start')

    // Toggle Sign In -> Create Account: slider glides right (100%) and panel gets right slide class
    await user.click(screen.getByRole('button', { name: 'Create Account' }))
    expect(regSlider.style.transform).toBe('translate3d(100%, 0, 0)')
    expect(screen.getByTestId('auth-mode-panel').className).toContain('animate-tab-slide-right')

    // Switch back to Sign In and expand Continue with Email -> hero grid remains top-anchored
    await user.click(screen.getByRole('button', { name: 'Sign In' }))
    await user.click(screen.getByRole('button', { name: /Continue with Email/i }))
    expect(screen.getByLabelText(/Gmail Address/i)).toBeInTheDocument()
    expect(regGrid?.className).toContain('items-start')
    expect(regMain?.className).not.toContain('my-auto')

    unmount()

    const loginRender = render(<LoginPage />)
    const loginMain = loginRender.container.querySelector('main')
    const loginGrid = loginMain?.firstElementChild
    expect(loginMain?.className).not.toContain('my-auto')
    expect(loginGrid?.className).toContain('items-start')
    expect(loginGrid?.className).not.toContain('items-center')
    expect(screen.getByTestId('auth-tab-slider').style.transform).toBe('translate3d(0%, 0, 0)')
  })

  it('10. Clicking Continue with Email smoothly scrolls the screen down alongside the fallen banner reveal animation', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ authenticated: false }), { status: 200 }))
    )

    const origInnerHeight = window.innerHeight
    const origScrollTo = window.scrollTo
    const origRaf = window.requestAnimationFrame
    const origCancelRaf = window.cancelAnimationFrame
    const scrollCalls: number[] = []

    try {
      Object.defineProperty(window, 'innerHeight', { value: 760, configurable: true })
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
      window.scrollTo = vi.fn((arg1: any, arg2?: any) => {
        const top = typeof arg1 === 'object' ? Number(arg1?.top ?? 0) : Number(arg2 ?? 0)
        scrollCalls.push(top)
      }) as any

      let simNow = 0
      vi.spyOn(performance, 'now').mockImplementation(() => simNow)
      window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
        simNow += 450
        const id = setTimeout(() => cb(simNow), 0)
        return id as unknown as number
      }) as any
      window.cancelAnimationFrame = ((id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>)) as any

      const origGetRect = HTMLElement.prototype.getBoundingClientRect
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement
      ) {
        if (this.dataset?.testid === 'email-drop-items') {
          return {
            top: 602,
            bottom: 1082,
            left: 0,
            right: 360,
            width: 360,
            height: 480,
            x: 0,
            y: 602,
            toJSON: () => ({}),
          }
        }
        if (this.querySelector?.('[aria-expanded]') || this.getAttribute?.('aria-expanded') !== null) {
          return {
            top: 540,
            bottom: 590,
            left: 0,
            right: 360,
            width: 360,
            height: 50,
            x: 0,
            y: 540,
            toJSON: () => ({}),
          }
        }
        return origGetRect.call(this)
      })

      render(<AuthForm initialMode="register" />)
      const emailTrigger = screen.getByRole('button', { name: /Continue with Email/i })
      await user.click(emailTrigger)

      await waitFor(
        () => {
          expect(scrollCalls.length).toBeGreaterThanOrEqual(2)
        },
        { timeout: 2000 }
      )

      // Progressive downward scroll advances all the way past Guest link + full Folded Ribbon bottom (1082 + 166 - 760 = 488px)
      const finalY = scrollCalls[scrollCalls.length - 1]
      expect(scrollCalls[0]).toBeGreaterThan(0)
      expect(finalY).toBeGreaterThanOrEqual(480)
      expect(finalY).toBeLessThanOrEqual(516)
    } finally {
      Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true })
      window.scrollTo = origScrollTo
      window.requestAnimationFrame = origRaf
      window.cancelAnimationFrame = origCancelRaf
      vi.restoreAllMocks()
    }
  })

  it('11. Pressing Continue with Email again folds form items upwards, rises banner level, unmounts cleanly, and scrolls back up', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ authenticated: false }), { status: 200 }))
    )

    const origInnerHeight = window.innerHeight
    const origScrollTo = window.scrollTo
    const origRaf = window.requestAnimationFrame
    const origCancelRaf = window.cancelAnimationFrame
    let currentScrollY = 0
    const scrollCalls: number[] = []

    try {
      Object.defineProperty(window, 'innerHeight', { value: 760, configurable: true })
      Object.defineProperty(window, 'scrollY', {
        get: () => currentScrollY,
        configurable: true,
      })
      window.scrollTo = vi.fn((arg1: any, arg2?: any) => {
        const top = typeof arg1 === 'object' ? Number(arg1?.top ?? 0) : Number(arg2 ?? 0)
        currentScrollY = top
        scrollCalls.push(top)
      }) as any

      let simNow = 0
      vi.spyOn(performance, 'now').mockImplementation(() => simNow)
      window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
        simNow += 450
        const id = setTimeout(() => cb(simNow), 0)
        return id as unknown as number
      }) as any
      window.cancelAnimationFrame = ((id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>)) as any

      const origGetRect = HTMLElement.prototype.getBoundingClientRect
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement
      ) {
        if (this.dataset?.testid === 'email-drop-items') {
          return {
            top: 602,
            bottom: 1082,
            left: 0,
            right: 360,
            width: 360,
            height: 480,
            x: 0,
            y: 602,
            toJSON: () => ({}),
          }
        }
        if (this.querySelector?.('[aria-expanded]') || this.getAttribute?.('aria-expanded') !== null) {
          return {
            top: 540,
            bottom: 590,
            left: 0,
            right: 360,
            width: 360,
            height: 50,
            x: 0,
            y: 540,
            toJSON: () => ({}),
          }
        }
        return origGetRect.call(this)
      })

      render(<AuthForm initialMode="register" />)
      await user.click(screen.getByRole('button', { name: /Continue with Email/i }))

      await waitFor(
        () => {
          expect(currentScrollY).toBeGreaterThanOrEqual(340)
        },
        { timeout: 2000 }
      )
      expect(screen.getByTestId('email-accordion').className).toContain('grid-rows-[1fr]')
      scrollCalls.length = 0

      // Press Continue with Email again -> upward fold + banner rise + retract sparks + scroll up
      await user.click(screen.getByRole('button', { name: /Continue with Email/i }))

      const risingBtn = screen.getByRole('button', { name: /Continue with Email/i })
      expect(risingBtn).toHaveAttribute('aria-expanded', 'false')
      expect(risingBtn.className).toContain('animate-lounge-banner-rise')
      expect(document.querySelector('.animate-lounge-banner-sparks-out')).not.toBeNull()

      const accordion = screen.getByTestId('email-accordion')
      expect(accordion.className).toContain('grid-rows-[0fr]')
      expect(accordion.className).toContain('opacity-0')
      expect(document.querySelectorAll('.animate-form-item-fold').length).toBeGreaterThanOrEqual(7)

      // Viewport scrolls gently back toward 0 along with upward fold
      await waitFor(
        () => {
          expect(scrollCalls.length).toBeGreaterThanOrEqual(2)
          expect(currentScrollY).toBeLessThanOrEqual(5)
        },
        { timeout: 2000 }
      )

      // After fold duration finishes (~520ms), wrapper unmounts cleanly and banner returns level
      await waitFor(
        () => {
          expect(screen.queryByTestId('email-accordion')).not.toBeInTheDocument()
        },
        { timeout: 1500 }
      )
      const levelBtn = screen.getByRole('button', { name: /Continue with Email/i })
      expect(levelBtn.className).not.toContain('animate-lounge-banner-rise')
      expect(levelBtn.className).not.toContain('animate-lounge-banner-fall')
    } finally {
      Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true })
      window.scrollTo = origScrollTo
      window.requestAnimationFrame = origRaf
      window.cancelAnimationFrame = origCancelRaf
      vi.restoreAllMocks()
    }
  })

  it('12. RegisterPage and LoginPage render folded ribbon card bottom only when Continue with Email unfolds, otherwise normal', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ authenticated: false }), { status: 200 }))
    )

    const { unmount } = render(<RegisterPage />)
    const regShell = screen.getByTestId('auth-card-shell')
    expect(regShell).toHaveAttribute('data-ribbon-state', 'normal')
    expect(screen.queryByTestId('auth-card-ribbon')).not.toBeInTheDocument()

    // Unfold Continue with Email -> folded ribbon tail & blue corner ears appear
    await user.click(screen.getByRole('button', { name: /Continue with Email/i }))
    expect(regShell).toHaveAttribute('data-ribbon-state', 'unfolded')
    expect(screen.getByTestId('auth-card-ribbon')).toBeInTheDocument()
    expect(screen.getByTestId('auth-card-ribbon-tail').getAttribute('class')).toContain(
      'animate-ribbon-chevron-unfold'
    )
    expect(screen.getByTestId('auth-card-ribbon-ear-left').getAttribute('class')).toContain(
      'animate-ribbon-ear-left'
    )
    expect(screen.getByTestId('auth-card-ribbon-ear-right').getAttribute('class')).toContain(
      'animate-ribbon-ear-right'
    )

    // Press Continue with Email back -> ribbon folds upward then returns card to normal
    await user.click(screen.getByRole('button', { name: /Continue with Email/i }))
    expect(regShell).toHaveAttribute('data-ribbon-state', 'folding')
    expect(screen.getByTestId('auth-card-ribbon-tail').getAttribute('class')).toContain(
      'animate-ribbon-chevron-fold'
    )
    expect(screen.getByTestId('auth-card-ribbon-ear-left').getAttribute('class')).toContain(
      'animate-ribbon-ear-left-fold'
    )
    expect(screen.getByTestId('auth-card-ribbon-ear-right').getAttribute('class')).toContain(
      'animate-ribbon-ear-right-fold'
    )

    await waitFor(
      () => {
        expect(regShell).toHaveAttribute('data-ribbon-state', 'normal')
        expect(screen.queryByTestId('auth-card-ribbon')).not.toBeInTheDocument()
      },
      { timeout: 1500 }
    )

    unmount()

    // LoginPage also starts normal, unfolds ribbon on Continue with Email, and resets to normal on tab switch
    render(<LoginPage />)
    const loginShell = screen.getByTestId('auth-card-shell')
    expect(loginShell).toHaveAttribute('data-ribbon-state', 'normal')
    expect(screen.queryByTestId('auth-card-ribbon')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Continue with Email/i }))
    expect(loginShell).toHaveAttribute('data-ribbon-state', 'unfolded')
    expect(screen.getByTestId('auth-card-ribbon')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Create Account' }))
    expect(loginShell).toHaveAttribute('data-ribbon-state', 'normal')
    expect(screen.queryByTestId('auth-card-ribbon')).not.toBeInTheDocument()
  })

  it('13. RegisterPage and LoginPage scroll all the way to show the full folded ribbon card and flow the left hero smoothly from top to bottom without disappearing', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ authenticated: false }), { status: 200 }))
    )

    const { container, unmount } = render(<RegisterPage />)
    expect(container.firstElementChild?.className).toContain('overflow-x-clip')
    expect(container.firstElementChild?.className).not.toContain('overflow-x-hidden')

    const stickyFrame = screen.getByTestId('hero-sticky-frame')
    expect(stickyFrame.className).toContain('lg:sticky')
    expect(stickyFrame.parentElement?.className).toContain('lg:self-stretch')

    const heroSpotlight = screen.getByTestId('hero-spotlight-content')
    expect(heroSpotlight).toHaveAttribute('data-hero-motion', 'normal')
    expect(heroSpotlight.className).toContain('transition-transform')
    expect(heroSpotlight.className).toContain('translate-y-0')
    expect(heroSpotlight.className).not.toContain('lg:translate-y-20')
    expect(heroSpotlight).toHaveTextContent(/START FREE IN SECONDS/i)
    expect(heroSpotlight).toHaveTextContent(/Zero credit card required/i)

    // Unfold Continue with Email -> hero glides smoothly downward without disappearing/fading
    await user.click(screen.getByRole('button', { name: /Continue with Email/i }))
    expect(heroSpotlight).toHaveAttribute('data-hero-motion', 'unfolded')
    expect(heroSpotlight.className).toContain('lg:translate-y-20')
    expect(heroSpotlight.className).not.toContain('animate-hero-reposition')

    // Fold Continue with Email back up -> hero flows smoothly back to top resting spot
    await user.click(screen.getByRole('button', { name: /Continue with Email/i }))
    expect(heroSpotlight).toHaveAttribute('data-hero-motion', 'folding')
    expect(heroSpotlight.className).toContain('translate-y-0')
    expect(heroSpotlight.className).not.toContain('lg:translate-y-20')

    await waitFor(
      () => {
        expect(heroSpotlight).toHaveAttribute('data-hero-motion', 'normal')
      },
      { timeout: 1500 }
    )

    unmount()

    const loginRender = render(<LoginPage />)
    expect(loginRender.container.firstElementChild?.className).toContain('overflow-x-clip')
    const loginHero = screen.getByTestId('hero-spotlight-content')
    expect(loginHero).toHaveAttribute('data-hero-motion', 'normal')
    expect(loginHero.className).toContain('translate-y-0')
    await user.click(screen.getByRole('button', { name: /Continue with Email/i }))
    expect(loginHero).toHaveAttribute('data-hero-motion', 'unfolded')
    expect(loginHero.className).toContain('lg:translate-y-20')
  })
})


