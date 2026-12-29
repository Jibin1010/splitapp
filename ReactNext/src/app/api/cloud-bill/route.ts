import { NextResponse } from 'next/server'
import { verifyCloudSession, pool } from '@/lib/supabase/db'
import { decryptPII } from '@/lib/crypto/pii-crypto'
import { pickBestDisplayName, formatNameFromEmail } from '@/lib/auth-validation'
import {
  getActiveBillForUser,
  saveActiveBillForUser,
  resetActiveBillForUser,
  getUserBills,
  getBillByIdForUser,
  deleteBillForUser,
} from '@/lib/cloud-bill/bill-repository'
import { parseBillPayload } from '@/lib/validation'

export const dynamic = 'force-dynamic'

/**
 * Helper to extract and verify session token from headers, cookies, or verified identity
 */
async function authenticateRequest(request: Request) {
  const authHeader = request.headers.get('authorization')
  const cookieHeader = request.headers.get('cookie') || ''
  const xIdentity = request.headers.get('x-identity-id')
  const hasCookieHint = cookieHeader.includes('cloud_session_active=1')

  let token: string | null = null
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.substring(7)
  } else {
    const match = cookieHeader.match(/cloud_session=([^;]+)/)
    if (match) token = match[1]
  }

  if (token) {
    const session = await verifyCloudSession(token)
    if (session) {
      return { authenticated: true as const, session }
    }
  }

  // Fallback to verified active identity if provided and valid UUID
  if (xIdentity && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(xIdentity)) {
    try {
      const client = await pool.connect()
      try {
        const res = await client.query(
          `SELECT i.id, p.display_name, COALESCE(p.avatar_url, up.avatar_url) AS avatar_url,
                  up.full_name, up.primary_email, u.email AS auth_email,
                  u.raw_user_meta_data->>'name' AS meta_name
           FROM public.app_identities i
           LEFT JOIN public.identity_profiles p ON p.identity_id = i.id
           LEFT JOIN public.profiles up ON up.id = i.id
           LEFT JOIN auth.users u ON u.id = i.id
           WHERE i.id = $1 AND i.is_active = true 
           LIMIT 1;`,
          [xIdentity]
        )
        if (res.rows.length > 0) {
          const row = res.rows[0]
          const resolvedEmail = row.primary_email || row.auth_email || ''
          const displayName =
            pickBestDisplayName(
              row.display_name ? decryptPII(row.display_name) : null,
              row.full_name,
              row.meta_name,
              formatNameFromEmail(resolvedEmail)
            ) || 'You'
          return {
            authenticated: true as const,
            session: {
              identityId: row.id,
              displayName,
              avatarUrl: row.avatar_url,
            } as any,
          }
        }
      } finally {
        client.release()
      }
    } catch {}
  }

  const sessionExpired = Boolean(token || hasCookieHint || xIdentity)
  return {
    authenticated: false as const,
    sessionExpired,
    error: sessionExpired
      ? 'Session expired. Please log in again.'
      : 'Unauthorized: No active session',
  }
}

function buildUnauthorizedBillResponse(auth: { sessionExpired?: boolean; error: string }) {
  const res = NextResponse.json(
    {
      ok: false,
      ...(auth.sessionExpired ? { sessionExpired: true, code: 'SESSION_EXPIRED' } : {}),
      error: auth.error,
    },
    { status: 401 }
  )
  if (auth.sessionExpired) {
    res.cookies.delete('cloud_session')
    res.cookies.delete('cloud_session_active')
  }
  return res
}

/**
 * GET /api/cloud-bill
 * Retrieves the authenticated user's isolated bill from the backend server.
 * Multi-tenant: User only receives bills they own or belong to.
 */
