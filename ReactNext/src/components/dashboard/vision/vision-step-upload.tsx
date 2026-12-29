'use client'

import * as React from 'react'
import {
  UploadCloud,
  Sparkles,
  Eye,
  RotateCcw,
  Trash2,
  Camera,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LottieScannerAnimation } from '@/components/ui/lottie-scanner'
import { cn } from '@/lib/utils'

interface VisionStepUploadProps {
  loading: boolean
  elapsedSeconds: number
  imageSrc: string | null
  imageName: string
  imageMeta?: string
  dragOver: boolean
  fileInputRef: React.RefObject<HTMLInputElement | null>
  onLoadSample: () => void
  onFileSelect: (file: File) => void
  onReset: () => void
  setDragOver: (over: boolean) => void
}

export function VisionStepUpload({
  loading,
  elapsedSeconds,
  imageSrc,
  imageName,
  imageMeta,
  dragOver,
  fileInputRef,
  onLoadSample,
  onFileSelect,
  onReset,
  setDragOver,
}: VisionStepUploadProps) {
  const cameraInputRef = React.useRef<HTMLInputElement | null>(null)

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    if (e.dataTransfer.files?.[0]) {
      onFileSelect(e.dataTransfer.files[0])
    }
  }

  return (
    <div className="space-y-3.5">
      <input
        ref={cameraInputRef as React.LegacyRef<HTMLInputElement>}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.[0]) onFileSelect(e.target.files[0])
        }}
      />
      <input
        ref={fileInputRef as React.LegacyRef<HTMLInputElement>}
        type="file"
        accept="image/*,.heic,.heif,.jpg,.jpeg,.png,.webp,.svg"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.[0]) onFileSelect(e.target.files[0])
        }}
      />

      {/* Active Lottie Vector Scanning Screen OR Preview Card OR Reference Upload Dropzone */}
      {loading ? (
        <div className="relative overflow-hidden rounded-2xl border-2 border-emerald-500/30 bg-gradient-to-b from-emerald-50 via-white to-background p-6 shadow-sm text-center space-y-4 animate-in fade-in zoom-in-95 duration-300">
          <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-48 bg-emerald-500/15 blur-3xl pointer-events-none rounded-full" />

          <div className="relative z-10 flex flex-col items-center">
            <LottieScannerAnimation
              width="100%"
              height={210}
              className="max-w-[400px] drop-shadow-[0_12px_24px_rgba(61,173,100,0.18)]"
            />

            <div className="mt-3 space-y-2 max-w-md w-full">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-semibold text-emerald-700 shadow-sm animate-pulse">
                <span className="size-2 rounded-full bg-emerald-500 animate-ping" />
                <span>Scanning Receipt · {elapsedSeconds}s</span>
              </div>

              <h4 className="text-base font-bold text-slate-900 tracking-tight">
                {elapsedSeconds === 0 && 'Reading document geometry & orientation...'}
                {elapsedSeconds === 1 && 'Transcribing line items, quantities & unit prices...'}
                {elapsedSeconds === 2 && 'Validating GST, subtotal & mathematical precision...'}
                {elapsedSeconds >= 3 && 'Reconciling line items & participant split shares...'}
              </h4>

              <p className="text-xs text-slate-500">
                Analyzing {imageName || 'receipt document'}
              </p>

              <div className="w-full bg-slate-200/80 rounded-full h-1.5 overflow-hidden mt-3">
                <div
                  className="bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-500 h-full rounded-full transition-all duration-300 animate-pulse"
                  style={{
                    width: `${Math.min(95, 25 + elapsedSeconds * 25)}%`,
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      ) : imageSrc ? (
        <div className="relative overflow-hidden rounded-2xl border border-slate-200/90 bg-slate-50/70 p-3.5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative size-14 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imageSrc} alt="Receipt preview" className="size-full object-cover" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <p className="truncate text-xs font-bold text-slate-900">
                  {imageName || 'Uploaded Receipt'}
                </p>
                <p className="text-[11px] text-slate-500 font-normal">
                  {imageMeta || 'Ready for extraction'}
                </p>
                <div className="pt-0.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200/70">
                    <span className="size-1.5 rounded-full bg-emerald-500" />
                    Ready for OCR &amp; product extraction
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  window.open(imageSrc, '_blank')
                }}
                className="h-7 text-xs gap-1 border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                <Eye className="size-3 text-slate-500" />
                Preview
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                className="h-7 text-xs gap-1 border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="size-3 text-slate-500" />
                Change
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onReset}
                aria-label="Remove image"
                className="size-7 text-slate-400 hover:text-red-600 hover:bg-red-50"
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={cn(
            'group flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-8 sm:py-10 text-center transition-all',
            dragOver
              ? 'border-[#2563EB] bg-[#EFF6FF]/80 scale-[0.995]'
              : 'border-[#C7DAF9] bg-[#F8FAFF]/80 hover:border-[#3B82F6] hover:bg-[#EFF6FF]/50'
          )}
        >
          <div className="flex size-12 items-center justify-center rounded-2xl bg-[#E8F0FE] text-[#2563EB] group-hover:scale-105 transition-transform shadow-2xs">
            <UploadCloud className="size-6 stroke-[2]" />
          </div>
          <div className="space-y-1">
            <p className="text-[15px] sm:text-base font-bold text-slate-900">
              Drop your receipt here
            </p>
            <p className="text-xs sm:text-[13px] text-slate-500">
              or click to browse from your device
            </p>
            <p className="text-[11px] text-slate-400 pt-0.5">
              Supports PNG, JPG, JPEG, WEBP, HEIC (max 10 MB)
            </p>
          </div>

          <div
            className="flex flex-wrap items-center justify-center gap-2 pt-1"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={onLoadSample}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200/90 bg-white/90 px-3 py-1 text-[11px] font-medium text-slate-600 hover:border-blue-200 hover:text-blue-700 transition-colors cursor-pointer shadow-2xs"
            >
              <Sparkles className="size-3 text-amber-500" />
              Try Sample Receipt
            </button>
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200/90 bg-white/90 px-3 py-1 text-[11px] font-medium text-slate-600 hover:border-blue-200 hover:text-blue-700 transition-colors cursor-pointer shadow-2xs"
            >
              <Camera className="size-3 text-blue-600" />
              Camera
            </button>
          </div>
        </div>
      )}

    </div>
  )
}
