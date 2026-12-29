'use client'

import * as React from 'react'
import * as SelectPrimitive from '@radix-ui/react-select'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  DatabaseBackup,
  Info,
  Lock,
  Settings,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import type { CurrencyCode } from '@/types/split'
import { CURRENCY_META } from '@/lib/money'
import { useBillStore } from '@/lib/store'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'SplitLedger'

type SettingsTab = 'general' | 'privacy' | 'data' | 'about'

const NAV_ITEMS: Array<{
  id: SettingsTab
  label: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: 'general', label: 'General', icon: Database },
  { id: 'privacy', label: 'Privacy & Security', icon: ShieldCheck },
  { id: 'data', label: 'Data & Reset', icon: DatabaseBackup },
  { id: 'about', label: 'About', icon: Info },
]

function SettingsBotanicalTopRight() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 220 110"
      className="pointer-events-none absolute -top-2 right-0 w-44 sm:w-56 h-auto opacity-85 select-none"
      fill="none"
    >
      <ellipse cx="165" cy="18" rx="18" ry="8" transform="rotate(-24 165 18)" fill="#A7D7B8" fillOpacity="0.55" />
      <ellipse cx="195" cy="34" rx="22" ry="9" transform="rotate(14 195 34)" fill="#86C59E" fillOpacity="0.48" />
      <ellipse cx="136" cy="24" rx="14" ry="6.5" transform="rotate(-38 136 24)" fill="#BCE3C9" fillOpacity="0.55" />
      <ellipse cx="170" cy="48" rx="16" ry="7" transform="rotate(28 170 48)" fill="#9AD2AE" fillOpacity="0.45" />
      <ellipse cx="115" cy="10" rx="13" ry="6" transform="rotate(-12 115 10)" fill="#D2EEDD" fillOpacity="0.6" />
      <path d="M112 2C140 16 172 34 214 60" stroke="#7EB894" strokeOpacity="0.45" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

function SettingsBotanicalBottomLeft() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 150 180"
      className="pointer-events-none absolute -bottom-3 -left-3 w-32 sm:w-36 h-auto opacity-90 select-none"
      fill="none"
    >
      <circle cx="24" cy="170" r="38" fill="#E0F2FE" fillOpacity="0.55" />
      <path d="M18 172C26 134 38 92 48 54" stroke="#7AA98E" strokeOpacity="0.55" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M22 162C46 138 72 120 96 108" stroke="#8BBA9E" strokeOpacity="0.5" strokeWidth="1.6" strokeLinecap="round" />
      <ellipse cx="32" cy="128" rx="16" ry="7" transform="rotate(-55 32 128)" fill="#9ED3B0" fillOpacity="0.65" />
      <ellipse cx="64" cy="126" rx="18" ry="7.5" transform="rotate(-22 64 126)" fill="#BCE2C8" fillOpacity="0.7" />
      <ellipse cx="82" cy="112" rx="14" ry="6.5" transform="rotate(-12 82 112)" fill="#A8D9B9" fillOpacity="0.6" />
      <ellipse cx="48" cy="52" rx="6" ry="9" transform="rotate(14 48 52)" fill="#A78BFA" fillOpacity="0.65" />
      <ellipse cx="36" cy="68" rx="5.5" ry="8.5" transform="rotate(-20 36 68)" fill="#C4B5FD" fillOpacity="0.75" />
      <ellipse cx="56" cy="70" rx="5.5" ry="8.5" transform="rotate(30 56 70)" fill="#8B5CF6" fillOpacity="0.55" />
      <ellipse cx="34" cy="86" rx="5" ry="8" transform="rotate(-32 34 86)" fill="#DDD6FE" fillOpacity="0.85" />
    </svg>
  )
}

