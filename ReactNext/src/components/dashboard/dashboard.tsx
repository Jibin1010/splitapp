'use client'

import * as React from 'react'
import { ArrowLeft, FolderKanban, Receipt } from 'lucide-react'
import { BillStoreProvider, useBillStore } from '@/lib/store'
import { getStoredUser, getUnifiedProfile, saveStoredUser } from '@/lib/auth'
import { PageHeader } from '@/components/layout/page-header'
import { Sidebar } from '@/components/layout/sidebar'
import { HistoryDialog } from '@/components/dashboard/history-dialog'
import { ImageVisionDialog } from '@/components/dashboard/image-vision-dialog'
import { SettlementPreview } from '@/components/dashboard/settlement-preview'
import { SettingsDialog } from '@/components/dashboard/settings-dialog'
import { SummaryCards } from '@/components/dashboard/summary-cards'
import { ProductsTable } from '@/components/dashboard/products-table'
import { BillSplitBreakdown } from '@/components/dashboard/bill-split-breakdown'
import { UserPerspectiveBar, PersonalSpotlightCard } from '@/components/dashboard/user-perspective-bar'
import { AllBillsSpotlightCard } from '@/components/dashboard/perspective/all-bills-spotlight-card'
import { UserSwitcherDialog } from '@/components/dashboard/user-switcher-dialog'
import { BillsDialog } from '@/components/dashboard/bills-dialog'
import { VerificationGate } from '@/components/auth/verification-gate'

/**
 * The whole user journey lives on one dashboard:
 * - Overview mode (for logged-in users): clean portfolio card across all bills
 *   (or empty state if no bills exist yet).
 * - Individual Bill mode: full products table, breakdown, and settlement mapping.
 */
export function Dashboard() {
  return (
    <BillStoreProvider>
      <DashboardShell />
    </BillStoreProvider>
  )
}

