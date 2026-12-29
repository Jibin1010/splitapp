'use client'

import * as React from 'react'
import {
  CheckCircle2,
  ChevronRight,
  FilePlus2,
  FolderKanban,
  Receipt,
  ShoppingBag,
  Sparkles,
} from 'lucide-react'
import type { CurrencyCode } from '@/types/split'
import { getStoredUser, type AuthUser } from '@/lib/auth'
import { formatMoney } from '@/lib/money'
import { useBillStore } from '@/lib/store'
import type { UserBillSummary } from '@/components/dashboard/bills-dialog'
import { PersonAvatar } from '@/components/ui/person-avatar'
import { SpotlightMetricsCards } from './spotlight-metrics-cards'

interface AllBillsSpotlightCardProps {
  onOpenBills: () => void
  onOpenVision?: () => void
  onNewSplit?: () => void
  onBillsStateChange?: (state: { loaded: boolean; hasBills: boolean }) => void
  refreshKey?: string
}

export function AllBillsSpotlightCard({
  onOpenBills,
  onOpenVision,
  onNewSplit,
  onBillsStateChange,
  refreshKey,
}: AllBillsSpotlightCardProps) {
  const { state } = useBillStore()
  const [bills, setBills] = React.useState<UserBillSummary[]>([])
  const [authUser, setAuthUser] = React.useState<AuthUser | null>(null)
  const [loaded, setLoaded] = React.useState(false)

  const fetchAllBills = React.useCallback(async () => {
    const user = getStoredUser()
    setAuthUser(user)
    if (!user) {
      setBills([])
      setLoaded(true)
      onBillsStateChange?.({ loaded: true, hasBills: false })
      return
    }

    try {
      const headers: Record<string, string> = {}
      if (user.token) headers['Authorization'] = `Bearer ${user.token}`
      if (user.id) headers['x-identity-id'] = user.id

      const res = await fetch('/api/cloud-bill?action=list', { headers })
      if (!res.ok) {
        setLoaded(true)
        onBillsStateChange?.({ loaded: true, hasBills: false })
        return
      }
      const data = await res.json().catch(() => null)
      if (data?.ok && Array.isArray(data.bills)) {
        setBills(data.bills)
        const hasNonEmpty = data.bills.some(
          (b: UserBillSummary) =>
            b.itemCount > 0 || b.billTotal > 0 || b.userPaid > 0 || b.userShare > 0
        )
        setLoaded(true)
        onBillsStateChange?.({ loaded: true, hasBills: hasNonEmpty })
      } else {
        setLoaded(true)
        onBillsStateChange?.({ loaded: true, hasBills: false })
      }
    } catch {
      setLoaded(true)
    }
  }, [onBillsStateChange])

  React.useEffect(() => {
    void fetchAllBills()
  }, [fetchAllBills, refreshKey])

  React.useEffect(() => {
    const onBillsChanged = () => {
      void fetchAllBills()
    }
    window.addEventListener('splitledger:bills-changed', onBillsChanged)
    window.addEventListener('splitledger:user-updated', onBillsChanged)
    return () => {
      window.removeEventListener('splitledger:bills-changed', onBillsChanged)
      window.removeEventListener('splitledger:user-updated', onBillsChanged)
    }
  }, [fetchAllBills])

  // Only show the aggregate card if the user has at least one bill with actual items/amounts
  const activeBills = React.useMemo(
    () =>
      bills.filter(
        (b) => b.itemCount > 0 || b.billTotal > 0 || b.userPaid > 0 || b.userShare > 0
      ),
    [bills]
  )

  if (!authUser || !loaded || activeBills.length === 0) {
    return null
  }

  const primaryCurrency: CurrencyCode =
    activeBills[0]?.currency || state.bill.currency || 'INR'

  const matchingBills = activeBills.filter((b) => b.currency === primaryCurrency)
  const billsToAggregate = matchingBills.length > 0 ? matchingBills : activeBills

  const totalShare = billsToAggregate.reduce((sum, b) => sum + (b.userShare || 0), 0)
  const totalPaid = billsToAggregate.reduce((sum, b) => sum + (b.userPaid || 0), 0)
  const totalNet = billsToAggregate.reduce(
    (sum, b) => sum + (b.userNet ?? (b.userPaid || 0) - (b.userShare || 0)),
    0
  )
  const totalBillVolume = billsToAggregate.reduce((sum, b) => sum + (b.billTotal || 0), 0)
  const totalItems = billsToAggregate.reduce((sum, b) => sum + (b.itemCount || 0), 0)
  const paidBillsCount = billsToAggregate.filter((b) => (b.userPaid || 0) > 0).length
  const sharePercentage = totalBillVolume > 0 ? (totalShare / totalBillVolume) * 100 : 0

  const unsettledCollect = billsToAggregate.filter((b) => b.userNet > 0)
  const unsettledOwe = billsToAggregate.filter((b) => b.userNet < 0)
  const totalCollectAmount = unsettledCollect.reduce((sum, b) => sum + b.userNet, 0)
  const totalOweAmount = unsettledOwe.reduce((sum, b) => sum + Math.abs(b.userNet), 0)

  return (
    <div
      aria-label="All bills summary"
      className="relative overflow-hidden rounded-[32px] border border-[#DCE7FA] bg-gradient-to-br from-[#FFFFFF] via-[#F8FAFD] to-[#EFF5FD] p-6 sm:p-7 shadow-[0_12px_40px_rgba(79,70,229,0.06),0_2px_8px_rgba(0,0,0,0.02)] space-y-5"
    >
      {/* Decorative 3D Pastel Floating Cards Illustration */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1 sm:top-2 right-40 sm:right-48 md:right-52 lg:right-56 select-none z-0"
      >
        <img
          src="/images/production/floating-cards.png"
          srcSet="/images/production/floating-cards.png 1x, /images/production/floating-cards@2x.png 2x"
          alt=""
          className="w-44 sm:w-48 md:w-[218px] h-auto object-contain"
        />
      </div>

      {/* Header Row — strictly for the logged-in individual (no other participants or bill names) */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="relative shrink-0">
            <PersonAvatar
              name={authUser.name}
              photo={authUser.photo ?? undefined}
              size="lg"
              className="ring-4 ring-white shadow-sm overflow-hidden"
            />
            <span
              className="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full bg-[#10B981] ring-2 ring-white"
              title="Active Profile"
            />
          </div>

          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900">
                Your Part — {authUser.name}
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#4F46E5] to-[#7C3AED] px-3 py-1 text-xs font-bold text-white shadow-2xs">
                <span>⚡</span>
                <span>Active Profile</span>
              </span>
              {totalPaid > 0 && (
                <span className="inline-flex items-center rounded-full border border-amber-400 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-700">
                  Head Payer
                </span>
              )}
            </div>
            <p className="text-xs text-[#64748B] font-medium mt-0.5">
              Personal overview across {billsToAggregate.length} {billsToAggregate.length === 1 ? 'bill' : 'bills'} · Private to you
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenBills}
          className="inline-flex items-center gap-2 rounded-full border border-slate-200/90 bg-white/95 px-4 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-white hover:text-slate-900 transition-all cursor-pointer"
        >
          <FolderKanban className="size-3.5 text-[#4F46E5]" />
          <span>My Bills ({bills.length})</span>
        </button>
      </div>

      {/* Three Metric Cards: Your Share, You Paid, You Receive / You Owe */}
      <SpotlightMetricsCards
        share={totalShare}
        paid={totalPaid}
        net={totalNet}
        currency={primaryCurrency}
        sharePercentage={sharePercentage}
        itemsCount={totalItems}
        shareSubtitle={`${sharePercentage.toFixed(1)}% across ${billsToAggregate.length} ${billsToAggregate.length === 1 ? 'bill' : 'bills'}`}
        paidSubtitle={
          totalPaid > 0
            ? `Fronted across ${paidBillsCount} ${paidBillsCount === 1 ? 'bill' : 'bills'}`
            : 'No payments fronted'
        }
        netSubtitle={
          totalNet < 0
            ? `To pay across ${unsettledOwe.length} ${unsettledOwe.length === 1 ? 'bill' : 'bills'}`
            : totalNet > 0
              ? `To collect across ${unsettledCollect.length} ${unsettledCollect.length === 1 ? 'bill' : 'bills'}`
              : 'All bills settled'
        }
      />

      {/* Overall Personal Settlement Flow (no bill names or other users' details) */}
      {unsettledOwe.length === 0 && unsettledCollect.length === 0 ? (
        <div className="flex items-center justify-between rounded-[22px] border border-[#EDE9FE] bg-[#F6F4FF] px-6 py-4 shadow-2xs">
          <div className="flex items-center gap-3">
            <div className="flex size-11 items-center justify-center rounded-[16px] bg-[#EDE9FE] text-[#7C3AED] shadow-2xs">
              <CheckCircle2 className="size-5 stroke-[2.2]" />
            </div>
            <div>
              <span className="block text-[10px] font-extrabold uppercase tracking-wider text-[#64748B]">
                Your Personal Settlement Flow
              </span>
              <span className="font-bold text-slate-800 text-[15px]">
                All settled · No payments due
              </span>
            </div>
          </div>
          <span className="rounded-xl bg-[#D1FAE5] px-4 py-1.5 text-xs font-black text-[#059669]">
            Settled ✓
          </span>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {unsettledOwe.length > 0 && (
            <button
              type="button"
              onClick={onOpenBills}
              className="w-full text-left rounded-[22px] border border-[#EDE9FE] bg-[#F6F4FF] hover:bg-[#EFEAFE] px-5 sm:px-6 py-3.5 flex items-center justify-between gap-4 shadow-2xs transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 shrink-0 min-w-0">
                <div className="flex size-11 items-center justify-center rounded-[16px] bg-[#EDE9FE] text-[#7C3AED] shadow-2xs">
                  <Receipt className="size-5 stroke-[2.2]" />
                </div>
                <div className="min-w-0">
                  <span className="block text-[10px] font-extrabold uppercase tracking-wider text-[#64748B]">
                    Your Personal Settlement Flow
                  </span>
                  <span className="text-[15px] font-bold text-slate-800 block">
                    Total you owe across{' '}
                    <span className="font-black text-[#7C3AED]">
                      {unsettledOwe.length} {unsettledOwe.length === 1 ? 'bill' : 'bills'}
                    </span>
                  </span>
                </div>
              </div>

              <div className="relative flex-1 mx-4 hidden sm:flex items-center">
                <div className="w-full border-b-2 border-dotted border-[#C4B5FD]" />
                <ChevronRight className="size-4 text-[#A78BFA] -ml-1 stroke-[2.5]" />
              </div>

              <div className="shrink-0 rounded-2xl bg-[#EDE9FE] px-6 py-2.5 shadow-2xs flex items-center justify-center">
                <span className="font-black tabular-nums text-[#6D28D9] text-base sm:text-lg tracking-tight">
                  {formatMoney(totalOweAmount, primaryCurrency)}
                </span>
              </div>
            </button>
          )}

          {unsettledCollect.length > 0 && (
            <button
              type="button"
              onClick={onOpenBills}
              className="w-full text-left rounded-[22px] border border-[#A7F3D0]/60 bg-[#F0FDF4] hover:bg-[#E4FAEC] px-5 sm:px-6 py-3.5 flex items-center justify-between gap-4 shadow-2xs transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 shrink-0 min-w-0">
                <div className="flex size-11 items-center justify-center rounded-[16px] bg-[#D1FAE5] text-[#059669] shadow-2xs">
                  <Receipt className="size-5 stroke-[2.2]" />
                </div>
                <div className="min-w-0">
                  <span className="block text-[10px] font-extrabold uppercase tracking-wider text-[#64748B]">
                    Your Personal Settlement Flow
                  </span>
                  <span className="text-[15px] font-bold text-slate-800 block">
                    Total you receive across{' '}
                    <span className="font-black text-[#059669]">
                      {unsettledCollect.length} {unsettledCollect.length === 1 ? 'bill' : 'bills'}
                    </span>
                  </span>
                </div>
              </div>

              <div className="relative flex-1 mx-4 hidden sm:flex items-center">
                <div className="w-full border-b-2 border-dotted border-[#A7F3D0]" />
                <ChevronRight className="size-4 text-[#34D399] -ml-1 stroke-[2.5]" />
              </div>

              <div className="shrink-0 rounded-2xl bg-[#D1FAE5] px-6 py-2.5 shadow-2xs flex items-center justify-center">
                <span className="font-black tabular-nums text-[#059669] text-base sm:text-lg tracking-tight">
                  +{formatMoney(totalCollectAmount, primaryCurrency)}
                </span>
              </div>
            </button>
          )}
        </div>
      )}

      {/* Footer Info */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-[#64748B]">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-xl bg-indigo-50/90 border border-indigo-100 text-[#6366F1] shadow-2xs">
            <ShoppingBag className="size-4 stroke-[2.2]" />
          </div>
          <span className="text-xs font-medium text-[#64748B]">
            Calculated across{' '}
            <strong className="font-black text-slate-900">
              {billsToAggregate.length} {billsToAggregate.length === 1 ? 'bill' : 'bills'}
            </strong>{' '}
            ({totalItems} {totalItems === 1 ? 'product' : 'products'})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenVision && (
            <button
              type="button"
              onClick={onOpenVision}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200/80 bg-white px-3.5 py-2 font-bold text-[#4F46E5] hover:bg-indigo-50/70 shadow-2xs transition-colors cursor-pointer"
            >
              <Sparkles className="size-3.5" />
              <span>AI Scan</span>
            </button>
          )}
          {onNewSplit && (
            <button
              type="button"
              onClick={onNewSplit}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-bold text-slate-700 hover:bg-slate-50 shadow-2xs transition-colors cursor-pointer"
            >
              <FilePlus2 className="size-3.5" />
              <span>New Split</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenBills}
            className="inline-flex items-center gap-2 rounded-xl bg-[#EEF2FF] hover:bg-[#E0E7FF] border border-[#E0E7FF] px-4 py-2 font-bold text-[#4F46E5] shadow-2xs transition-colors cursor-pointer"
          >
            <FolderKanban className="size-3.5 stroke-[2.4]" />
            <span>View all bills &amp; splits</span>
          </button>
        </div>
      </div>
    </div>
  )
}