function PrivacySecurityCard({
  onClick,
  interactive = false,
}: {
  onClick?: () => void
  interactive?: boolean
}) {
  const content = (
    <>
      <div className="flex items-start gap-3.5 min-w-0">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#DCFCE7] border border-[#BBF7D0] text-[#10B981] shadow-2xs mt-0.5">
          <ShieldCheck className="size-5" aria-hidden />
        </div>
        <div className="min-w-0 text-left">
          <h4 className="text-sm font-extrabold text-slate-900 tracking-tight">
            Privacy &amp; Data Security
          </h4>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            {APP_NAME} enforces server-side 5NF data isolation. Your bills and expense groups belong strictly to your
            authenticated account and verified members added to your groups.
          </p>
        </div>
      </div>
      {interactive && (
        <ChevronRight className="size-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5" aria-hidden />
      )}
    </>
  )

  if (interactive && onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group w-full rounded-2xl border border-[#D1FAE5] bg-gradient-to-r from-[#F2FCF6] via-[#F7FDF9] to-white p-4 flex items-center justify-between gap-3 shadow-2xs hover:border-[#A7F3D0] hover:shadow-xs transition-all cursor-pointer"
      >
        {content}
      </button>
    )
  }

  return (
    <div className="rounded-2xl border border-[#D1FAE5] bg-gradient-to-r from-[#F2FCF6] via-[#F7FDF9] to-white p-4 flex items-center justify-between gap-3 shadow-2xs">
      {content}
    </div>
  )
}

function DataResetCard({ onRequestClear }: { onRequestClear: () => void }) {
  return (
    <div className="rounded-2xl border border-[#FECDD3]/90 bg-gradient-to-r from-[#FFF5F6] via-[#FFF8F9] to-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
      <div className="flex items-start gap-3.5 min-w-0">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#FFE4E6] border border-[#FECDD3] text-[#E11D48] shadow-2xs mt-0.5">
          <DatabaseBackup className="size-5" aria-hidden />
        </div>
        <div className="min-w-0">
          <h4 className="text-sm font-extrabold text-slate-900 tracking-tight">Data Reset</h4>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            “Clear all data” wipes your active draft and resets your workspace to a clean bill with your profile.
          </p>
        </div>
      </div>

      <Button
        type="button"
        variant="destructive"
        size="sm"
        onClick={onRequestClear}
        className="h-9 shrink-0 gap-1.5 rounded-xl bg-gradient-to-b from-[#EF4444] to-[#DC2626] hover:from-[#DC2626] hover:to-[#B91C1C] px-4 text-xs font-bold text-white shadow-sm shadow-red-500/25 cursor-pointer self-start sm:self-center"
      >
        <Trash2 aria-hidden className="size-3.5" />
        <span>Clear all data</span>
      </Button>
    </div>
  )
}