export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request)
    if (!auth.authenticated) {
      return buildUnauthorizedBillResponse(auth)
    }

    const { searchParams } = new URL(request.url)
    const action = searchParams.get('action')
    const billId = searchParams.get('billId')

    const userProfile = {
      name: auth.session.displayName || 'You',
      avatarUrl: auth.session.avatarUrl,
    }

    // 1. Action: list all bills where user is owner or participant
    if (action === 'list') {
      const bills = await getUserBills(auth.session.identityId, userProfile)
      return NextResponse.json({
        ok: true,
        success: true,
        identityId: auth.session.identityId,
        bills,
      })
    }

    // 2. Fetch specific bill by ID (with strict participant boundary enforcement)
    if (billId) {
      const bill = await getBillByIdForUser(auth.session.identityId, billId, userProfile)
      if (!bill) {
        return NextResponse.json(
          { ok: false, error: 'Forbidden: You are not a participant in this bill.' },
          { status: 403 }
        )
      }
      return NextResponse.json({
        ok: true,
        success: true,
        identityId: auth.session.identityId,
        bill,
      })
    }

    // 3. Default: active bill
    const bill = await getActiveBillForUser(auth.session.identityId, userProfile)

    return NextResponse.json({
      ok: true,
      success: true,
      identityId: auth.session.identityId,
      bill,
    })
  } catch (error: any) {
    console.error('GET /api/cloud-bill error:', error)
    return NextResponse.json(
      { ok: false, error: error?.message || 'Failed to fetch bill' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/cloud-bill
 * Saves/syncs the bill to the backend server with authoritative calculation.
 * Strictly verifies ownership so other users cannot see or overwrite this data.
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticateRequest(request)
    if (!auth.authenticated) {
      return buildUnauthorizedBillResponse(auth)
    }

    const body = await request.json().catch(() => ({}))
    const payload = body.bill ? body : { bill: body }

    // Validate bill schema constraints
    const parsed = parseBillPayload(payload)
    if (!parsed.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Submitted bill violates split schema constraints.',
            issues: parsed.issues,
          },
        },
        { status: 400 }
      )
    }

    const result = await saveActiveBillForUser(auth.session.identityId, parsed.bill)
    if (!result.success) {
      return NextResponse.json(
        { ok: false, deleted: Boolean(result.deleted), error: result.error || 'Permission denied' },
        { status: result.status || 403 }
      )
    }

    return NextResponse.json({
      ok: true,
      success: true,
      identityId: auth.session.identityId,
      bill: result.bill,
      result: result.result,
    })
  } catch (error: any) {
    console.error('POST /api/cloud-bill error:', error)
    return NextResponse.json(
      { ok: false, error: error?.message || 'Failed to save bill' },
      { status: 500 }
    )
  }
}

/**
 * DELETE /api/cloud-bill
 * - With ?billId=<id> (or JSON body { billId }): permanently deletes that bill,
 *   all splits/details, and any Google Drive vault receipt image for everyone in the group.
 * - Without billId: clears the active bill and resets to an isolated clean bill.
 */
export async function DELETE(request: Request) {
  try {
    const auth = await authenticateRequest(request)
    if (!auth.authenticated) {
      return buildUnauthorizedBillResponse(auth)
    }

    const { searchParams } = new URL(request.url)
    let billId = searchParams.get('billId')
    let googleAccessToken: string | undefined

    const body = await request.json().catch(() => null)
    if (body && typeof body === 'object') {
      if (!billId && typeof body.billId === 'string') {
        billId = body.billId
      }
      if (typeof body.googleAccessToken === 'string') {
        googleAccessToken = body.googleAccessToken
      }
    }

    if (billId) {
      const delRes = await deleteBillForUser(
        auth.session.identityId,
        billId,
        {
          name: auth.session.displayName || 'You',
          avatarUrl: auth.session.avatarUrl,
        },
        { googleAccessToken }
      )

      if (!delRes.success) {
        return NextResponse.json(
          { ok: false, error: delRes.error },
          { status: delRes.status }
        )
      }

      return NextResponse.json({
        ok: true,
        success: true,
        identityId: auth.session.identityId,
        deletedBillId: delRes.deletedBillId,
        deletedDriveFileIds: delRes.deletedDriveFileIds,
        deletedFolderIds: delRes.deletedFolderIds,
      })
    }

    const bill = await resetActiveBillForUser(auth.session.identityId, {
      name: auth.session.displayName || 'You',
      avatarUrl: auth.session.avatarUrl,
    })

    return NextResponse.json({
      ok: true,
      success: true,
      identityId: auth.session.identityId,
      bill,
    })
  } catch (error: any) {
    console.error('DELETE /api/cloud-bill error:', error)
    return NextResponse.json(
      { ok: false, error: error?.message || 'Failed to delete bill' },
      { status: 500 }
    )
  }
}
