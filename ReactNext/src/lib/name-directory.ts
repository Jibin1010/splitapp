import { decryptPII, isEncryptedPII } from '@/lib/crypto/pii-crypto'
import { pool } from '@/lib/supabase/db'

type Profile = { id: string; name: string; photo?: string }
const normalize = (text: string) => text.trim().replace(/\s+/gu, ' ').toLowerCase()

// Keep one ordered list per distinct character. Even a one-letter search
// works without a full directory scan, and longer searches start with the
// least common character before verifying the actual substring(s).
export function buildNameIndex(profiles: Profile[]) {
  const entries = profiles.map(person => ({ person, key: normalize(person.name) }))
  entries.sort((a, b) => a.key === b.key
    ? a.person.id.localeCompare(b.person.id) : a.key < b.key ? -1 : 1)
  const byCharacter = new Map<string, number[]>()
  entries.forEach(({key}, index) => {
    for (const ch of new Set(key)) {
      if (ch === ' ') continue
      const list = byCharacter.get(ch)
      if (list) list.push(index)
      else byCharacter.set(ch, [index])
    }
  })

  return (input: string, offset: number, limit: number) => {
    const q = normalize(input)
    const tokens = q.split(' ')
    let candidates: number[] | undefined
    for (const ch of q) {
      if (ch === ' ') continue
      const list = byCharacter.get(ch)
      if (!list) return { results: [], nextOffset: null }
      if (!candidates || list.length < candidates.length) candidates = list
    }

    const results = []
    const list = candidates ?? []
    // Cursor refers to the sorted candidate list, so paging never repeats
    // the substring checks for previous pages.
    for (let i = offset; i < list.length; i++) {
      const {person, key} = entries[list[i]]
      if (!tokens.every(token => key.includes(token))) continue
      if (results.length === limit) return { results, nextOffset: i }
      results.push({ ...person, source: 'database' as const })
    }
    return { results, nextOffset: null }
  }
}

async function loadIndex() {
  // The stored display name is encrypted. Build the in-memory index once
  // per refresh, never on the phone. Do not include login emails or phones.
  const {rows} = await pool.query<Profile>(`
    SELECT p.identity_id AS id, p.display_name AS name,
           CASE WHEN length(p.avatar_url) <= 2048 THEN p.avatar_url END AS photo
    FROM public.identity_profiles p
    JOIN public.app_identities i ON i.id = p.identity_id
    WHERE i.is_active AND p.display_name IS NOT NULL
  `)
  const profiles: Profile[] = []
  for (const row of rows) {
    const name = decryptPII(row.name).trim()
    if (!name || isEncryptedPII(name) || name.includes('@') || /^\+?[\d ()-]{7,}$/.test(name)) continue
    profiles.push({ id: row.id, name, photo: row.photo || undefined })
  }
  return buildNameIndex(profiles)
}

let snapshot: ReturnType<typeof loadIndex> | undefined
let expires = 0

export async function searchNames(input: string, offset: number, limit: number) {
  if (!snapshot || Date.now() >= expires) {
    expires = Date.now() + 60_000
    const pending = loadIndex()
    snapshot = pending
    pending.catch(() => { if (snapshot === pending) snapshot = undefined })
  }
  return (await snapshot)(input, offset, limit)
}