export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { state, setCurrency, resetAllData } = useBillStore()
  const [activeTab, setActiveTab] = React.useState<SettingsTab>('general')
  const [confirmClearOpen, setConfirmClearOpen] = React.useState(false)

  React.useEffect(() => {
    if (open) {
      setActiveTab('general')
    }
  }, [open])

  const handleClearAll = () => {
    resetAllData()
    setConfirmClearOpen(false)
    onOpenChange(false)
  }

  const activeCurrencyMeta = CURRENCY_META[state.bill.currency] ?? CURRENCY_META.INR

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          hideClose
          className="max-w-3xl w-[95vw] p-0 overflow-hidden rounded-[28px] border border-[#E6E8F4] bg-gradient-to-br from-[#FBFBFF] via-white to-[#F7F9FF] shadow-2xl max-h-[90vh] flex flex-col gap-0"
        >
          {/* Decorative pastel botanical illustrations */}
          <SettingsBotanicalTopRight />
          <SettingsBotanicalBottomLeft />

          {/* Modal Header */}
          <DialogHeader className="relative z-10 px-6 sm:px-7 pt-6 pb-5 border-b border-slate-200/70 pr-16">
            <div className="flex items-center gap-3.5">
              <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#F3EFFE] border border-[#E6DDFF] text-[#6D4AFF] shadow-2xs">
                <Settings className="size-6" aria-hidden />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900">
                  Settings
                </DialogTitle>
                <DialogDescription className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  Manage currency, privacy &amp; security, and workspace preferences.
                </DialogDescription>
              </div>
            </div>

            <DialogClose
              aria-label="Close dialog"
              className="absolute right-5 top-5 flex size-9 items-center justify-center rounded-full border border-slate-200/90 bg-white/95 text-slate-600 shadow-xs transition-all hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6D4AFF]/40 cursor-pointer"
            >
              <X className="size-4" />
            </DialogClose>
          </DialogHeader>

          {/* 2-Column Body */}
          <div className="relative z-10 flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-[205px_1fr]">
            {/* Left Sidebar Tabs */}
            <nav
              aria-label="Settings sections"
              className="p-4 sm:p-5 border-b md:border-b-0 md:border-r border-slate-200/70 flex md:flex-col gap-1.5 overflow-x-auto"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon
                const isActive = activeTab === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={cn(
                      'flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-xs sm:text-[13px] whitespace-nowrap transition-all cursor-pointer',
                      isActive
                        ? 'bg-[#ECE8FF]/90 text-[#4338CA] font-bold shadow-2xs'
                        : 'text-slate-600 font-medium hover:bg-slate-100/80 hover:text-slate-900',
                    )}
                  >
                    <Icon
                      className={cn(
                        'size-4 shrink-0',
                        isActive ? 'text-[#5B45E0]' : 'text-slate-400',
                      )}
                    />
                    <span>{item.label}</span>
                  </button>
                )
              })}
            </nav>

            {/* Right Content Area */}
            <div className="p-5 sm:p-7 space-y-4">
              {activeTab === 'general' && (
                <>
                  {/* 1. CURRENCY PREFERENCE */}
                  <div className="space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#F3EFFE] border border-[#E6DDFF] text-[#6D4AFF] shadow-2xs">
                        <Database className="size-5" aria-hidden />
                      </div>
                      <div>
                        <label
                          htmlFor="currency-select"
                          className="block text-sm sm:text-base font-extrabold text-slate-900 tracking-tight"
                        >
                          Currency
                        </label>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Applies to the current bill and becomes default for new bills.
                        </p>
                      </div>
                    </div>

                    <SelectPrimitive.Root
                      value={state.bill.currency}
                      onValueChange={(value) => setCurrency(value as CurrencyCode)}
                    >
                      <SelectPrimitive.Trigger
                        id="currency-select"
                        aria-label="Currency"
                        className="flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-[#C7D2FE] bg-white px-3 text-xs sm:text-sm font-semibold text-slate-900 shadow-2xs transition-all hover:border-[#A5B4FC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6D4AFF]/25 cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#ECE8FF] text-xs font-extrabold text-[#5B45E0]">
                            {activeCurrencyMeta.symbol}
                          </span>
                          <SelectPrimitive.Value />
                        </span>
                        <SelectPrimitive.Icon asChild>
                          <ChevronDown className="size-4 shrink-0 text-slate-500" />
                        </SelectPrimitive.Icon>
                      </SelectPrimitive.Trigger>

                      <SelectPrimitive.Portal>
                        <SelectPrimitive.Content
                          position="popper"
                          sideOffset={6}
                          className="z-50 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xl data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95"
                        >
                          <SelectPrimitive.Viewport className="space-y-0.5">
                            {(Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => {
                              const meta = CURRENCY_META[code]
                              const isSelected = state.bill.currency === code
                              return (
                                <SelectPrimitive.Item
                                  key={code}
                                  value={code}
                                  className={cn(
                                    'relative flex w-full cursor-pointer select-none items-center justify-between rounded-xl px-2.5 py-2 text-xs sm:text-sm outline-none transition-colors',
                                    isSelected
                                      ? 'bg-[#EEF2FF] font-semibold text-slate-900'
                                      : 'text-slate-700 hover:bg-slate-50 focus:bg-[#EEF2FF]/70',
                                  )}
                                >
                                  <span className="flex items-center gap-2.5">
                                    <span
                                      className={cn(
                                        'flex size-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold',
                                        isSelected
                                          ? 'bg-[#DDE3FF] text-[#4338CA]'
                                          : 'bg-slate-100 text-slate-600',
                                      )}
                                    >
                                      {meta.symbol}
                                    </span>
                                    <SelectPrimitive.ItemText>{meta.label}</SelectPrimitive.ItemText>
                                  </span>

                                  <SelectPrimitive.ItemIndicator className="text-[#4F46E5]">
                                    <Check className="size-4 stroke-[2.5]" />
                                  </SelectPrimitive.ItemIndicator>
                                </SelectPrimitive.Item>
                              )
                            })}
                          </SelectPrimitive.Viewport>
                        </SelectPrimitive.Content>
                      </SelectPrimitive.Portal>
                    </SelectPrimitive.Root>
                  </div>

                  {/* 2. PRIVACY & DATA SECURITY */}
                  <PrivacySecurityCard interactive onClick={() => setActiveTab('privacy')} />

                  {/* 3. DATA RESET */}
                  <DataResetCard onRequestClear={() => setConfirmClearOpen(true)} />
                </>
              )}

              {activeTab === 'privacy' && (
                <div className="space-y-4">
                  <PrivacySecurityCard />

                  <div className="rounded-2xl border border-slate-200/80 bg-white/90 p-4 space-y-2.5 shadow-2xs">
                    <p className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
                      <Lock className="size-4 text-[#6D4AFF]" aria-hidden />
                      Zero-Knowledge Encrypted Receipt Vault
                    </p>
                    <p className="text-xs leading-relaxed text-slate-600">
                      Receipt photos backed up to Google Drive are encrypted client-side with AES-256-GCM before leaving
                      your browser. Decryption keys are restricted on the server strictly to verified participants of that
                      bill.
                    </p>
                  </div>
                </div>
              )}

              {activeTab === 'data' && (
                <div className="space-y-4">
                  <DataResetCard onRequestClear={() => setConfirmClearOpen(true)} />

                  <div className="rounded-2xl border border-slate-200/80 bg-white/90 p-4 space-y-1.5 shadow-2xs">
                    <p className="text-xs font-extrabold text-slate-900">What gets reset</p>
                    <p className="text-xs leading-relaxed text-slate-600">
                      Clearing data removes your local active draft, saved browser history snapshots, and resets your
                      active workspace to a fresh clean bill without affecting other group members’ settled bills.
                    </p>
                  </div>
                </div>
              )}

              {activeTab === 'about' && (
                <div className="rounded-2xl border border-[#E6DDFF] bg-gradient-to-br from-[#F8F6FF] to-white p-5 space-y-2.5 shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-9 items-center justify-center rounded-xl bg-[#ECE8FF] text-[#6D4AFF]">
                      <Info className="size-4" aria-hidden />
                    </div>
                    <div>
                      <h4 className="text-sm font-extrabold text-slate-900">{APP_NAME}</h4>
                      <p className="text-[11px] font-medium text-slate-500">v1.0.0 · Integer-Precision Split Engine</p>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    All bill allocations and minimum-cash-flow settlements are computed using exact integer minor units
                    (paise/cents) so splits always reconcile down to the last cent.
                  </p>
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* CONFIRMATION MODAL: CLEAR LOCAL DATA */}
      <Dialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader>
            <DialogTitle>Clear all local data?</DialogTitle>
            <DialogDescription>
              The current draft, all saved history and preferences will be deleted from this browser, and the workspace
              resets to a clean bill.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button variant="destructive" onClick={handleClearAll}>
              Clear everything
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