export function DashboardShell() {
  const { state, startNewBill } = useBillStore()
  const hasProducts = state.bill.items.length > 0

  const [isAuthenticated, setIsAuthenticated] = React.useState(false)
  const [viewMode, setViewMode] = React.useState<'overview' | 'bill'>('bill')
  const [billsState, setBillsState] = React.useState<{ loaded: boolean; hasBills: boolean }>({
    loaded: false,
    hasBills: false,
  })

  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [visionOpen, setVisionOpen] = React.useState(false)
  const [switcherOpen, setSwitcherOpen] = React.useState(false)
  const [billsOpen, setBillsOpen] = React.useState(false)

  React.useEffect(() => {
    const syncAuth = () => {
      const user = getStoredUser()
      const authed = Boolean(user)
      setIsAuthenticated(authed)
      if (authed) {
        setViewMode((prev) => (prev === 'bill' ? 'overview' : prev))
      } else {
        setViewMode('bill')
      }
    }
    const initialAuthed = Boolean(getStoredUser())
    setIsAuthenticated(initialAuthed)
    if (initialAuthed) {
      setViewMode('overview')
    } else if (process.env.NODE_ENV !== 'test') {
      // Fallback: if session cookie exists even without localStorage user, hydrate it
      void getUnifiedProfile().then((res) => {
        if (res.authenticated && res.user?.id) {
          saveStoredUser({
            id: res.user.id,
            name: res.user.displayName || res.user.name || 'User',
            email: res.user.email || '',
            photo: res.user.avatarUrl || null,
            phone: res.phone || null,
            hasGoogle: res.hasGoogle,
            hasGmail: res.hasGmail,
            hasTelegram: res.hasTelegram,
            createdAt: new Date().toISOString(),
          })
          setIsAuthenticated(true)
          setViewMode('overview')
        }
      })
    }

    const onOpenBillView = () => setViewMode('bill')
    window.addEventListener('splitledger:user-updated', syncAuth)
    window.addEventListener('splitledger:open-bill-view', onOpenBillView)
    return () => {
      window.removeEventListener('splitledger:user-updated', syncAuth)
      window.removeEventListener('splitledger:open-bill-view', onOpenBillView)
    }
  }, [])

  const openHistory = () => setHistoryOpen(true)
  const openSettings = () => setSettingsOpen(true)
  const openVision = () => setVisionOpen(true)
  const openSwitcher = () => setSwitcherOpen(true)
  const openBills = () => setBillsOpen(true)
  const enterOverview = () => setViewMode('overview')
  const enterBillView = () => setViewMode('bill')
  const handleStartNewSplit = () => {
    startNewBill()
    setViewMode('bill')
  }

  const isOverviewMode = isAuthenticated && viewMode === 'overview'

  return (
    <div id="top" className="print-reset min-h-screen lg:pl-64">
      <Sidebar
        activeNav={isOverviewMode ? 'overview' : 'bill'}
        onSelectOverview={enterOverview}
        onEnterBillView={enterBillView}
        onOpenHistory={openHistory}
        onOpenSettings={openSettings}
        onOpenVision={openVision}
        onOpenBills={openBills}
      />
      <PageHeader
        isOverviewMode={isOverviewMode}
        onSelectOverview={enterOverview}
        onEnterBillView={enterBillView}
        onOpenHistory={openHistory}
        onOpenSettings={openSettings}
        onOpenVision={openVision}
        onOpenUserSwitcher={openSwitcher}
        onOpenBills={openBills}
      />

      <main className="relative z-10 mx-auto w-full max-w-7xl space-y-4 p-4 sm:space-y-6 sm:p-6">
        {isOverviewMode ? (
          <>
            <AllBillsSpotlightCard
              onOpenBills={openBills}
              onOpenVision={openVision}
              onNewSplit={handleStartNewSplit}
              onBillsStateChange={setBillsState}
              refreshKey={`${billsOpen}-${state.bill.updatedAt}`}
            />
            {billsState.loaded && !billsState.hasBills && (
              <ProductsTable onOpenVision={openVision} />
            )}
          </>
        ) : (
          <>
            {isAuthenticated && (
              <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white/90 px-4 py-2.5 shadow-2xs">
                <button
                  type="button"
                  onClick={enterOverview}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 hover:text-slate-900 shadow-2xs transition-colors cursor-pointer"
                >
                  <ArrowLeft className="size-3.5" />
                  <span>Back to Overview</span>
                </button>

                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Receipt className="size-3.5 text-indigo-500" />
                  <span>
                    Individual bill:{' '}
                    <strong className="font-bold text-slate-800">
                      {state.bill.name || 'Shared Bill'}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={openBills}
                    className="ml-1 inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100 transition-colors cursor-pointer"
                  >
                    <FolderKanban className="size-3" />
                    <span>Switch Bill</span>
                  </button>
                </div>
              </div>
            )}

            <UserPerspectiveBar onOpenSwitcher={openSwitcher} />
            {hasProducts && <PersonalSpotlightCard onOpenSwitcher={openSwitcher} />}
            {hasProducts && <SummaryCards />}
            <ProductsTable onOpenVision={openVision} />
            {hasProducts && (
              <>
                <BillSplitBreakdown />
                <SettlementPreview />
              </>
            )}
          </>
        )}
      </main>

      {/* Decorative Botanical Beautifier — Lower Left */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed bottom-0 left-0 lg:left-64 z-0 select-none overflow-hidden w-56 sm:w-72 md:w-80 lg:w-96 opacity-65 transition-opacity"
      >
        <img
          src="/images/production/beautifier-left.png"
          alt=""
          className="w-full h-auto object-contain translate-y-4 sm:translate-y-8 drop-shadow-sm"
        />
      </div>

      {/* Decorative Botanical Beautifier — Lower Right */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed bottom-0 right-0 z-0 select-none overflow-hidden w-60 sm:w-80 md:w-96 lg:w-[420px] opacity-65 transition-opacity"
      >
        <img
          src="/images/production/beautifier-right.png"
          alt=""
          className="w-full h-auto object-contain translate-y-4 sm:translate-y-8 drop-shadow-sm"
        />
      </div>

      <HistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} onBillOpened={enterBillView} />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <ImageVisionDialog open={visionOpen} onOpenChange={setVisionOpen} />
      <UserSwitcherDialog open={switcherOpen} onOpenChange={setSwitcherOpen} />
      <BillsDialog open={billsOpen} onOpenChange={setBillsOpen} onBillOpened={enterBillView} />
      <VerificationGate />
    </div>
  )
}
