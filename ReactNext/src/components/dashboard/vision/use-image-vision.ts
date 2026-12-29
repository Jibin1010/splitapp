'use client'

import * as React from 'react'
import { useBillStore } from '@/lib/store'
import type {
  DialogPerson,
  EditableDetectedItem,
  VisionApiResponse,
} from './vision-types'
import { PRESET_PROMPTS, SAMPLE_RECEIPT_SVG } from './vision-types'
import { compressImageForVision } from './image-compressor'
import { SAMPLE_PEOPLE, SAMPLE_ITEMS, SAMPLE_VISION_RESULT } from './vision-sample-data'

// Always route receipt OCR to Cloudflare edge Worker (never Vercel) unless overridden.
const CLOUDFLARE_VISION_URL = (
  process.env.NEXT_PUBLIC_VISION_URL || 'https://splitledger-vision-proxy.wa-automate-worker.workers.dev'
).replace(/\/+$/, '')

export function useImageVision(open: boolean, onOpenChange: (open: boolean) => void) {
  const { state, dispatch, calculate } = useBillStore()

  const [imageSrc, setImageSrc] = React.useState<string | null>(null)
  const imageBlobRef = React.useRef<{ blob: Blob; mimeType: string } | null>(null)
  const [imageName, setImageName] = React.useState<string>('')
  const [imageMeta, setImageMeta] = React.useState<string>('')
  const [selectedModel, setSelectedModel] = React.useState<string>('gemini-3.5-flash-lite')
  const [selectedPromptId, setSelectedPromptId] = React.useState<string>('detailed')
  const [customPrompt, setCustomPrompt] = React.useState<string>('')
  const [loading, setLoading] = React.useState(false)
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0)
  const [result, setResult] = React.useState<VisionApiResponse | null>(null)
  const [itemsList, setItemsList] = React.useState<EditableDetectedItem[]>([])
  const [applyTax, setApplyTax] = React.useState(true)
  const [activeTab, setActiveTab] = React.useState<'products' | 'raw_text' | 'details'>('products')
  const [copiedRaw, setCopiedRaw] = React.useState(false)
  const [copiedDesc, setCopiedDesc] = React.useState(false)
  const [imported, setImported] = React.useState(false)
  const [dragOver, setDragOver] = React.useState(false)

  const [dialogPeople, setDialogPeople] = React.useState<DialogPerson[]>([])
  const [newPersonName, setNewPersonName] = React.useState<string>('')
  const [customGstRupees, setCustomGstRupees] = React.useState<number>(0)
  const [gstSplitMode, setGstSplitMode] = React.useState<'equal' | 'proportional' | 'custom'>('proportional')
  const [personGstShares, setPersonGstShares] = React.useState<Record<string, number>>({})
  const [clearExistingBeforeImport, setClearExistingBeforeImport] = React.useState<boolean>(true)
  const [payerPersonId, setPayerPersonId] = React.useState<string>('')

  const [headPersonIds, setHeadPersonIds] = React.useState<string[]>([])
  const [headPaidAmounts, setHeadPaidAmounts] = React.useState<Record<string, number>>({})
  const [tailHeadPreferences, setTailHeadPreferences] = React.useState<Record<string, string>>({})
  const [billTitle, setBillTitle] = React.useState<string>('')

  // Compute smart suggested bill names automatically from analyzed receipt
  const suggestedNames = React.useMemo(() => {
    if (!result || !result.ok) return []
    const vendor = result.vendor?.trim() || ''
    const inv = result.invoiceNumber?.trim() || ''
    const dt = result.date?.trim() || ''
    const list: string[] = []

    if (vendor && inv) list.push(`${vendor} #${inv}`)
    if (vendor) list.push(vendor)
    if (vendor && dt) list.push(`${vendor} (${dt})`)
    if (inv) list.push(`Receipt #${inv}`)
    list.push('Group Split')

    return Array.from(new Set(list.filter(Boolean))).slice(0, 4)
  }, [result])

  // Automatically pre-fill billTitle whenever a receipt is parsed
  React.useEffect(() => {
    if (result && result.ok) {
      const vendor = result.vendor?.trim() || ''
      const inv = result.invoiceNumber?.trim() || ''
      const dt = result.date?.trim() || ''

      let autoName = ''
      if (vendor && inv) {
        autoName = `${vendor} #${inv}`
      } else if (vendor && dt) {
        autoName = `${vendor} (${dt})`
      } else if (vendor) {
        autoName = vendor
      } else if (inv) {
        autoName = `Receipt #${inv}`
      } else {
        autoName = 'Group Split'
      }

      setBillTitle(autoName)
    }
  }, [result])

  const resetToAutoName = React.useCallback(() => {
    if (suggestedNames.length > 0) {
      setBillTitle(suggestedNames[0])
    } else {
      setBillTitle('Group Split')
    }
  }, [suggestedNames])

  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const sampleTimeoutRef = React.useRef<NodeJS.Timeout | null>(null)

  React.useEffect(() => () => {
    if (sampleTimeoutRef.current) clearTimeout(sampleTimeoutRef.current)
  }, [])

  React.useEffect(() => {
    if (!loading) return
    setElapsedSeconds(0)
    const timer = setInterval(() => setElapsedSeconds((s) => s + 1), 1000)
    return () => clearInterval(timer)
  }, [loading])

  React.useEffect(() => {
    if (open) {
      // Pre-warm TCP+TLS+HTTP/2 socket to Cloudflare edge before user picks a photo
      fetch(`${CLOUDFLARE_VISION_URL}/health`, { method: 'GET' }).catch(() => {})
      setClearExistingBeforeImport(true)
      if (state.bill.people.length > 0) {
        setDialogPeople(
          state.bill.people.map((p) => ({
            id: p.id,
            name: p.name,
            photo: p.photo,
            phone: p.phone,
            isPhoneVerified: p.isPhoneVerified,
          }))
        )
      }
    }
  }, [open, state.bill.people])

  React.useEffect(() => {
    if (dialogPeople.length > 0 && (!payerPersonId || !dialogPeople.some((p) => p.id === payerPersonId))) {
      setPayerPersonId(dialogPeople[0].id)
    }
  }, [dialogPeople, payerPersonId])

  React.useEffect(() => {
    if (dialogPeople.length === 0) {
      setHeadPersonIds([])
      setHeadPaidAmounts({})
      setTailHeadPreferences({})
      return
    }
    setHeadPersonIds((prevHeads) => {
      const valid = prevHeads.filter((id) => dialogPeople.some((p) => p.id === id)).slice(0, 4)
      return valid.length > 0 ? valid : [dialogPeople[0].id]
    })
  }, [dialogPeople])

  const tailPeople = React.useMemo(() => {
    return dialogPeople.filter((p) => !headPersonIds.includes(p.id))
  }, [dialogPeople, headPersonIds])

  const computedTotalPaise = React.useMemo(() => {
    return itemsList.reduce((sum, item) => sum + item.totalPaise, 0)
  }, [itemsList])

  const totalBillRupees = React.useMemo(() => {
    return (computedTotalPaise + (applyTax ? Math.round(customGstRupees * 100) : 0)) / 100
  }, [computedTotalPaise, applyTax, customGstRupees])

  React.useEffect(() => {
    if (headPersonIds.length === 0) return
    setHeadPaidAmounts((prev) => {
      const updated = { ...prev }
      const head1Id = headPersonIds[0]
      if (headPersonIds.length === 1) {
        updated[head1Id] = totalBillRupees
      } else {
        headPersonIds.forEach((hid) => {
          if (updated[hid] === undefined) updated[hid] = 0
        })
        Object.keys(updated).forEach((id) => {
          if (!headPersonIds.includes(id)) delete updated[id]
        })
      }
      return updated
    })
  }, [headPersonIds, totalBillRupees])

  React.useEffect(() => {
    const defaultAssigned = dialogPeople.length > 0 ? dialogPeople.map((p) => p.id) : []
    if (result?.prepopulatedItems && result.prepopulatedItems.length > 0) {
      setItemsList(result.prepopulatedItems)
    } else if (result?.detectedItems) {
      setItemsList(
        result.detectedItems.map((item, idx) => ({
          ...item,
          id: `item-${idx}-${Date.now()}`,
          assignedParticipantIds: defaultAssigned,
        }))
      )
    } else {
      setItemsList([])
    }

    if (result?.ok) {
      const detectedTax = result.taxPaise ? result.taxPaise / 100 : 0
      setCustomGstRupees(detectedTax)
      setApplyTax(detectedTax > 0)
      setActiveTab('products')
    }
  }, [result, dialogPeople])

  const handleFileSelect = async (file: File) => {
    const isImage = file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|heic|heif|bmp|svg)$/i.test(file.name)
    if (!isImage) {
      alert('Please upload a valid image file (PNG, JPEG, WEBP, HEIC).')
      return
    }
    setImageName(file.name)
    setResult(null)
    setItemsList([])
    setImported(false)

    try {
      const compressed = await compressImageForVision(file)
      imageBlobRef.current = { blob: compressed.blob, mimeType: compressed.mimeType }
      setImageSrc(compressed.dataUrl)
      const sizeKb = Math.round(compressed.sizeBytes / 1024)
      setImageMeta(`${compressed.width} × ${compressed.height} · ${sizeKb > 1024 ? `${(sizeKb / 1024).toFixed(1)}MB` : `${sizeKb}KB`}`)
      void handleAnalyze(compressed.dataUrl, compressed.blob, compressed.mimeType)
    } catch {
      imageBlobRef.current = null
      const reader = new FileReader()
      reader.onload = (e) => {
        const src = e.target?.result as string
        setImageSrc(src)
        setImageMeta('Ready for OCR')
        void handleAnalyze(src)
      }
      reader.readAsDataURL(file)
    }
  }

  const handleAnalyze = async (
    overrideImageSrc?: string,
    overrideBlob?: Blob,
    overrideMime?: string
  ) => {
    const srcToUse = overrideImageSrc || imageSrc
    const blobToUse = overrideBlob || imageBlobRef.current?.blob || null
    const mimeToUse = overrideMime || imageBlobRef.current?.mimeType || 'image/jpeg'
    if (!srcToUse && !blobToUse) return

    setLoading(true)
    setResult(null)
    setItemsList([])
    setImported(false)

    try {
      // Raw binary upload skips +33% base64 overhead and hits Cloudflare edge directly (never Vercel)
      const isSvg = srcToUse?.startsWith('data:image/svg+xml') || mimeToUse.includes('svg')
      const res =
        blobToUse && !isSvg
          ? await fetch(`${CLOUDFLARE_VISION_URL}/api/vision`, {
              method: 'POST',
              headers: { 'Content-Type': mimeToUse },
              body: blobToUse,
            })
          : await fetch(`${CLOUDFLARE_VISION_URL}/api/vision`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ image: srcToUse }),
            })

      const data: VisionApiResponse = await res.json()
      setResult(data)
    } catch (err: unknown) {
      setResult({
        ok: false,
        error: {
          code: 'NETWORK_ERROR',
          message: err instanceof Error ? err.message : 'Failed to reach receipt scanner',
        },
      })
    } finally {
      setLoading(false)
    }
  }

  const handleLoadSampleReceipt = () => {
    if (sampleTimeoutRef.current) clearTimeout(sampleTimeoutRef.current)
    setImageName('sample-receipt-duniyav-bir.png')
    setImageSrc(SAMPLE_RECEIPT_SVG)
    setImageMeta('200 × 300 · Vector Sample')
    setLoading(true)
    setResult(null)
    setItemsList([])

    sampleTimeoutRef.current = setTimeout(() => {
      setDialogPeople(SAMPLE_PEOPLE)
      setItemsList(SAMPLE_ITEMS)
      setCustomGstRupees(33)
      setApplyTax(true)
      setResult(SAMPLE_VISION_RESULT)
      setActiveTab('products')
      setLoading(false)
    }, 1200)
  }

  const resetAll = () => {
    imageBlobRef.current = null
    setImageSrc(null)
    setImageName('')
    setImageMeta('')
    setResult(null)
    setItemsList([])
    setDialogPeople([])
    setPersonGstShares({})
    setNewPersonName('')
    setImported(false)
    setCustomPrompt('')
  }

  return {
    state,
    dispatch,
    calculate,
    imageSrc,
    setImageSrc,
    imageName,
    setImageName,
    imageMeta,
    selectedModel,
    setSelectedModel,
    selectedPromptId,
    setSelectedPromptId,
    customPrompt,
    setCustomPrompt,
    loading,
    elapsedSeconds,
    result,
    setResult,
    itemsList,
    setItemsList,
    applyTax,
    setApplyTax,
    activeTab,
    setActiveTab,
    copiedRaw,
    setCopiedRaw,
    copiedDesc,
    setCopiedDesc,
    imported,
    setImported,
    dragOver,
    setDragOver,
    dialogPeople,
    setDialogPeople,
    newPersonName,
    setNewPersonName,
    customGstRupees,
    setCustomGstRupees,
    gstSplitMode,
    setGstSplitMode,
    personGstShares,
    setPersonGstShares,
    clearExistingBeforeImport,
    setClearExistingBeforeImport,
    payerPersonId,
    setPayerPersonId,
    headPersonIds,
    setHeadPersonIds,
    headPaidAmounts,
    setHeadPaidAmounts,
    tailHeadPreferences,
    setTailHeadPreferences,
    fileInputRef,
    tailPeople,
    computedTotalPaise,
    totalBillRupees,
    billTitle,
    setBillTitle,
    suggestedNames,
    resetToAutoName,
    handleFileSelect,
    handleAnalyze,
    handleLoadSampleReceipt,
    resetAll,
  }
}
