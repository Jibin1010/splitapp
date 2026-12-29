import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DashboardShell } from '@/components/dashboard/dashboard'
import { BillStoreProvider } from '@/lib/store'
import { createCleanBill, createSampleBill } from '@/lib/seed'
import { saveStoredUser } from '@/lib/auth'

describe('Overview-only (single user, no bill names) vs Individual Bill View', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it('shows ONLY the logged-in user Overview card (no bill names, no other users, no products/adjustments) and opens individual bills via Bills modal', async () => {
    saveStoredUser({
      id: 'user-jibin-123',
      name: 'JIBIN JIJO',
      email: 'jibin@gmail.com',
      token: 'tok-123',
      createdAt: new Date().toISOString(),
    })

    const sampleIndividualBill = {
      ...createSampleBill(),
      id: 'bill-1',
      name: 'raw_text #99307',
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        if (url.includes('/api/cloud-auth/me')) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              user: { id: 'user-jibin-123', name: 'JIBIN JIJO', email: 'jibin@gmail.com' },
              hasGoogle: true,
              hasGmail: true,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url.includes('/api/cloud-bill?action=list')) {
          return new Response(
            JSON.stringify({
              ok: true,
              bills: [
                {
                  id: 'bill-1',
                  name: 'raw_text #99307',
                  currency: 'INR',
                  billTotal: 72600,
                  itemCount: 2,
                  peopleCount: 4,
                  participants: [
                    { id: 'p1', name: 'JIBIN JIJO', paidAmount: 66250 },
                    { id: 'p2', name: 'King', paidAmount: 0 },
                    { id: 'p3', name: 'Sindhu', paidAmount: 0 },
                    { id: 'p4', name: 'Smeety', paidAmount: 0 },
                  ],
                  userShare: 1802,
                  userPaid: 66250,
                  userNet: 64448,
                  isOwner: true,
                  updatedAt: new Date().toISOString(),
                  hasVault: true,
                },
                {
                  id: 'bill-2',
                  name: 'BMTC #12827',
                  currency: 'INR',
                  billTotal: 3000,
                  itemCount: 1,
                  peopleCount: 2,
                  participants: [
                    { id: 'p1', name: 'JIBIN JIJO', paidAmount: 3000 },
                    { id: 'p2', name: 'King', paidAmount: 0 },
                  ],
                  userShare: 1500,
                  userPaid: 3000,
                  userNet: 1500,
                  isOwner: true,
                  updatedAt: new Date().toISOString(),
                  hasVault: true,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url.includes('/api/cloud-bill?billId=bill-1')) {
          return new Response(
            JSON.stringify({ ok: true, bill: sampleIndividualBill }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url.includes('/api/cloud-bill')) {
          return new Response(
            JSON.stringify({ ok: true, bill: sampleIndividualBill }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      })
    )

    render(
      <BillStoreProvider>
        <DashboardShell />
      </BillStoreProvider>
    )

    // 1. In Overview mode: ONLY AllBillsSpotlightCard renders for the logged-in user
    await waitFor(() => {
      expect(screen.getByLabelText('All bills summary')).toBeInTheDocument()
    })

    // Totals across all bills: ₹33.02 share | ₹692.50 paid | +₹659.48 receive
    expect(screen.getByText('₹33.02')).toBeInTheDocument()
    expect(screen.getByText('₹692.50')).toBeInTheDocument()
    expect(screen.getAllByText('+₹659.48').length).toBeGreaterThan(0)

    // No bill names, no other users' perspectives, no Switch Profile, no Products/Adjustments/Breakdown
    expect(screen.queryByText('raw_text #99307')).not.toBeInTheDocument()
    expect(screen.queryByText('BMTC #12827')).not.toBeInTheDocument()
    expect(screen.queryByText('View as:')).not.toBeInTheDocument()
    expect(screen.queryByText('Switch Profile')).not.toBeInTheDocument()
    expect(screen.queryByText('King')).not.toBeInTheDocument()
    expect(screen.queryByText('Sindhu')).not.toBeInTheDocument()
    expect(screen.queryByText('Smeety')).not.toBeInTheDocument()
    expect(screen.queryByText(/Products & prices/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Adjustments \(Optional\)/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /Bill split summary breakdown/i })).not.toBeInTheDocument()

    // 2. Open My Bills modal -> Open Split on raw_text #99307 -> enters Individual Bill view
    fireEvent.click(screen.getByRole('button', { name: /My Bills \(2\)/i }))
    await waitFor(() => {
      expect(screen.getByText('raw_text #99307')).toBeInTheDocument()
    })
    const openButtons = screen.getAllByRole('button', { name: /Open Split/i })
    fireEvent.click(openButtons[0])

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Back to Overview/i })).toBeInTheDocument()
    })
    expect(screen.getAllByText(/Products & prices/i).length).toBeGreaterThan(0)
    expect(screen.getByRole('region', { name: /Bill split summary breakdown/i })).toBeInTheDocument()
    // Even in individual bill view, logged-in user cannot switch to other profiles
    expect(screen.queryByText('View as:')).not.toBeInTheDocument()
    expect(screen.queryByText('Switch Profile')).not.toBeInTheDocument()

    // 3. Back to Overview returns to Overview-only
    fireEvent.click(screen.getByRole('button', { name: /Back to Overview/i }))
    await waitFor(() => {
      expect(screen.getByLabelText('All bills summary')).toBeInTheDocument()
    })
    expect(screen.queryByText(/Products & prices/i)).not.toBeInTheDocument()
  })

  it('shows only the empty Products & prices state (2nd screenshot) when user has no non-empty bills', async () => {
    saveStoredUser({
      id: 'user-jibin-123',
      name: 'JIBIN JIJO',
      email: 'jibin@gmail.com',
      token: 'tok-123',
      createdAt: new Date().toISOString(),
    })

    const emptyActiveBill = createCleanBill('INR', 'JIBIN JIJO')

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        if (url.includes('/api/cloud-auth/me')) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              user: { id: 'user-jibin-123', name: 'JIBIN JIJO', email: 'jibin@gmail.com' },
              hasGoogle: true,
              hasGmail: true,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url.includes('/api/cloud-bill?action=list')) {
          return new Response(
            JSON.stringify({
              ok: true,
              bills: [
                {
                  id: emptyActiveBill.id,
                  name: 'My Group Split',
                  currency: 'INR',
                  billTotal: 0,
                  itemCount: 0,
                  peopleCount: 1,
                  participants: [{ id: 'p1', name: 'JIBIN JIJO', paidAmount: 0 }],
                  userShare: 0,
                  userPaid: 0,
                  userNet: 0,
                  isOwner: true,
                  updatedAt: new Date().toISOString(),
                  hasVault: false,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url.includes('/api/cloud-bill')) {
          return new Response(
            JSON.stringify({ ok: true, bill: emptyActiveBill }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      })
    )

    render(
      <BillStoreProvider>
        <DashboardShell />
      </BillStoreProvider>
    )

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /AI Receipt Scanner/i })).toBeInTheDocument()
    })

    expect(screen.queryByLabelText('All bills summary')).not.toBeInTheDocument()
  })
})
