import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BillStoreProvider } from '@/lib/store'
import { ImageVisionDialog } from '@/components/dashboard/image-vision-dialog'
import { VisionResultsHeader } from '@/components/dashboard/vision/vision-results-header'

describe('ImageVisionDialog reference scanner modal', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('matches the clean reference layout and hides internal model details', () => {
    render(
      <BillStoreProvider>
        <ImageVisionDialog open onOpenChange={() => {}} />
      </BillStoreProvider>
    )

    expect(screen.getByText('Receipt Scanner & OCR Extractor')).toBeInTheDocument()
    expect(screen.getByText('Extracts receipt text, items, and totals automatically.')).toBeInTheDocument()
    expect(screen.getByText('Accurate Extraction')).toBeInTheDocument()
    expect(screen.getByText('Any Receipt Type')).toBeInTheDocument()
    expect(screen.getByText('Item & Price Detection')).toBeInTheDocument()

    expect(screen.getByText('Drop your receipt here')).toBeInTheDocument()
    expect(screen.getByText('or click to browse from your device')).toBeInTheDocument()
    expect(screen.getByText('Supports PNG, JPG, JPEG, WEBP, HEIC (max 10 MB)')).toBeInTheDocument()
    expect(screen.queryByText('Secure & Private')).not.toBeInTheDocument()
    expect(screen.queryByText(/Your receipt is processed privately/i)).not.toBeInTheDocument()

    expect(screen.getByText('Extraction Mode')).toBeInTheDocument()
    expect(screen.getByText('Exact Text & Item Breakdown')).toBeInTheDocument()
    expect(screen.getByText('Extract Items & Prices Only')).toBeInTheDocument()
    expect(screen.getByText('Quick Summary')).toBeInTheDocument()

    const bodyText = document.body.textContent || ''
    expect(bodyText).not.toContain('Choose Vision Model')
    expect(bodyText).not.toContain('AI Powered')
    expect(bodyText).not.toMatch(/diffusiongemma|nemotron|llama|nvidia/i)
  })

  it('renders generic Retry Scan without exposing model or provider details on failure', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()

    render(
      <VisionResultsHeader
        result={{
          ok: false,
          error: { code: 'TIMEOUT', message: 'Request timed out' },
        }}
        onViewRawText={() => {}}
        onRetry={onRetry}
        onLoadSample={() => {}}
      />
    )

    const bodyText = document.body.textContent || ''
    expect(bodyText).not.toMatch(/diffusiongemma|nemotron|llama|nvidia|primary model/i)

    const retryBtn = screen.getByRole('button', { name: /Retry Scan/i })
    await user.click(retryBtn)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('renders clean Extraction completed header without exposing background failover', () => {
    render(
      <VisionResultsHeader
        result={{
          ok: true,
          vendor: 'Cafe Alpha',
          date: '12/11/26',
          invoiceNumber: '42',
          detectedItems: [],
        }}
        onViewRawText={() => {}}
      />
    )

    expect(screen.getByText('Extraction completed')).toBeInTheDocument()
    expect(document.body.textContent || '').not.toMatch(/primary model|fallback|diffusiongemma|nemotron|llama|nvidia/i)
  })
})
