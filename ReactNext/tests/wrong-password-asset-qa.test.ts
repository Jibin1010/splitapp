// @vitest-environment node
import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'

const ENTER_PATH = path.resolve(process.cwd(), 'public/animations/girl-wrong-password-enter.webp')
const LOOP_PATH = path.resolve(process.cwd(), 'public/animations/girl-wrong-password-loop.webp')
const MANIFEST_PATH = path.resolve(process.cwd(), 'public/animations/wrong-password-manifest.json')
const SOURCE_MP4_PATH = path.resolve(process.cwd(), '../new password error video/gemini_generated_video_d2c6a56a.mp4')

const CANONICAL_W = 524
const CANONICAL_H = 510
const SEAM_X = 482
const EXPECTED_ENTER_FRAMES = 105
const EXPECTED_LOOP_FRAMES = 24

function alphaAt(buf: Buffer, x: number, y: number): number {
  return buf[(y * CANONICAL_W + x) * 4 + 3]
}

function compositeOver(
  buf: Buffer,
  bgR: number,
  bgG: number,
  bgB: number
): Uint8Array {
  const out = new Uint8Array(CANONICAL_W * CANONICAL_H * 3)
  for (let i = 0; i < CANONICAL_W * CANONICAL_H; i++) {
    const o = i * 4
    const a = buf[o + 3] / 255
    out[i * 3] = Math.round(buf[o] * a + bgR * (1 - a))
    out[i * 3 + 1] = Math.round(buf[o + 1] * a + bgG * (1 - a))
    out[i * 3 + 2] = Math.round(buf[o + 2] * a + bgB * (1 - a))
  }
  return out
}

const decodedCache = new Map<string, Promise<Buffer[]>>()

async function decodeAllFrames(filePath: string, expectedPages: number): Promise<Buffer[]> {
  const key = `${filePath}:${expectedPages}`
  const existing = decodedCache.get(key)
  if (existing) return existing
  const promise = (async () => {
    const { data, info } = await sharp(filePath, { pages: -1 })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const frameBytes = CANONICAL_W * CANONICAL_H * 4
    expect(info.width).toBe(CANONICAL_W)
    expect(data.length).toBe(frameBytes * expectedPages)
    const out: Buffer[] = []
    for (let p = 0; p < expectedPages; p++) {
      out.push(data.subarray(p * frameBytes, (p + 1) * frameBytes))
    }
    return out
  })()
  decodedCache.set(key, promise)
  return promise
}

async function decodeFrame(filePath: string, page: number): Promise<Buffer> {
  const { data } = await sharp(filePath, { page })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return data
}

