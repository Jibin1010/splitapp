'use client'

import * as React from 'react'
import { FileText, Tag, AlignLeft, Layers, Check, Sparkles, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { PRESET_PROMPTS } from './vision-types'

interface VisionStepModesProps {
  selectedPromptId: string
  customPrompt: string
  loading: boolean
  elapsedSeconds: number
  hasImage: boolean
  onSelectPrompt: (promptId: string) => void
  onAnalyze: () => void
}

export function VisionStepModes({
  selectedPromptId,
  customPrompt,
  loading,
  elapsedSeconds,
  hasImage,
  onSelectPrompt,
  onAnalyze,
}: VisionStepModesProps) {
  return (
    <div className="rounded-2xl border border-slate-200/85 bg-[#FAFCFF] p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF4FF] border border-blue-100 text-[#2563EB]">
            <Layers className="size-4" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Extraction Mode</h3>
            <p className="text-[11px] text-slate-500 font-normal">
              Choose what to extract from the receipt.
            </p>
          </div>
        </div>

        {(hasImage || loading) && (
          <Button
            type="button"
            onClick={onAnalyze}
            disabled={loading || !hasImage}
            size="sm"
            className="gap-1.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold text-xs px-4 h-8 rounded-xl shadow-sm cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                Analyzing ({elapsedSeconds}s)...
              </>
            ) : (
              <>
                <Sparkles className="size-3.5" />
                Analyze &amp; Extract Items →
              </>
            )}
          </Button>
        )}
      </div>

      {/* 3 Equal-Width Extraction Mode Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {PRESET_PROMPTS.map((p) => {
          const isSelected = selectedPromptId === p.id && !customPrompt
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelectPrompt(p.id)}
              className={cn(
                'relative flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all cursor-pointer',
                isSelected
                  ? 'border-[#3B82F6] bg-[#EFF6FF]/60 ring-1 ring-[#3B82F6]/30 shadow-2xs'
                  : 'border-slate-200/90 bg-white hover:border-blue-200 hover:bg-slate-50/70'
              )}
            >
              <div
                className={cn(
                  'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg',
                  isSelected ? 'bg-blue-100/80 text-[#2563EB]' : 'bg-slate-100 text-slate-500'
                )}
              >
                {p.id === 'detailed' ? (
                  <FileText className="size-4" />
                ) : p.id === 'items_only' ? (
                  <Tag className="size-4" />
                ) : (
                  <AlignLeft className="size-4" />
                )}
              </div>
              <div className="min-w-0 flex-1 pr-4">
                <p className="text-xs font-bold leading-snug text-slate-900">{p.label}</p>
                <p className="text-[10.5px] text-slate-500 font-normal leading-snug mt-0.5">
                  {p.description}
                </p>
              </div>
              {isSelected && (
                <span className="absolute right-2.5 top-2.5 flex size-4 items-center justify-center rounded-full bg-[#2563EB] text-white">
                  <Check className="size-2.5 stroke-[3]" />
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
