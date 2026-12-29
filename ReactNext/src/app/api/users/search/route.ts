import { NextRequest, NextResponse } from 'next/server'
import { searchNames } from '@/lib/name-directory'
import { searchUsers } from '@/lib/user-search'
import { verifyCloudSession } from '@/lib/supabase/db'

export const dynamic = 'force-dynamic'

/**
 * Helper to authenticate incoming requests via Authorization header or cloud_session cookie.
 * Closes the endpoint to unauthenticated public visitors / scrapers.
 */
async function authenticateRequest(req: NextRequest) {
  const authHeader = req.headers.get('authorization')
  const cookieToken = req.cookies.get('cloud_session')?.value
  let token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : cookieToken
  if (!token) {
    const cookieHeader = req.headers.get('cookie') || ''
    const match = cookieHeader.match(/cloud_session=([^;]+)/)
    if (match) token = match[1]
  }

  if (!token) {
    return {
      authenticated: false as const,
      error: 'Unauthorized: Authentication required to search user directory. Please log in.',
    }
  }

  const session = await verifyCloudSession(token)
  if (!session) {
    return {
      authenticated: false as const,
      error: 'Unauthorized: Session invalid or expired. Please log in again.',
    }
  }

  return { authenticated: true as const, session }
}

/**
 * GET /api/users/search?q=<query>&limit=<1-20>&exclude=<name1,name2>
 *
 * 5 Lakh User Architecture Search Endpoint:
 * - Strict Authentication: Rejects unauthenticated callers with 401 Unauthorized
 * - 250ms debounced frontend query recipient
 * - PostgreSQL Partial B-Tree + Trigram GIN indexed lookup (< 2.5ms)
 * - Server-side LRU In-Memory Cache (0.05ms on cache hit)
 * - Strict LIMIT 10 (max 20) to prevent network bloat
 */
export async function GET(req: NextRequest) {
  try {
    // 1. Strict Access Control: Reject unauthenticated callers (401 Unauthorized)
    const auth = await authenticateRequest(req)
    if (!auth.authenticated) {
      return NextResponse.json(
        {
          ok: false,
          error: auth.error,
          results: [],
        },
        { status: 401 }
      )
    }

    const { searchParams } = new URL(req.url)
    const query = searchParams.get('q') || searchParams.get('query') || ''
    const limit = Math.max(1, Math.min(Number(searchParams.get('limit')) || 10, 20))
    const rawExclude = searchParams.get('exclude') || ''
    const excludeNames = rawExclude
      ? rawExclude
          .split(',')
          .map((n) => n.trim())
          .filter(Boolean)
      : []

    if (!query.trim()) {
      return NextResponse.json({
        ok: true,
        query: '',
        count: 0,
        executionTimeMs: 0,
        cached: false,
        results: [],
      })
    }

    // Display-name lookup for the guest sheet. The existing phone and
    // demo search stays separate, including its response shape.
    if (searchParams.get('mode') === 'names') {
      const offset = Number(searchParams.get('offset') || 0)
      if (!Number.isSafeInteger(offset) || offset < 0 || query.length > 128) {
        return NextResponse.json({ ok: false, error: 'Invalid search' }, { status: 400 })
      }
      try {
        const page = await searchNames(query, offset, Math.floor(limit))
        return NextResponse.json({ ok: true, ...page }, {
          headers: { 'Cache-Control': 'private, no-store' },
        })
      } catch {
        return NextResponse.json({ ok: false, error: 'Directory unavailable' }, { status: 503 })
      }
    }

    const { results, executionTimeMs, cached } = await searchUsers(query, {
      limit,
      excludeNames,
    })

    return NextResponse.json(
      {
        ok: true,
        query,
        count: results.length,
        executionTimeMs,
        cached,
        results,
      },
      {
        headers: {
          'X-Cache': cached ? 'HIT' : 'MISS',
          'Server-Timing': `search;dur=${executionTimeMs}`,
        },
      }
    )
  } catch (error: any) {
    console.error('Error in /api/users/search:', error)
    return NextResponse.json(
      {
        ok: false,
        error: error?.message || 'Failed to search users',
        results: [],
      },
      { status: 500 }
    )
  }
}
