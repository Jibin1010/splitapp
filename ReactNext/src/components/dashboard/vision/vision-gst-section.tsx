'use client'

import * as React from 'react'
import {
  Package,
  Receipt,
  Calendar,
  CheckCircle2,
  AlertCircle,
  Percent,
  Check,
  Users,
  PieChart,
  SlidersHorizontal,
} from 'lucide-react'
import { PersonAvatar } from '@/components/ui/person-avatar'
import { PastelPercentStepper } from '@/components/ui/pastel-percent-stepper'
import { formatMoney } from '@/lib/money'
import { cn } from '@/lib/utils'
import type { DialogPerson, EditableDetectedItem } from './vision-types'

interface VisionGstSectionProps {
  itemsList: EditableDetectedItem[]
  dialogPeople: DialogPerson[]
  computedTotalPaise: number
  customGstRupees: number
  setCustomGstRupees: (val: number) => void
  applyTax: boolean
  setApplyTax: (apply: boolean) => void
  gstSplitMode: 'equal' | 'proportional' | 'custom'
  setGstSplitMode: (mode: 'equal' | 'proportional' | 'custom') => void
  personGstShares: Record<string, number>
  setPersonGstShares: React.Dispatch<React.SetStateAction<Record<string, number>>>
}

export function computeProportionalGstShares(
  items: EditableDetectedItem[],
  people: DialogPerson[]
): Record<string, number> {
  const count = people.length
  if (count === 0) return {}

  const personTotals: Record<string, number> = {}
  people.forEach((p) => {
    personTotals[p.id] = 0
  })

  let totalAssignedSpend = 0
  items.forEach((item) => {
    const assigned = item.assignedParticipantIds || []
    if (assigned.length > 0) {
      const share = item.totalPaise / assigned.length
      assigned.forEach((pid) => {
        if (personTotals[pid] !== undefined) {
          personTotals[pid] += share
          totalAssignedSpend += share
        }
      })
    }
  })

  const shares: Record<string, number> = {}

  if (totalAssignedSpend > 0) {
    let sumPercent = 0
    people.forEach((p, idx) => {
      if (idx === count - 1) {
        shares[p.id] = Math.max(0, Math.round((100 - sumPercent) * 10) / 10)
      } else {
        const pct = Math.round((personTotals[p.id] / totalAssignedSpend) * 1000) / 10
        shares[p.id] = pct
        sumPercent += pct
      }
    })
  } else {
    const equalShare = Math.round((100 / count) * 10) / 10
    let running = 0
    people.forEach((p, idx) => {
      if (idx === count - 1) {
        shares[p.id] = Math.max(0, Math.round((100 - running) * 10) / 10)
      } else {
        shares[p.id] = equalShare
        running += equalShare
      }
    })
  }

  return shares
}

export function computeEqualGstShares(people: DialogPerson[]): Record<string, number> {
  const count = people.length
  if (count === 0) return {}
  const shares: Record<string, number> = {}
  const equalShare = Math.round((100 / count) * 10) / 10
  let running = 0
  people.forEach((p, idx) => {
    if (idx === count - 1) {
      shares[p.id] = Math.max(0, Math.round((100 - running) * 10) / 10)
    } else {
      shares[p.id] = equalShare
      running += equalShare
    }
  })
  return shares
}

