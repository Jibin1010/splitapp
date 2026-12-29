'use client'

import * as React from 'react'
import {
  Sparkles,
  Zap,
  ShieldCheck,
  CheckCircle2,
  Layers,
  Receipt,
  FileCode2,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useImageVision } from './vision/use-image-vision'
import { useVisionItems } from './vision/use-vision-items'
import { VisionStepUpload } from './vision/vision-step-upload'
import { VisionStepModes } from './vision/vision-step-modes'
import { VisionResultsHeader } from './vision/vision-results-header'
import { VisionPeopleSection } from './vision/vision-people-section'
import { VisionProductsTable } from './vision/vision-products-table'
import { VisionGstSection } from './vision/vision-gst-section'
import { VisionHeadsTails } from './vision/vision-heads-tails'
import { VisionRawTextView } from './vision/vision-raw-text-view'

export function ImageVisionDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const v = useImageVision(open, onOpenChange)

  const items = useVisionItems({
    dialogPeople: v.dialogPeople,
    setDialogPeople: v.setDialogPeople,
    itemsList: v.itemsList,
    setItemsList: v.setItemsList,
    applyTax: v.applyTax,
    customGstRupees: v.customGstRupees,
    personGstShares: v.personGstShares,
    result: v.result,
    headPersonIds: v.headPersonIds,
    headPaidAmounts: v.headPaidAmounts,
    tailHeadPreferences: v.tailHeadPreferences,
    clearExistingBeforeImport: v.clearExistingBeforeImport,
    dispatch: v.dispatch,
    calculate: v.calculate,
    onOpenChange,
    setImported: v.setImported,
    imageSrc: v.imageSrc,
    imageName: v.imageName,
    state: v.state,
    billTitle: v.billTitle,
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        overlayClassName="bg-[#D9E6FB]/55 backdrop-blur-md"
        className="max-w-2xl sm:max-w-[920px] lg:max-w-[960px] w-full max-h-[94vh] overflow-y-auto rounded-[28px] border border-white/95 bg-white shadow-[0_30px_90px_rgba(37,99,235,0.18)] text-slate-900 p-6 sm:p-8"
      >
        <DialogClose
          aria-label="Close dialog"
          className="absolute right-5 top-5 z-30 flex size-8 items-center justify-center rounded-full bg-slate-100/95 text-slate-500 transition-colors hover:bg-slate-200/90 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 cursor-pointer"
        >
          <X className="size-4" />
        </DialogClose>

        <DialogHeader className="relative pb-3 pr-0">
          {/* Top-Right Soft Blue Wave + Tilted Receipt Scan Graphic */}
          <div
            aria-hidden="true"
            className="pointer-events-none -top-6 -right-6 sm:-top-8 sm:-right-8 absolute hidden sm:block w-[320px] h-[175px] overflow-hidden rounded-tr-[28px] select-none"
          >
            <svg viewBox="0 0 320 175" fill="none" className="w-full h-full">
              <defs>
                <linearGradient id="modalHeaderWash" x1="15%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#EFF6FF" stopOpacity="0" />
                  <stop offset="45%" stopColor="#DBEAFE" stopOpacity="0.65" />
                  <stop offset="100%" stopColor="#BFDBFE" stopOpacity="0.85" />
                </linearGradient>
                <linearGradient id="modalReceiptPaper" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="100%" stopColor="#F8FAFF" />
                </linearGradient>
                <filter id="modalReceiptShadow" x="-25%" y="-25%" width="150%" height="160%">
                  <feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#2563EB" floodOpacity="0.14" />
                </filter>
              </defs>

              <path
                d="M15 175 C85 175, 115 95, 195 65 C245 46, 285 20, 320 0 L320 175 Z"
                fill="url(#modalHeaderWash)"
              />
              <ellipse cx="205" cy="92" rx="74" ry="44" transform="rotate(-14 205 92)" fill="#DBEAFE" fillOpacity="0.55" />

              {/* Tilted Receipt inside Blue Scan Brackets */}
              <g transform="translate(205 86) rotate(13)">
                <g filter="url(#modalReceiptShadow)">
                  <rect x="-33" y="-44" width="66" height="88" rx="4" fill="url(#modalReceiptPaper)" />
                </g>
                {/* Receipt lines */}
                <rect x="-22" y="-33" width="32" height="5" rx="2.5" fill="#93C5FD" />
                <rect x="-22" y="-22" width="44" height="4" rx="2" fill="#CBD5E1" fillOpacity="0.7" />
                <rect x="-22" y="-14" width="36" height="4" rx="2" fill="#CBD5E1" fillOpacity="0.7" />
                <rect x="-22" y="-6" width="42" height="4" rx="2" fill="#CBD5E1" fillOpacity="0.55" />
                <rect x="-22" y="2" width="28" height="4" rx="2" fill="#CBD5E1" fillOpacity="0.55" />

                {/* Mini QR block */}
                <g transform="translate(-10 13)" fill="#1E293B" fillOpacity="0.82">
                  <rect x="0" y="0" width="7" height="7" rx="1" />
                  <rect x="2" y="2" width="3" height="3" fill="#FFFFFF" />
                  <rect x="13" y="0" width="7" height="7" rx="1" />
                  <rect x="15" y="2" width="3" height="3" fill="#FFFFFF" />
                  <rect x="0" y="13" width="7" height="7" rx="1" />
                  <rect x="2" y="15" width="3" height="3" fill="#FFFFFF" />
                  <rect x="9" y="2" width="2" height="2" />
                  <rect x="9" y="7" width="3" height="3" />
                  <rect x="14" y="9" width="4" height="2" />
                  <rect x="9" y="13" width="3" height="3" />
                  <rect x="14" y="15" width="6" height="2" />
                  <rect x="17" y="12" width="3" height="6" />
                </g>

                {/* Blue Scanner Brackets */}
                <path d="M-38 -33 V-45 H-26" stroke="#2563EB" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M26 -45 H38 V-33" stroke="#2563EB" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M-38 33 V45 H-26" stroke="#2563EB" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M26 45 H38 V33" stroke="#2563EB" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            </svg>
          </div>

          <div className="relative z-10 space-y-3.5 max-w-xl">
            <div className="flex items-center gap-3.5">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#3B82F6] to-[#1D4ED8] text-white shadow-[0_8px_20px_rgba(37,99,235,0.28)]">
                <Layers className="size-5" />
              </span>
              <div className="space-y-0.5">
                <DialogTitle className="text-xl sm:text-[24px] font-bold tracking-tight text-slate-900">
                  Receipt Scanner &amp; OCR Extractor
                </DialogTitle>
                <DialogDescription className="text-xs sm:text-[13.5px] text-slate-500 font-normal">
                  Extracts receipt text, items, and totals automatically.
                </DialogDescription>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50/90 px-3 py-1 text-[11px] font-semibold text-emerald-700 border border-emerald-200/80">
                <CheckCircle2 className="size-3.5 text-emerald-600" /> Accurate Extraction
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4FF] px-3 py-1 text-[11px] font-semibold text-[#1D4ED8] border border-blue-200/70">
                <Zap className="size-3.5 text-[#2563EB]" /> Any Receipt Type
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4FF] px-3 py-1 text-[11px] font-semibold text-[#1D4ED8] border border-blue-200/70">
                <Layers className="size-3.5 text-[#2563EB]" /> Item &amp; Price Detection
              </span>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 pt-1">
          <VisionStepUpload
            loading={v.loading}
            elapsedSeconds={v.elapsedSeconds}
            imageSrc={v.imageSrc}
            imageName={v.imageName}
            imageMeta={v.imageMeta}
            dragOver={v.dragOver}
            fileInputRef={v.fileInputRef}
            onLoadSample={v.handleLoadSampleReceipt}
            onFileSelect={v.handleFileSelect}
            onReset={v.resetAll}
            setDragOver={v.setDragOver}
          />
          <VisionStepModes
            selectedPromptId={v.selectedPromptId}
            customPrompt={v.customPrompt}
            loading={v.loading}
            elapsedSeconds={v.elapsedSeconds}
            hasImage={!!v.imageSrc}
            onSelectPrompt={(id) => { v.setSelectedPromptId(id); v.setCustomPrompt('') }}
            onAnalyze={() => v.handleAnalyze()}
          />

          {v.result && (
            <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs animate-in fade-in-50">
              <VisionResultsHeader
                result={v.result}
                onViewRawText={() => v.setActiveTab('raw_text')}
                onRetry={() => v.handleAnalyze()}
                onLoadSample={v.handleLoadSampleReceipt}
              />

              {v.result.ok && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2 border-b border-slate-200/80 pb-2">
                    <button
                      type="button"
                      onClick={() => v.setActiveTab('products')}
                      className={cn(
                        'flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer',
                        v.activeTab === 'products' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                      )}
                    >
                      <Receipt className="size-3.5" />
                      <span>Detected Products</span>
                      <span className="ml-1 rounded-full bg-white/25 px-1.5 py-0.2 text-[10px] font-extrabold">{v.itemsList.length}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => v.setActiveTab('raw_text')}
                      className={cn(
                        'flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer',
                        v.activeTab === 'raw_text' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                      )}
                    >
                      <FileCode2 className="size-3.5" />
                      <span>Exact Extracted Text (Raw OCR)</span>
                      {v.result.rawText && (
                        <span className="ml-1 rounded-full bg-slate-200 px-1.5 py-0.2 text-[10px] text-slate-700 font-bold">
                          {v.result.rawText.split('\n').filter((l) => l.trim().length > 0).length} lines
                        </span>
                      )}
                    </button>
                  </div>

                  {v.activeTab === 'products' ? (
                    <div className="space-y-4">
                      <VisionPeopleSection
                        dialogPeople={v.dialogPeople}
                        onSetPeople={v.setDialogPeople}
                        onAddPerson={items.handleAddPerson}
                        onRemovePerson={items.handleRemovePerson}
                      />
                      <VisionProductsTable
                        itemsList={v.itemsList}
                        dialogPeople={v.dialogPeople}
                        onItemChange={items.handleItemChange}
                        onAddItem={items.handleAddItem}
                        onDeleteItem={items.handleDeleteItem}
                        onAssignAllToEveryone={items.handleAssignAllToEveryone}
                        onRemoveAllProducts={() => v.setItemsList([])}
                        onTogglePersonForItem={items.handleTogglePersonForItem}
                        onAssignAllForItem={items.handleAssignAllForItem}
                      />
                      <VisionGstSection
                        itemsList={v.itemsList}
                        dialogPeople={v.dialogPeople}
                        computedTotalPaise={v.computedTotalPaise}
                        customGstRupees={v.customGstRupees}
                        setCustomGstRupees={v.setCustomGstRupees}
                        applyTax={v.applyTax}
                        setApplyTax={v.setApplyTax}
                        gstSplitMode={v.gstSplitMode}
                        setGstSplitMode={v.setGstSplitMode}
                        personGstShares={v.personGstShares}
                        setPersonGstShares={v.setPersonGstShares}
                      />
                      <VisionHeadsTails
                        dialogPeople={v.dialogPeople}
                        headPersonIds={v.headPersonIds}
                        setHeadPersonIds={v.setHeadPersonIds}
                        headPaidAmounts={v.headPaidAmounts}
                        setHeadPaidAmounts={v.setHeadPaidAmounts}
                        tailHeadPreferences={v.tailHeadPreferences}
                        setTailHeadPreferences={v.setTailHeadPreferences}
                        totalBillRupees={v.totalBillRupees}
                        tailPeople={v.tailPeople}
                      />

                      {/* Bill Naming & Auto-Name Selection */}
                      <div className="rounded-2xl border border-indigo-200/90 bg-gradient-to-r from-indigo-50/70 via-white to-sky-50/40 p-4 shadow-2xs space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Receipt className="size-4 text-indigo-600" />
                            <span className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                              Bill Name / Title
                            </span>
                            <span className="text-[11px] text-slate-500 hidden sm:inline">
                              · Auto-generated from receipt or customize below
                            </span>
                          </div>

                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={v.resetToAutoName}
                            className="h-7 text-xs gap-1.5 bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50 shadow-2xs cursor-pointer"
                            title="Re-generate title automatically from extracted receipt vendor and invoice"
                          >
                            <Sparkles className="size-3 text-indigo-500" />
                            <span>⚡ Auto Name from Receipt</span>
                          </Button>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={v.billTitle}
                            onChange={(e) => v.setBillTitle(e.target.value)}
                            placeholder="e.g. Duniyav Bir #99307"
                            className="flex h-9 w-full rounded-xl border border-slate-300 bg-white px-3 py-1 text-xs sm:text-sm font-bold text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 shadow-2xs"
                          />
                        </div>

                        {v.suggestedNames.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider select-none">
                              Quick Picks:
                            </span>
                            {v.suggestedNames.map((name) => {
                              const isPicked = v.billTitle === name
                              return (
                                <button
                                  key={name}
                                  type="button"
                                  onClick={() => v.setBillTitle(name)}
                                  className={cn(
                                    'rounded-full px-2.5 py-0.5 text-[11px] font-semibold border transition-all cursor-pointer',
                                    isPicked
                                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300'
                                  )}
                                >
                                  {name}
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                        <label className="flex items-center gap-2 cursor-pointer text-xs text-foreground">
                          <Checkbox
                            checked={v.clearExistingBeforeImport}
                            onCheckedChange={(checked) => v.setClearExistingBeforeImport(!!checked)}
                          />
                          <span>
                            Replace current bill products with these analyzed products{' '}
                            <span className="text-muted-foreground">(removes old items)</span>
                          </span>
                        </label>
                        <div className="flex items-center gap-2">
                          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} className="text-xs h-9">
                            Cancel
                          </Button>
                          <Button
                            onClick={items.handleImportItems}
                            disabled={v.itemsList.length === 0}
                            className="gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white shadow font-semibold text-xs px-4 h-9 cursor-pointer"
                          >
                            <ShieldCheck className="size-4 text-emerald-200" />
                            {v.dialogPeople.length > 0
                              ? `Import & Lock for Group (${v.dialogPeople.length}) →`
                              : 'Import & Proceed to Bill Split →'}
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <VisionRawTextView activeTab={v.activeTab} rawText={v.result.rawText} description={v.result.description} />
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
