// @vitest-environment node
import {expect, it, vi} from 'vitest'
import { NextRequest } from 'next/server'
import { buildNameIndex } from '@/lib/name-directory'
import { GET } from '@/app/api/users/search/route'
import { pool, verifyCloudSession } from '@/lib/supabase/db'
import { encryptPII } from '@/lib/crypto/pii-crypto'

vi.mock('@/lib/supabase/db', () => ({
  pool: { query: vi.fn() },
  verifyCloudSession: vi.fn(),
}))

it('matches inside any word, including single characters and reversed tokens', () => {
  const find=buildNameIndex(['Maya', 'Arjun', 'Neha', 'John', 'A', 'Chandran Dev', 'Ravi', 'Maya'].map((name,i)=>({name,id:String(i)})))
  expect(find('a',0,20).results.map(r=>r.name)).toEqual(['A','Arjun','Chandran Dev','Maya','Maya','Neha','Ravi'])
  expect(find('  DEv  AnD ',0,20).results.map(r=>r.name)).toEqual(['Chandran Dev'])
  expect(find('ha',0,20).results.map(r=>r.name)).toEqual(['Chandran Dev','Neha'])
  expect(find('👀',0,20).results).toEqual([])
})

it('paginates beyond 150, including when many candidates fail the substring check',()=>{
  const records=Array.from({length:400},(_,i)=>({name:i%2?'Maya':'Amy',id:String(i)}))
  const find=buildNameIndex(records)
  let offset:number|null=0
  const ids = new Set<string>()
  while (offset!==null) {
    const page: ReturnType<typeof find> = find('ay',offset,20)
    for(const p of page.results) {expect(p.name).toBe('Maya');expect(ids.has(p.id)).toBe(false);ids.add(p.id)}
    offset=page.nextOffset
  }
  expect(ids.size).toBe(200)
})

it('protects the route, retries failures, shares refreshes and returns only profile fields', async()=>{
  const request=(offset=0)=>new NextRequest('https://localhost/api/users/search?mode=names&q=a&limit=1&offset='+offset,
    {headers:{authorization:'Bearer fixture'}})
  expect((await GET(request())).status).toBe(401)
  expect(pool.query).not.toHaveBeenCalled()
  vi.mocked(verifyCloudSession).mockResolvedValue({identityId:'fixture'} as any)
  expect((await GET(request(-1))).status).toBe(400)
  vi.mocked(pool.query).mockRejectedValueOnce(new Error('test') as never)
  expect((await GET(request())).status).toBe(503)
  vi.mocked(pool.query).mockResolvedValue({rows:[
    {id:'1',name:encryptPII('Maya'),phone:'hidden'},
    {id:'2',name:'Nina'},
    {id:'3',name:'a@example.com'},
    {id:'4',name:'enc:v1:bad'},
  ]} as never)
  const responses=await Promise.all([GET(request()),GET(request(1))])
  expect(pool.query).toHaveBeenCalledTimes(2)
  expect(await responses[0].json()).toEqual({ok:true,results:[{id:'1',name:'Maya',source:'database'}],nextOffset:1})
  expect((await responses[1].json()).results[0].name).toBe('Nina')
})