export function VisionGstSection({
  itemsList,
  dialogPeople,
  computedTotalPaise,
  customGstRupees,
  setCustomGstRupees,
  applyTax,
  setApplyTax,
  gstSplitMode,
  setGstSplitMode,
  personGstShares,
  setPersonGstShares,
}: VisionGstSectionProps) {
  // Automatically calculate default proportional shares even before pressing any button,
  // and whenever items, quantities, prices, or participant assignments change!
  React.useEffect(() => {
    if (dialogPeople.length === 0) return

    if (gstSplitMode === 'proportional') {
      const propShares = computeProportionalGstShares(itemsList, dialogPeople)
      setPersonGstShares(propShares)
    } else if (gstSplitMode === 'equal') {
      const eqShares = computeEqualGstShares(dialogPeople)
      setPersonGstShares(eqShares)
    }
  }, [itemsList, dialogPeople, gstSplitMode])

  const handleProportionalGstSplit = () => {
    setGstSplitMode('proportional')
    const propShares = computeProportionalGstShares(itemsList, dialogPeople)
    setPersonGstShares(propShares)
  }

  const handleEqualGstSplit = () => {
    setGstSplitMode('equal')
    const eqShares = computeEqualGstShares(dialogPeople)
    setPersonGstShares(eqShares)
  }

  const handleCustomGstSplit = () => {
    setGstSplitMode('custom')
    const zeroShares: Record<string, number> = {}
    dialogPeople.forEach((p) => {
      zeroShares[p.id] = 0
    })
    setPersonGstShares(zeroShares)
  }

  const totalGstPercent = Object.values(personGstShares).reduce(
    (sum, val) => sum + (Number(val) || 0),
    0
  )

  return (
    <div className="space-y-3">
      {/* 3 Summary Metric Cards Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
        <div className="flex items-center justify-between rounded-xl border border-blue-100 bg-blue-50/70 p-3 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600">
              <Package className="size-4" />
            </div>
            <div>
              <p className="text-[11px] font-bold text-slate-900">Products Subtotal</p>
              <p className="text-[10px] text-slate-500 font-normal">
                {itemsList.reduce((acc, i) => acc + (i.quantity || 0), 0)} items
              </p>
            </div>
          </div>
          <p className="text-base font-extrabold text-slate-900 font-mono">
            {formatMoney(computedTotalPaise, 'INR')}
          </p>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-emerald-100 bg-emerald-50/70 p-3 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-emerald-600/10 text-emerald-600">
              <Receipt className="size-4" />
            </div>
            <div>
              <p className="text-[11px] font-bold text-slate-900">GST (5.0%)</p>
            </div>
          </div>
          <p className="text-base font-extrabold text-emerald-600 font-mono">
            ₹{customGstRupees.toFixed(2)}
          </p>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-purple-100 bg-purple-50/70 p-3 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-purple-600/10 text-purple-600">
              <Calendar className="size-4" />
            </div>
            <div>
              <p className="text-[11px] font-bold text-slate-900">Total (Incl. GST)</p>
            </div>
          </div>
          <p className="text-base font-extrabold text-purple-600 font-mono">
            {formatMoney(computedTotalPaise + Math.round(customGstRupees * 100), 'INR')}
          </p>
        </div>
      </div>

      {/* STEP 3: GST / TAX PERCENTAGE ALLOCATION (Matching Pastel GST Percentage Split UI.png) */}
      <div className="rounded-3xl border border-slate-200/90 bg-white p-5 space-y-4 shadow-sm">
        {/* Header Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-2xl bg-[#352efb] text-white shadow-md shadow-indigo-500/25 shrink-0">
              <Percent className="size-5" strokeWidth={2.75} />
            </span>
            <div>
              <h4 className="text-sm sm:text-base font-extrabold text-slate-900 tracking-tight">
                GST / Tax Split by Percentage
              </h4>
              <p className="text-xs text-slate-500 font-normal mt-0.5">
                Assign how GST should be split among participants.
              </p>
            </div>
          </div>

          <div
            onClick={() => setApplyTax(!applyTax)}
            className="flex items-center gap-2.5 rounded-2xl bg-[#F0F3FE] px-3.5 py-2 border border-indigo-100/60 cursor-pointer select-none transition-all hover:bg-indigo-50/80 active:scale-98 shadow-2xs"
            role="checkbox"
            aria-checked={applyTax}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault()
                setApplyTax(!applyTax)
              }
            }}
          >
            <div
              className={cn(
                'size-5 rounded-lg flex items-center justify-center transition-all',
                applyTax
                  ? 'bg-[#09090B] text-white shadow-xs'
                  : 'border-2 border-slate-300 bg-white'
              )}
            >
              {applyTax && <Check className="size-3.5 text-white stroke-[3.2]" />}
            </div>
            <span className="text-xs font-bold text-slate-900 select-none">
              Apply GST to Bill
            </span>
          </div>
        </div>

        {applyTax ? (
          <div className="space-y-4">
            {/* Toolbar Strip: Total GST Amount + Split Modes */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#F0F3FE] p-2.5 px-3 border border-indigo-100/60 shadow-2xs">
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-bold text-slate-700 whitespace-nowrap">
                  Total GST Amount
                </span>
                <div className="relative flex items-center bg-white rounded-xl border border-slate-200/90 shadow-2xs px-3 py-1.5">
                  <span className="text-xs font-bold text-slate-500 mr-2 select-none">₹</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={customGstRupees.toFixed(2)}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) =>
                      setCustomGstRupees(
                        parseFloat(e.target.value.replace(/[^0-9.]/g, '')) || 0
                      )
                    }
                    className="w-20 bg-transparent text-right font-black text-xs sm:text-sm font-mono tracking-tight text-slate-900 outline-none p-0"
                  />
                </div>
                <div className="hidden sm:block h-6 w-px bg-slate-300/60 mx-1" />
              </div>

              {dialogPeople.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleProportionalGstSplit}
                    className={cn(
                      'flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-all cursor-pointer shadow-2xs',
                      gstSplitMode === 'proportional'
                        ? 'bg-[#352efb] text-white shadow-md shadow-indigo-500/25 ring-1 ring-indigo-600'
                        : 'bg-white border border-slate-200/90 text-slate-700 hover:bg-slate-50'
                    )}
                  >
                    <PieChart className="size-3.5" />
                    <span>Proportional to Spend (Default)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleEqualGstSplit}
                    className={cn(
                      'flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all cursor-pointer shadow-2xs',
                      gstSplitMode === 'equal'
                        ? 'bg-[#352efb] text-white shadow-md shadow-indigo-500/25 ring-1 ring-indigo-600'
                        : 'bg-white border border-slate-200/90 text-slate-700 hover:bg-slate-50'
                    )}
                  >
                    <svg
                      className="size-3.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    >
                      <circle cx="12" cy="12" r="9.5" />
                      <line x1="8" y1="9.5" x2="16" y2="9.5" />
                      <line x1="8" y1="14.5" x2="16" y2="14.5" />
                    </svg>
                    <span>Equal %</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCustomGstSplit}
                    className={cn(
                      'flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all cursor-pointer shadow-2xs',
                      gstSplitMode === 'custom'
                        ? 'bg-[#352efb] text-white shadow-md shadow-indigo-500/25 ring-1 ring-indigo-600'
                        : 'bg-white border border-slate-200/90 text-slate-700 hover:bg-slate-50'
                    )}
                  >
                    <SlidersHorizontal className="size-3.5" />
                    <span>Custom %</span>
                  </button>
                </div>
              )}
            </div>

            {/* Per-person GST percentage distribution cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {dialogPeople.map((person) => {
                const percent = personGstShares[person.id] ?? 0
                const personGstRupees = (customGstRupees * percent) / 100

                return (
                  <div
                    key={person.id}
                    className="rounded-2xl border border-[#DCE4EE] bg-white p-3.5 shadow-2xs space-y-3 transition-all hover:border-slate-300"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <PersonAvatar name={person.name} photo={person.photo} size="sm" />
                      <span className="truncate font-extrabold text-xs text-slate-900 tracking-wide uppercase">
                        {person.name}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <PastelPercentStepper
                        value={percent}
                        variant="pastel-violet"
                        onChange={(val) => {
                          setPersonGstShares((prev) => ({ ...prev, [person.id]: val }))
                          setGstSplitMode('custom')
                        }}
                      />
                      <div className="h-7 w-px bg-slate-200/80 mx-1 shrink-0" />
                      <div className="text-right shrink-0">
                        <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                          GST Share
                        </span>
                        <span className="font-extrabold tabular-nums text-slate-900 font-mono text-sm block tracking-tight">
                          ₹ {personGstRupees.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Bottom Summary Strip (Participant count + Balanced / Unbalanced Pill) */}
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#F0F3FE] px-4 py-2.5 border border-indigo-100/60 shadow-2xs">
              <div className="flex items-center gap-2 text-xs font-bold text-[#352efb]">
                <Users className="size-4 text-[#352efb]" />
                <span className="text-slate-800">
                  {dialogPeople.length} Participant{dialogPeople.length > 1 ? 's' : ''}
                </span>
              </div>

              <div>
                {Math.round(totalGstPercent * 10) === 1000 ? (
                  <div className="flex items-center gap-1.5 rounded-full bg-[#D1FAE5] px-3.5 py-1 text-xs font-extrabold text-[#065F46] border border-emerald-300/80 shadow-2xs">
                    <CheckCircle2 className="size-4 text-[#059669]" />
                    <span>{totalGstPercent.toFixed(1)}% · Balanced</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 rounded-full bg-rose-50 px-3.5 py-1 text-xs font-extrabold text-rose-700 border border-rose-200 shadow-2xs">
                    <AlertCircle className="size-4 text-rose-600" />
                    <span>{totalGstPercent.toFixed(1)}% · Unbalanced</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