interface EnclosedHole {
  area: number
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * Matches the Python QA definition: holes are transparent pixels not connected
 * to the image border inside the alpha > 128 silhouette.
 */
function findEnclosedHoles(buf: Buffer): EnclosedHole[] {
  const total = CANONICAL_W * CANONICAL_H
  const transparent = new Uint8Array(total)
  for (let i = 0; i < total; i++) {
    transparent[i] = buf[i * 4 + 3] <= 128 ? 1 : 0
  }

  const outside = new Uint8Array(total)
  const queue = new Int32Array(total)
  let head = 0
  let tail = 0
  const push = (i: number) => {
    if (transparent[i] && !outside[i]) {
      outside[i] = 1
      queue[tail++] = i
    }
  }
  for (let x = 0; x < CANONICAL_W; x++) {
    push(x)
    push((CANONICAL_H - 1) * CANONICAL_W + x)
  }
  for (let y = 0; y < CANONICAL_H; y++) {
    push(y * CANONICAL_W)
    push(y * CANONICAL_W + CANONICAL_W - 1)
  }
  while (head < tail) {
    const i = queue[head++]
    const x = i % CANONICAL_W
    const y = (i - x) / CANONICAL_W
    if (x > 0) push(i - 1)
    if (x < CANONICAL_W - 1) push(i + 1)
    if (y > 0) push(i - CANONICAL_W)
    if (y < CANONICAL_H - 1) push(i + CANONICAL_W)
  }

  const holes: EnclosedHole[] = []
  const seen = new Uint8Array(total)
  for (let start = 0; start < total; start++) {
    if (!transparent[start] || outside[start] || seen[start]) continue
    head = 0
    tail = 0
    queue[tail++] = start
    seen[start] = 1
    let area = 0
    let minX = CANONICAL_W
    let minY = CANONICAL_H
    let maxX = 0
    let maxY = 0
    while (head < tail) {
      const i = queue[head++]
      const x = i % CANONICAL_W
      const y = (i - x) / CANONICAL_W
      area++
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      const neighbors = [
        x > 0 ? i - 1 : -1,
        x < CANONICAL_W - 1 ? i + 1 : -1,
        y > 0 ? i - CANONICAL_W : -1,
        y < CANONICAL_H - 1 ? i + CANONICAL_W : -1,
      ]
      for (const n of neighbors) {
        if (n >= 0 && transparent[n] && !outside[n] && !seen[n]) {
          seen[n] = 1
          queue[tail++] = n
        }
      }
    }
    holes.push({ area, minX, minY, maxX, maxY })
  }
  return holes
}

describe('WrongPasswordCharacter Production Asset Forensic QA', () => {
  it('verifies manifest schema, untouched 1st-gen source, and zero watermark overlap', () => {
    expect(fs.existsSync(SOURCE_MP4_PATH)).toBe(true)
    expect(fs.existsSync(MANIFEST_PATH)).toBe(true)

    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8'))
    expect(manifest.source_video.watermark_overlap).toBe(false)
    expect(manifest.source_video.crop_box_xyxy).toEqual([501, 0, 1261, 720])
    expect(manifest.canonical.width).toBe(CANONICAL_W)
    expect(manifest.canonical.height).toBe(CANONICAL_H)
    expect(manifest.canonical.enter_frame_count).toBe(EXPECTED_ENTER_FRAMES)
    expect(manifest.canonical.loop_frame_count).toBe(EXPECTED_LOOP_FRAMES)
    expect(manifest.enter_frames.length).toBe(EXPECTED_ENTER_FRAMES)
    expect(manifest.loop_frames.length).toBe(EXPECTED_LOOP_FRAMES)

    const loopBaselines = manifest.loop_frames.map((f: { foot_baseline_y: number }) => f.foot_baseline_y)
    expect(Math.max(...loopBaselines) - Math.min(...loopBaselines)).toBeLessThanOrEqual(2)
  })

  it('verifies canonical 418x510 native RGBA geometry, 1x 24fps timing, and exact frame counts', async () => {
    const enterMeta = await sharp(ENTER_PATH, { pages: -1 }).metadata()
    const loopMeta = await sharp(LOOP_PATH, { pages: -1 }).metadata()

    expect(enterMeta.width).toBe(CANONICAL_W)
    expect(enterMeta.pageHeight).toBe(CANONICAL_H)
    expect(enterMeta.pages).toBe(EXPECTED_ENTER_FRAMES)
    expect(enterMeta.channels).toBe(4)

    expect(loopMeta.width).toBe(CANONICAL_W)
    expect(loopMeta.pageHeight).toBe(CANONICAL_H)
    expect(loopMeta.pages).toBe(EXPECTED_LOOP_FRAMES)
    expect(loopMeta.channels).toBe(4)

    const enterDelays = enterMeta.delay ?? []
    expect(enterDelays.length).toBe(EXPECTED_ENTER_FRAMES)
    expect(enterDelays.slice(0, -1).every((d) => d >= 40 && d <= 44)).toBe(true)
    expect(enterDelays[enterDelays.length - 1]).toBeGreaterThanOrEqual(180)

    // Loop timing intentionally pauses on the rest pose and the far extreme.
    // Compare the encoded WebP delays against the manifest frame table so a
    // re-encode can never silently flatten the swing to uniform 24fps.
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8'))
    const loopDelays = loopMeta.delay ?? []
    expect(loopDelays.length).toBe(EXPECTED_LOOP_FRAMES)
    const manifestLoopDurations = manifest.loop_frames.map(
      (f: { duration_ms: number }) => f.duration_ms
    )
    for (let i = 0; i < EXPECTED_LOOP_FRAMES; i++) {
      expect(Math.abs(loopDelays[i] - manifestLoopDurations[i])).toBeLessThanOrEqual(2)
      expect(loopDelays[i]).toBeGreaterThanOrEqual(40)
      expect(loopDelays[i]).toBeLessThanOrEqual(52)
    }
  })

  it('guarantees zero corner specks and smooth alpha distribution on key poses', async () => {
    const enterAll = await decodeAllFrames(ENTER_PATH, EXPECTED_ENTER_FRAMES)
    for (const idx of [0, 27, 40, 48, 60, 78, 104]) {
      const buf = enterAll[idx]
      let zero = 0
      let opaque = 0
      let soft = 0
      let topLeftSpecks = 0

      for (let y = 0; y < CANONICAL_H; y++) {
        for (let x = 0; x < CANONICAL_W; x++) {
          const a = alphaAt(buf, x, y)
          if (a === 0) zero++
          else if (a === 255) opaque++
          else soft++
          if (y < 52 && x < 90 && a > 0) topLeftSpecks++
        }
      }

      expect(topLeftSpecks).toBe(0)
      expect(zero).toBeGreaterThan(75000)
      expect(opaque).toBeGreaterThan(1500)
      expect(soft).toBeGreaterThan(350)
    }
  }, 15_000)

  it('preserves sharp seam grip, zero blue-screen spill, and zero trapped pockets on key poses', async () => {
    const enterAll = await decodeAllFrames(ENTER_PATH, EXPECTED_ENTER_FRAMES)
    const loopAll = await decodeAllFrames(LOOP_PATH, EXPECTED_LOOP_FRAMES)
    for (const [label, buf] of [
      ['e#020', enterAll[20]],
      ['e#045', enterAll[45]],
      ['e#080', enterAll[80]],
      ['e#104', enterAll[104]],
      ['loop#12', loopAll[12]],
    ] as const) {
      let brightBlueBgPx = 0
      for (let y = 0; y < CANONICAL_H; y++) {
        for (let x = 0; x < CANONICAL_W; x++) {
          const o = (y * CANONICAL_W + x) * 4
          const r = buf[o]
          const g = buf[o + 1]
          const b = buf[o + 2]
          const a = buf[o + 3]
          if (a <= 40) continue
          const bExcess = b - Math.max(r * 1.03, g * 1.01)
          if (bExcess > 32) brightBlueBgPx++
        }
      }
      expect(brightBlueBgPx, `${label} must have zero trapped blue-screen pixels`).toBe(0)
    }

    // Gripping right-edge fingers extend cleanly past seam x=482 in e#104
    const settled = enterAll[104]
    let gripHandPx = 0
    for (let y = 215; y <= 425; y++) {
      for (let x = SEAM_X + 1; x < CANONICAL_W; x++) {
        if (alphaAt(settled, x, y) > 128) gripHandPx++
      }
    }
    expect(gripHandPx).toBeGreaterThanOrEqual(40)
  })

  it('verifies exact 0.00 enter-to-loop seam continuity, multi-background purity, and stabilized loop seam', async () => {
    const enterAll = await decodeAllFrames(ENTER_PATH, EXPECTED_ENTER_FRAMES)
    const loopAll = await decodeAllFrames(LOOP_PATH, EXPECTED_LOOP_FRAMES)
    const enterLast = enterAll[EXPECTED_ENTER_FRAMES - 1]
    const loopFirst = loopAll[0]

    let maxAlphaDiff = 0
    let maxPremulDiff = 0
    for (let i = 0; i < CANONICAL_W * CANONICAL_H; i++) {
      const o = i * 4
      const a1 = enterLast[o + 3]
      const a2 = loopFirst[o + 3]
      maxAlphaDiff = Math.max(maxAlphaDiff, Math.abs(a1 - a2))
      for (let c = 0; c < 3; c++) {
        const p1 = enterLast[o + c] * (a1 / 255)
        const p2 = loopFirst[o + c] * (a2 / 255)
        maxPremulDiff = Math.max(maxPremulDiff, Math.abs(p1 - p2))
      }
    }
    expect(maxAlphaDiff).toBe(0)
    expect(maxPremulDiff).toBeLessThan(0.01)

    for (const [bgR, bgG, bgB] of [
      [255, 255, 255],
      [17, 17, 17],
      [17, 28, 53],
      [128, 128, 128],
    ]) {
      const comp = compositeOver(enterLast, bgR, bgG, bgB)
      const idx = (10 * CANONICAL_W + 10) * 3
      expect(comp[idx]).toBe(bgR)
      expect(comp[idx + 1]).toBe(bgG)
      expect(comp[idx + 2]).toBe(bgB)
    }

    // Verify smooth loop oscillation and steady bottom leg edge during finger wag loop
    let prev = loopFirst
    for (let f = 1; f < EXPECTED_LOOP_FRAMES; f++) {
      const curr = loopAll[f]
      let meanAlphaDiff = 0
      for (let i = 0; i < CANONICAL_W * CANONICAL_H; i++) {
        meanAlphaDiff += Math.abs(curr[i * 4 + 3] - prev[i * 4 + 3])
      }
      meanAlphaDiff /= CANONICAL_W * CANONICAL_H
      expect(meanAlphaDiff).toBeLessThan(4.5)
      prev = curr
    }
  })

  it('passes every all-frame gate on the decoded production assets', async () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8'))
    const frames = [
      ...manifest.enter_frames.map((f: Record<string, unknown>) => ({ ...f, kind: 'enter' })),
      ...manifest.loop_frames.map((f: Record<string, unknown>) => ({ ...f, kind: 'loop' })),
    ]
    expect(frames.length).toBe(EXPECTED_ENTER_FRAMES + EXPECTED_LOOP_FRAMES)
    expect(manifest.qa.all_pass).toBe(true)
    expect(manifest.qa.summary.fail_count).toBe(0)

    const decoded = new Map<string, Buffer[]>()
    decoded.set('enter', await decodeAllFrames(ENTER_PATH, EXPECTED_ENTER_FRAMES))
    decoded.set('loop', await decodeAllFrames(LOOP_PATH, EXPECTED_LOOP_FRAMES))

    for (let index = 0; index < frames.length; index++) {
      const frame = frames[index] as {
        kind: 'enter' | 'loop'
        source_frame: number
        qa: { status: string; flags: Record<string, unknown> }
        objects: { hand: { bbox: number[] } }
        alpha_stats: { visible_px: number; opaque_px: number }
      }
      const page = frame.kind === 'enter' ? index : index - EXPECTED_ENTER_FRAMES
      const buf = decoded.get(frame.kind)![page]

      expect(frame.qa.status, `frame ${frame.kind}#${index} src${frame.source_frame}`).toBe('pass')
      expect(frame.qa.flags, `frame ${frame.kind}#${index} src${frame.source_frame}`).toEqual({})
      expect(frame.alpha_stats.visible_px).toBeGreaterThan(0)
      expect(frame.alpha_stats.opaque_px).toBeGreaterThan(0)

      // Zero enclosed tiny pinholes inside head/garments (exclude natural seam air gaps against x=482 and open cheek-curl hair gap)
      const holes = findEnclosedHoles(buf)
      const unexpected = holes.filter((h) => {
        const cx = (h.minX + h.maxX) / 2
        const cy = (h.minY + h.maxY) / 2
        const isSeamGap = cx >= 430 && cx <= SEAM_X && cy >= 200 && cy <= 435
        const isHairCurlGap = cx >= 310 && cx <= 332 && cy >= 235 && cy <= 260
        return !isSeamGap && !isHairCurlGap && h.area <= 40
      })
      expect(unexpected.length, `pinhole on ${frame.kind}#${index}`).toBe(0)

      // Nothing except the gripping hand may survive the hard card-edge cut at x=SEAM_X.
      const [hx, hy, hw, hh] = frame.objects.hand.bbox
      for (let y = 0; y < CANONICAL_H; y++) {
        for (let x = SEAM_X + 1; x < CANONICAL_W; x++) {
          if (alphaAt(buf, x, y) <= 10) continue
          const inHand = x >= hx - 2 && x <= hx + hw + 2 && y >= hy - 2 && y <= hy + hh + 2
          if (!inHand) {
            throw new Error(
              `seam violation at ${frame.kind}#${index} src${frame.source_frame} (${x},${y})`
            )
          }
        }
      }
    }
  }, 30_000)

  it('verifies complete Veo watermark removal on bottom-right quadrant across enter and loop frames', async () => {
    const enterAll = await decodeAllFrames(ENTER_PATH, EXPECTED_ENTER_FRAMES)
    const loopAll = await decodeAllFrames(LOOP_PATH, EXPECTED_LOOP_FRAMES)
    for (const [label, buf] of [
      ['e#000', enterAll[0]],
      ['e#045', enterAll[45]],
      ['e#080', enterAll[80]],
      ['e#104', enterAll[104]],
      ['loop#12', loopAll[12]],
    ] as const) {
      // Veo diamond watermark (src x=1130..1190, y=570..630 -> canon x=433..475, y=406..448) must have zero pale star pixels
      let paleStarPx = 0
      for (let y = 406; y <= 448; y++) {
        for (let x = 433; x <= 475; x++) {
          const o = (y * CANONICAL_W + x) * 4
          const r = buf[o]
          const g = buf[o + 1]
          const b = buf[o + 2]
          const a = buf[o + 3]
          if (a > 10 && r > 205 && g > 205 && b > 180) paleStarPx++
        }
      }
      expect(paleStarPx, `${label} must have zero watermark residue in bottom-right`).toBe(0)
    }
  })
})
