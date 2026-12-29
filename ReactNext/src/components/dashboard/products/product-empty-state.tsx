'use client'

import * as React from 'react'
import { Plus, Receipt, ShoppingBag, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface ProductEmptyStateProps {
  type: 'no-products' | 'no-user-items'
  activePersonName?: string
  totalItemsCount?: number
  isHeadUser?: boolean
  onOpenVision?: () => void
  onSwitchToAll?: () => void
  onAddProduct?: () => void
}

export function ProductEmptyState({
  type,
  activePersonName,
  totalItemsCount = 0,
  isHeadUser = false,
  onOpenVision,
  onSwitchToAll,
  onAddProduct,
}: ProductEmptyStateProps) {
  if (type === 'no-products') {
    return (
      <div className="flex flex-col items-center gap-2.5 rounded-2xl border border-dashed border-[#DCE7FA] bg-[#F8FAFD] p-6 sm:p-8 text-center">
        {/* Full HD 5-Second Lottie Animation Container (Timeline Removed, 1920x1080 Full HD) */}
        <div className="relative mx-auto my-1 w-full max-w-[340px] sm:max-w-[420px] aspect-[16/9] overflow-hidden rounded-2xl bg-white shadow-xs border border-slate-100 flex items-center justify-center">
          <video
            autoPlay
            loop
            muted
            playsInline
            aria-label="Products and prices animation"
            className="size-full object-contain pointer-events-none select-none"
          >
            <source src="/animations/empty-products-fhd.webm" type="video/webm" />
            <source src="/animations/empty-products-fhd.mp4" type="video/mp4" />
          </video>
        </div>

        <p className="text-base font-bold text-slate-800">Products &amp; prices</p>
        <p className="max-w-md text-xs text-slate-500">
          Upload a receipt photo to automatically extract every item with AI, or add items manually.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-2.5 mt-2">
          {onOpenVision && (
            <Button
              variant="default"
              size="sm"
              onClick={onOpenVision}
              className="gap-1.5 bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold shadow-sm shadow-indigo-500/25 cursor-pointer"
            >
              <Sparkles className="size-3.5 text-indigo-200" aria-hidden />
              AI Receipt Scanner
            </Button>
          )}
          {onAddProduct && (
            <Button
              variant="outline"
              size="sm"
              onClick={onAddProduct}
              className="gap-1.5 border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer shadow-2xs"
            >
              <Plus className="size-3.5 text-slate-500" aria-hidden />
              Add Product Manually
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-[#DCE7FA] bg-[#F8FAFD] p-8 text-center">
      <div className="size-10 rounded-full bg-emerald-50 flex items-center justify-center text-emerald-600">
        <ShoppingBag className="size-5" aria-hidden />
      </div>
      <p className="text-sm font-bold text-slate-800">No items assigned to {activePersonName || 'you'}</p>
      <p className="max-w-sm text-xs text-slate-500">
        You are not included in any items on this bill yet. You can view all group items using the toggle above.
      </p>
      {onSwitchToAll && (
        <Button
          variant="outline"
          size="sm"
          onClick={onSwitchToAll}
          className="mt-2 text-xs font-semibold text-indigo-600 hover:bg-indigo-50"
        >
          View All Group Items ({totalItemsCount})
        </Button>
      )}
    </div>
  )
}
