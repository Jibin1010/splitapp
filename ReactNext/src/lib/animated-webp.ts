'use client'

import * as React from 'react'

export function useWindowBooleanEvent(
  eventName: string,
  detailKey: string
): { active: boolean; nonce: number } {
  const [state, setState] = React.useState<{ active: boolean; nonce: number }>({
    active: false,
    nonce: 0,
  })

  React.useEffect(() => {
    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail as Record<string, unknown> | undefined
      const val = detail?.[detailKey]
      const incomingNonce = typeof detail?.nonce === 'number' ? detail.nonce : undefined
      if (typeof val === 'boolean') {
        setState((prev) => ({
          active: val,
          nonce: incomingNonce ?? (val ? prev.nonce + 1 : prev.nonce),
        }))
      }
    }

    window.addEventListener(eventName, onEvent)
    return () => {
      window.removeEventListener(eventName, onEvent)
    }
  }, [eventName, detailKey])

  return state
}

const webpBlobCache = new Map<string, Promise<Blob | null>>()
const webpUrlCache = new Map<string, Promise<string | null>>()

/**
 * Fetches and caches a WebP animation Blob in memory (outside Vitest) so
 * React StrictMode remounts and dev-server `no-store` headers never re-download
 * multi-megabyte lossless WebPs on trigger.
 */
export function prefetchWebpBlob(url: string): Promise<Blob | null> {
  if (typeof fetch !== 'function') return Promise.resolve(null)
  if (process.env.NODE_ENV === 'test') {
    return fetch(url)
      .then((r) => r.blob())
      .catch(() => null)
  }
  let cached = webpBlobCache.get(url)
  if (!cached) {
    cached = fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .catch(() => {
        webpBlobCache.delete(url)
        return null
      })
    webpBlobCache.set(url, cached)
  }
  return cached
}

/**
 * Preloads a WebP animation into a stable object URL and fully decodes its
 * first frame while the page is idle. Callers can mount it instantly on an
 * error event instead of fetching multi-megabyte assets at trigger time.
 *
 * Object URLs are cached for the life of the document and intentionally never
 * revoked: the decoded image data stays warm across remounts and StrictMode.
 */
export function preloadWebpUrl(url: string): Promise<string | null> {
  if (typeof window === 'undefined') return Promise.resolve(null)

  const cached = webpUrlCache.get(url)
  if (cached) return cached

  const pending = prefetchWebpBlob(url)
    .then(async (blob) => {
      const src = blob ? URL.createObjectURL(blob) : url
      if (process.env.NODE_ENV !== 'test' && typeof Image !== 'undefined') {
        const preload = new Image()
        preload.src = src
        if (typeof preload.decode === 'function') {
          await preload.decode().catch(() => {})
        }
      }
      return src
    })
    .catch(() => url)
  webpUrlCache.set(url, pending)
  return pending
}

export function preloadWebpBlob(
  url: string,
  setter: (src: string | null) => void,
  revokedUrls: string[],
  isCancelled: () => boolean
) {
  prefetchWebpBlob(url)
    .then((blob) => {
      if (isCancelled()) return
      if (!blob) {
        setter(url)
        return
      }
      const blobUrl = URL.createObjectURL(blob)
      revokedUrls.push(blobUrl)
      if (
        typeof window !== 'undefined' &&
        typeof Image !== 'undefined' &&
        process.env.NODE_ENV !== 'test'
      ) {
        const preImg = new Image()
        preImg.src = blobUrl
        // Cap decode wait at 80ms so multi-frame lossless WebPs never stall mounting
        Promise.race([
          preImg.decode().catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 80)),
        ]).finally(() => {
          if (!isCancelled()) setter(blobUrl)
        })
      } else {
        setter(blobUrl)
      }
    })
    .catch(() => {
      if (!isCancelled()) setter(url)
    })
}
