import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bill } from '@/types/split'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dashboard, DashboardShell } from '@/components/dashboard/dashboard'
import { PeoplePanel } from '@/components/dashboard/people-panel'
import { ProductsTable } from '@/components/dashboard/products-table'
import { BillStoreProvider } from '@/lib/store'
import { calculateBill } from '@/lib/calculations'
import { saveDraft } from '@/lib/storage'
import { createSampleBill } from '@/lib/seed'

/**
 * UI interaction tests against the live dashboard (seeded with the sample
 * bill on first visit). The calculation endpoint is stubbed to behave like
 * the real backend: it computes the result from the bill the app posts.
 *
 * Note: the responsive layout renders both the desktop table and the mobile
 * stacked cards in the DOM, so several figures legitimately appear more than
 * once — queries use getAllBy* where that is expected.
 */

// A faithful test double of /api/calculate: run the real engine on the
// payload the browser posts, exactly like the server does.
function stubApi() {
  return vi.fn(async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { bill: Bill }
    const result = calculateBill(body.bill)
    return new Response(JSON.stringify({ ok: true, result }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })
}

beforeEach(() => {
  window.localStorage.clear()
  saveDraft(createSampleBill('INR'))
})

describe('dashboard', () => {
  it('renders the seeded sample bill with derived totals', async () => {
    render(<Dashboard />)

    await waitFor(() => {
      expect(screen.getByDisplayValue('Dinner')).toBeInTheDocument()
    })
    expect(screen.getAllByText('₹2,460.00').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Pizza').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Brownie').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Maya').length).toBeGreaterThan(0)
    expect(screen.getByText('Awaiting calculation')).toBeInTheDocument()
  })

  it('adding a product updates the bill total and unassigned value', async () => {
    const user = userEvent.setup()
    render(
      <BillStoreProvider>
        <DashboardShell />
      </BillStoreProvider>,
    )

    await waitFor(() => {
      expect(screen.getByDisplayValue('Dinner')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Add Product' }))

    const nameInputs = screen.getAllByLabelText('Product name')
    await user.type(nameInputs[nameInputs.length - 1], 'Juice')

    const priceInputs = await screen.findAllByLabelText('Unit price for Juice')
    await user.type(priceInputs[priceInputs.length - 1], '100')

    // Bill total ₹2,460.00 + ₹100.00 = ₹2,560.00 …
    expect(screen.getAllByText('₹2,560.00').length).toBeGreaterThan(0)
    // … and the new product is flagged as unassigned value in the summary card.
    expect(screen.getAllByText(/₹100\.00/).length).toBeGreaterThan(0)
  })

  it('changing a quantity recalculates all totals', async () => {
    const user = userEvent.setup()
    render(
      <BillStoreProvider>
        <DashboardShell />
      </BillStoreProvider>,
    )

    await waitFor(() => {
      expect(screen.getByDisplayValue('Dinner')).toBeInTheDocument()
    })

    const qtyInputs = screen.getAllByLabelText('Quantity for Pizza')
    await user.clear(qtyInputs[0])
    await user.type(qtyInputs[0], '3')

    // 3 × ₹450 = ₹1,350 for the row; bill total ₹2,460 → ₹2,910.
    expect(screen.getAllByText('₹1,350.00').length).toBeGreaterThan(0)
    expect(screen.getAllByText('₹2,910.00').length).toBeGreaterThan(0)
  })

  it('warns on duplicate person names and does not add them', async () => {
    const user = userEvent.setup()
    render(
      <BillStoreProvider>
        <PeoplePanel />
      </BillStoreProvider>,
    )

    await user.type(screen.getByLabelText(/New person name/i), 'maya')
    await user.click(screen.getByRole('button', { name: /^Add$/ }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/already in this bill/i)
    // “maya” duplicates “Maya” — no new participant row was added (Maya, Arjun, Neha, Ravi, Kiran).
    expect(screen.getAllByLabelText(/Amount paid by /i)).toHaveLength(5)
    expect(screen.queryByLabelText('Amount paid by maya')).not.toBeInTheDocument()
  })

  it('removing an assigned person requires confirmation', async () => {
    const user = userEvent.setup()
    render(
      <BillStoreProvider>
        <ProductsTable />
        <PeoplePanel />
      </BillStoreProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Remove Arjun' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Remove Arjun\?/i)).toBeInTheDocument()
    expect(within(dialog).getByText(/assigned to 2 products/i)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Remove person' }))

    // Arjun is gone; exactly four participant rows remain (Maya, Neha, Ravi, Kiran).
    await waitFor(() => {
      expect(screen.queryByText('Arjun')).not.toBeInTheDocument()
      expect(screen.getAllByLabelText(/Amount paid by /i)).toHaveLength(4)
    })
  })

  it('calculates the final split and shows settlement transfers', async () => {
    const user = userEvent.setup()
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    render(<Dashboard />)

    await waitFor(() => {
      expect(screen.getByDisplayValue('Dinner')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /Calculate final split/i }))

    // Sample data: Maya paid ₹2,460; Neha owes ₹700, Arjun ₹610, Ravi ₹290.
    await waitFor(() => expect(screen.getByText('3 transfers')).toBeInTheDocument())
    expect(screen.getAllByText('₹700.00').length).toBeGreaterThan(0)
    expect(screen.getAllByText('₹610.00').length).toBeGreaterThan(0)
    expect(screen.getAllByText('₹290.00').length).toBeGreaterThan(0)
    expect(screen.getByText('Calculated', { exact: true })).toBeInTheDocument()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('keeps all entered data when the calculation API fails', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down')
      }),
    )
    render(<Dashboard />)

    await waitFor(() => {
      expect(screen.getByDisplayValue('Dinner')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /Calculate final split/i }))

    const alerts = await screen.findAllByRole('alert')
    expect(alerts.some((a) => /could not reach the calculation service/i.test(a.textContent ?? ''))).toBe(true)

    // Nothing was lost.
    expect(screen.getAllByText('Pizza').length).toBeGreaterThan(0)
    expect(screen.getAllByText('₹2,460.00').length).toBeGreaterThan(0)
    vi.unstubAllGlobals()
  })

  it('blocks finalization on an invalid bill and reports the issues', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/calculate') && init?.body) {
        const body = JSON.parse(String(init.body)) as { bill: Bill }
        const result = calculateBill(body.bill)
        if (!result.valid) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: 'VALIDATION_ERROR',
                message: 'The bill cannot be finalized yet. Fix the issues below and calculate again.',
                issues: result.issues,
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(JSON.stringify({ ok: true, result }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<Dashboard />)

    await waitFor(() => {
      expect(screen.getByDisplayValue('Dinner')).toBeInTheDocument()
    })

    // Unassign Pizza via the Split Mode / Allocation dialog.
    const modeButtons = screen.getAllByLabelText(/Split mode for Pizza/i)
    await user.click(modeButtons[0])
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Clear' }))
    await user.click(within(dialog).getByRole('button', { name: /Save as unassigned/i }))

    await user.click(screen.getByRole('button', { name: /Calculate final split/i }))

    const alerts = await screen.findAllByRole('alert')
    const settlementAlert = alerts.find((a) => /the bill can’t be finalized yet/i.test(a.textContent ?? ''))
    expect(settlementAlert).toBeDefined()
    expect(settlementAlert).toHaveTextContent(/not assigned to anyone/i)

    // Data preserved after the failed calculation.
    expect(screen.getAllByDisplayValue('Pizza').length).toBeGreaterThan(0)
    vi.unstubAllGlobals()
  })

  it('renders products subtotal, GST & adjustments, and total including GST when adjustments exist', async () => {
    const user = userEvent.setup()
    render(
      <BillStoreProvider>
        <DashboardShell />
      </BillStoreProvider>,
    )

    await waitFor(() => {
      expect(screen.getByDisplayValue('Dinner')).toBeInTheDocument()
    })

    // Initially seeded bill has no adjustments; footer shows Total ₹2,460.00
    expect(screen.getAllByText('Total').length).toBeGreaterThan(0)

    // Add an adjustment
    await user.click(screen.getByRole('button', { name: /Add adjustment/i }))

    // Now breakdown includes Products Subtotal, GST, and Total
    expect(screen.getAllByText(/Products Subtotal/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/GST/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Total/i).length).toBeGreaterThan(0)
  })

  it('renders minimal bill breakdown with participants and financial strip', async () => {
    render(<Dashboard />)
    await waitFor(() => {
      expect(screen.getByDisplayValue('Dinner')).toBeInTheDocument()
    })
    expect(screen.getByRole('region', { name: /Bill split summary breakdown/i })).toBeInTheDocument()
    expect(screen.getByText(/Participant Breakdown \([0-9]+ people\)/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Copy Split Summary/i })).toBeInTheDocument()
  })

  it('renders multi-login perspective bar, personal spotlight card, and switches profiles', async () => {
    const user = userEvent.setup()
    render(
      <BillStoreProvider>
        <DashboardShell />
      </BillStoreProvider>,
    )

    // Wait for hydration
    await waitFor(() => {
      expect(screen.getByText('View as:')).toBeInTheDocument()
    })

    // Spotlight card renders with default active user (Maya as head payer)
    await waitFor(() => {
      expect(screen.getByText(/Your Part — Maya/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/Fronted payment for this group/i)).toBeInTheDocument()

    // Switch perspective to Arjun by clicking Arjun chip in perspective bar
    const arjunChips = screen.getAllByRole('button', { name: /Arjun/i })
    expect(arjunChips.length).toBeGreaterThan(0)
    await user.click(arjunChips[0])

    // Spotlight card now switches to Arjun
    await waitFor(() => {
      expect(screen.getByText(/Your Part — Arjun/i)).toBeInTheDocument()
    })
    expect(screen.getAllByText(/Your Share/i).length).toBeGreaterThan(0)
  })

  it('links Sidebar Profile and Header avatar to /profile and keeps Settings strictly preferences-only', async () => {
    const user = userEvent.setup()
    render(
      <BillStoreProvider>
        <DashboardShell />
      </BillStoreProvider>,
    )

    const profileLink = await screen.findByRole('link', { name: 'Profile' })
    expect(profileLink).toHaveAttribute('href', '/profile')

    const headerProfileLink = await screen.findByRole('link', { name: 'Open profile' })
    expect(headerProfileLink).toHaveAttribute('href', '/profile')

    expect(screen.queryByRole('button', { name: '5 Lakh Search' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Search Users/i })).not.toBeInTheDocument()

    // Opening Settings shows preferences only — zero Phone/Identity/Verification/Profile items
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const settingsDialog = await screen.findByRole('dialog')
    expect(within(settingsDialog).getByRole('heading', { name: 'Settings' })).toBeInTheDocument()
    expect(within(settingsDialog).getByLabelText('Currency')).toBeInTheDocument()
    expect(within(settingsDialog).getByText(/Privacy & Data Security/i)).toBeInTheDocument()
    expect(within(settingsDialog).getByText('Data Reset')).toBeInTheDocument()

    expect(within(settingsDialog).queryByText('Phone Number')).not.toBeInTheDocument()
    expect(within(settingsDialog).queryByText('Hardware SIM binding')).not.toBeInTheDocument()
    expect(within(settingsDialog).queryByText('Account Identity')).not.toBeInTheDocument()
    expect(within(settingsDialog).queryByText('Verification History')).not.toBeInTheDocument()
    expect(within(settingsDialog).queryByRole('button', { name: 'Connect Google' })).not.toBeInTheDocument()
    expect(within(settingsDialog).queryByRole('button', { name: 'Open Profile' })).not.toBeInTheDocument()
  })

  it('when bill has no items, shows Products & prices with Full HD Lottie clip and hides all downstream settlement & payer sections', async () => {
    // Clear storage and save an empty bill
    window.localStorage.clear()
    const emptyBill = {
      ...createSampleBill('INR'),
      items: [],
    }
    saveDraft(emptyBill)

    render(<Dashboard />)

    await waitFor(() => {
      expect(screen.getAllByText(/Products & prices/i).length).toBeGreaterThan(0)
    })

    // Animation video is rendered
    const anim = screen.getByLabelText('Products and prices animation')
    expect(anim).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /AI Receipt Scanner/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Add Product Manually/i })).toBeInTheDocument()

    // Downstream sections and adjustments that should NOT be visible when there are no products
    expect(screen.queryByText(/Adjustments \(Optional\)/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Who paid the bill\? \(Head payers\)/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Settlement Paused: Paid Amounts Unbalanced/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Settlement graph/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /Bill split summary breakdown/i })).not.toBeInTheDocument()
  })
})


