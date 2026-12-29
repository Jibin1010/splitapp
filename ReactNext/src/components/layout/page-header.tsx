'use client'

import * as React from 'react'
import Link from 'next/link'
import { Save, Sparkles } from 'lucide-react'
import { useBillStore } from '@/lib/store'
import { Button } from '@/components/ui/button'
import { PersonAvatar } from '@/components/ui/person-avatar'
import { MobileNav } from '@/components/layout/sidebar'
import { NewSplitButton } from '@/components/layout/new-split-button'
import { formatTimestamp } from '@/lib/utils'

/**
 * Page header: bill title (inline editable), tagline, New Split and Save Draft.
 * The title falls back to “Shared Bill” until the user names the expense.
 */
export function PageHeader({
  isOverviewMode = false,
  onSelectOverview,
  onEnterBillView,
  onOpenHistory,
  onOpenSettings,
  onOpenVision,
  onOpenUserSwitcher,
  onOpenBills,
}: {
  isOverviewMode?: boolean
  onSelectOverview?: () => void
  onEnterBillView?: () => void
  onOpenHistory: () => void
  onOpenSettings: () => void
  onOpenVision?: () => void
  onOpenUserSwitcher?: () => void
  onOpenBills?: () => void
}) {
  const { state, dispatch, saveNamedDraft, draftSavedAt, activePerson } = useBillStore()
  const bill = state.bill

  const savedHint = state.savedAt
    ? `Saved to History · ${formatTimestamp(state.savedAt)}`
    : draftSavedAt
      ? `Autosaved locally · ${formatTimestamp(draftSavedAt)}`
      : 'Autosaves to this browser as you edit'

  return (
    <header className="no-print sticky top-0 z-30 border-b border-border/80 bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3.5 sm:px-6">
        <MobileNav
          activeNav={isOverviewMode ? 'overview' : 'bill'}
          onSelectOverview={onSelectOverview}
          onEnterBillView={onEnterBillView}
          onOpenHistory={onOpenHistory}
          onOpenSettings={onOpenSettings}
          onOpenVision={onOpenVision}
          onOpenBills={onOpenBills}
        />

        {activePerson && (
          <Link
            href="/profile"
            aria-label="Open profile"
            className="flex items-center gap-2 text-left shrink-0 rounded-full pr-2.5 py-0.5 transition-colors hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/40 cursor-pointer"
          >
            <PersonAvatar name={activePerson.name} photo={activePerson.photo} size="sm" />
            <div className="hidden sm:block text-left leading-tight">
              <div className="font-bold text-xs text-foreground">
                Hi, {activePerson.name}!
              </div>
              <span className="text-[10px] text-muted-foreground">
                {(activePerson.paidAmount || 0) > 0 ? 'Head Payer' : 'Participant'}
              </span>
            </div>
          </Link>
        )}

        <div className="min-w-0 flex-1">
          {isOverviewMode ? (
            <>
              <h1 className="truncate px-1.5 py-0.5 text-lg font-extrabold tracking-tight text-foreground sm:text-2xl">
                Overview
              </h1>
              <p className="px-1.5 text-xs font-medium text-muted-foreground">
                Your combined share, payments, and settlements across all bills
              </p>
            </>
          ) : (
            <>
              <label htmlFor="bill-name" className="sr-only">
                Bill name
              </label>
              <input
                id="bill-name"
                value={bill.name}
                onChange={(event) => dispatch({ type: 'SET_BILL_NAME', name: event.target.value.slice(0, 200) })}
                placeholder="Shared Bill"
                aria-label="Bill name"
                className="w-full max-w-md truncate rounded-xl border border-transparent bg-transparent px-1.5 py-0.5 text-lg font-extrabold tracking-tight text-foreground outline-none transition-colors placeholder:text-muted-foreground/50 hover:border-border focus:border-zinc-300 focus:bg-card sm:text-2xl"
              />
              <p className="px-1.5 text-xs font-medium text-muted-foreground">
                {bill.date || bill.invoiceNumber ? (
                  <span className="flex items-center gap-2">
                    {bill.date && <span>📅 {bill.date}</span>}
                    {bill.invoiceNumber && <span>#{bill.invoiceNumber}</span>}
                    <span>· {bill.people.length} people</span>
                  </span>
                ) : (
                  'Add items, assign people, split fairly'
                )}
              </p>
            </>
          )}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <div className="hidden flex-col items-end sm:flex" aria-live="polite">
            <span className="text-[11px] font-medium leading-tight text-muted-foreground">{savedHint}</span>
          </div>
          {onOpenVision && (
            <Button
              variant="outline"
              onClick={onOpenVision}
              className="hidden sm:inline-flex gap-1.5 border-zinc-200 bg-white/90 text-zinc-900 hover:bg-zinc-100"
            >
              <Sparkles aria-hidden className="size-4 text-amber-500" />
              AI Scan
            </Button>
          )}
          <Button variant="outline" onClick={saveNamedDraft} className="gap-1.5">
            <Save aria-hidden />
            Save Draft
          </Button>
          <NewSplitButton />
        </div>
      </div>
    </header>
  )
}
