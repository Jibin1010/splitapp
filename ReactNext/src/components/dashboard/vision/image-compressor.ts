/**
 * Client-side image compressor for ultra-fast Cloudflare Vision OCR.
 * Downscales images exceeding maxDimension (1280px), converts to luminance grayscale
 * (keeps thermal/ink text razor-sharp while shrinking upload bytes ~25-40%), and outputs
 * BOTH a raw binary JPEG Blob (no +33% base64 overhead) and a preview data URL.
 */
export async function compressImageForVision(
  file: File,
  maxDimension = 1280,
  quality = 0.75
): Promise<{ blob: Blob; dataUrl: string; width: number; height: number; sizeBytes: number; mimeType: string }> {
  return new Promise((resolve, reject) => {
    // If it's an SVG, don't rasterize via canvas
    if (file.type.includes('svg')) {
      const reader = new FileReader()
      reader.onload = (e) => {
        const dataUrl = e.target?.result as string
        resolve({
          blob: file,
          dataUrl,
          width: 800,
          height: 600,
          sizeBytes: file.size,
          mimeType: file.type || 'image/svg+xml',
        })
      }
      reader.onerror = reject
      reader.readAsDataURL(file)
      return
    }

    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = (e) => {
      const img = new Image()
      img.onerror = () => reject(new Error('Failed to load image for processing'))
      img.onload = () => {
        let width = img.naturalWidth || img.width
        let height = img.naturalHeight || img.height

        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width)
            width = maxDimension
          } else {
            width = Math.round((width * maxDimension) / height)
            height = maxDimension
          }
        }

        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')

        if (!ctx) {
          const rawUrl = e.target?.result as string
          resolve({
            blob: file,
            dataUrl: rawUrl,
            width,
            height,
            sizeBytes: file.size,
            mimeType: file.type || 'image/jpeg',
          })
          return
        }

        // White background handles transparent PNGs cleanly
        ctx.fillStyle = '#FFFFFF'
        ctx.fillRect(0, 0, width, height)
        ctx.drawImage(img, 0, 0, width, height)

        // Convert to grayscale in-place (works on every browser incl. Safari/iOS WebView)
        try {
          const imgData = ctx.getImageData(0, 0, width, height)
          const d = imgData.data
          for (let i = 0; i < d.length; i += 4) {
            const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
            d[i] = y
            d[i + 1] = y
            d[i + 2] = y
          }
          ctx.putImageData(imgData, 0, 0)
        } catch {
          // Non-fatal: continue with RGB JPEG
        }

        const previewUrl = canvas.toDataURL('image/jpeg', quality)
        canvas.toBlob(
          (blob) => {
            if (blob) {
              resolve({
                blob,
                dataUrl: previewUrl,
                width,
                height,
                sizeBytes: blob.size,
                mimeType: 'image/jpeg',
              })
            } else {
              resolve({
                blob: file,
                dataUrl: previewUrl,
                width,
                height,
                sizeBytes: Math.round((previewUrl.length * 3) / 4),
                mimeType: 'image/jpeg',
              })
            }
          },
          'image/jpeg',
          quality
        )
      }
      img.src = e.target?.result as string
    }
    reader.readAsDataURL(file)
  })
}
