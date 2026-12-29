import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProfilePage from '@/app/profile/page'
import { saveDraft } from '@/lib/storage'
import { createSampleBill } from '@/lib/seed'

beforeEach(() => {
  window.localStorage.clear()
  saveDraft(createSampleBill('INR'))
})

describe('/profile page', () => {
  it('renders Guest Mode state, navigation links back to /split, and preferences-only Settings dialog', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ authenticated: false }), { status: 401 })),
    )

    try {
      render(<ProfilePage />)

      expect(await screen.findByRole('heading', { name: 'Profile' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /Back to Split/i })).toHaveAttribute('href', '/split')
      expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/split')
      expect(screen.getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile')

      await waitFor(() => {
        expect(screen.getByText('Guest Mode')).toBeInTheDocument()
      })
      expect(screen.getByText('Not signed in yet')).toBeInTheDocument()
      expect(screen.getAllByText('Not Linked').length).toBeGreaterThan(0)
      expect(screen.getAllByRole('link', { name: /Sign In/i })[0]).toHaveAttribute('href', '/login')

      // Opening Settings from Profile page opens preferences-only modal
      await user.click(screen.getAllByRole('button', { name: 'Settings' })[0])
      const settingsDialog = await screen.findByRole('dialog')
      expect(within(settingsDialog).getByRole('heading', { name: 'Settings' })).toBeInTheDocument()
      expect(within(settingsDialog).getByLabelText('Currency')).toBeInTheDocument()
      expect(within(settingsDialog).queryByText('Hardware SIM binding')).not.toBeInTheDocument()
      expect(within(settingsDialog).queryByText('Account Identity')).not.toBeInTheDocument()
      expect(within(settingsDialog).queryByText('Verification History')).not.toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('displays phone binding, account identity, verification history, display name update, and phone removal', async () => {
    const user = userEvent.setup()
    let phoneRemoved = false
    window.localStorage.setItem(
      'splitledger.auth_user.v1',
      JSON.stringify({
        id: 'ae274748-9585-4be1-b07d-e78a2761b487',
        name: 'Mr 10',
        email: '',
        phone: '+919207293021',
        createdAt: '2026-11-11T00:07:16.469Z',
      }),
    )

    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/cloud-auth/me') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            user: {
              id: 'ae274748-9585-4be1-b07d-e78a2761b487',
              displayName: 'Mr 10',
              email: '',
              phone: phoneRemoved ? null : '+919207293021',
              avatarUrl: null,
            },
            phone: phoneRemoved ? null : '+919207293021',
            unified: null,
            verificationStats: {
              totalVerifications: 1,
              accountCreatedVerifiedAt: '2026-11-11T00:07:16.469Z',
              lastVerifiedAt: '2026-11-11T00:07:16.469Z',
              lastVerifiedTimestamp: '2026-11-11 00:07:16.469',
              lastVerificationAction: 'ACCOUNT_CREATION',
              recentEvents: [
                {
                  eventId: 'evt-1',
                  channel: 'telegram',
                  verificationAction: 'ACCOUNT_CREATION',
                  verificationCount: 1,
                  verifiedTimestamp: '2026-11-11 00:07:16.469',
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.includes('/api/cloud-auth/me') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body))
        return new Response(
          JSON.stringify({ success: true, displayName: body.displayName }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.includes('/api/cloud-auth/link-phone') && init?.method === 'DELETE') {
        phoneRemoved = true
        return new Response(
          JSON.stringify({ success: true, unlinkedPhone: '+919207293021' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    try {
      render(<ProfilePage />)

      await waitFor(() => {
        expect(screen.getByText('Telegram / Phone')).toBeInTheDocument()
      })
      expect(screen.getByText('Phone Number')).toBeInTheDocument()
      expect(screen.getByText('Hardware SIM binding')).toBeInTheDocument()
      expect(screen.getByText('Linked')).toBeInTheDocument()
      expect(screen.getAllByText('+91 92072 93021').length).toBeGreaterThan(0)
      expect(screen.getByText('Account Identity')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Connect Google' })).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: 'Log Out' }).length).toBeGreaterThan(0)
      expect(screen.getByText('Verification History')).toBeInTheDocument()
      expect(screen.getByText('1 time')).toBeInTheDocument()
      expect(screen.getByText('First Login (Account Created)')).toBeInTheDocument()
      expect(screen.getByText('telegram')).toBeInTheDocument()
      expect(screen.getByText('2026-11-11 00:07:16.469')).toBeInTheDocument()

      const nameInput = screen.getByLabelText('Display Name')
      await user.clear(nameInput)
      await user.type(nameInput, 'Jibin')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => {
        expect(screen.getByText('Profile name updated to "Jibin".')).toBeInTheDocument()
      })
      const stored = JSON.parse(window.localStorage.getItem('splitledger.auth_user.v1') || '{}')
      expect(stored.name).toBe('Jibin')

      await user.click(screen.getByRole('button', { name: 'Remove' }))
      const confirmDialog = await screen.findByRole('dialog')
      expect(within(confirmDialog).getByText('Remove Phone Number?')).toBeInTheDocument()
      await user.click(within(confirmDialog).getByRole('button', { name: 'Yes, Remove Number' }))

      await waitFor(() => {
        expect(screen.getAllByText('Not Linked').length).toBeGreaterThan(0)
      })
      expect(screen.getByRole('button', { name: 'Link Phone' })).toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('clears stale local session and shows Session Expired — Please Log In Again when DB data is lost', async () => {
    window.localStorage.setItem(
      'splitledger.auth_user.v1',
      JSON.stringify({
        id: 'ae274748-9585-4be1-b07d-e78a2761b487',
        name: 'Mr 10',
        email: 'jibin@gmail.com',
        phone: '+919207293021',
        hasGoogle: true,
        hasTelegram: true,
        createdAt: '2026-11-11T00:07:16.469Z',
      }),
    )
    window.localStorage.setItem('splitledger.telegram_unlocked.v1', 'true')

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        if (url.includes('/api/cloud-auth/me') || url.includes('/api/cloud-bill')) {
          return new Response(
            JSON.stringify({
              authenticated: false,
              sessionExpired: true,
              code: 'SESSION_EXPIRED',
              error: 'Session expired. Please log in again.',
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(JSON.stringify({ ok: false }), { status: 404 })
      }),
    )

    try {
      render(<ProfilePage />)

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('Session Expired — Please Log In Again')
      expect(screen.getByRole('link', { name: /Log In Again/i })).toHaveAttribute('href', '/login?expired=1')

      await waitFor(() => {
        expect(screen.getByText('Guest Mode')).toBeInTheDocument()
      })
      expect(screen.queryByText('Mr 10')).not.toBeInTheDocument()
      expect(window.localStorage.getItem('splitledger.auth_user.v1')).toBeNull()
      expect(window.localStorage.getItem('splitledger.telegram_unlocked.v1')).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})


