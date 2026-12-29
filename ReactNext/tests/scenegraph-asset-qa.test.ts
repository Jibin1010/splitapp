// @vitest-environment node
import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'

const ANIMATIONS_DIR = path.resolve(process.cwd(), 'public/animations')

interface TimelineSpec {
  file: string
  count: number
  totalMs: number
}

interface CaseSpec {
  id: string
  label: string
  width: number
  height: number
  manifestFile: string
  enter: TimelineSpec
  loop: TimelineSpec
  preserveHoleRegions: Array<[number, number, number, number]>
  watermarkBox?: [number, number, number, number]
  maxSourceMaeOpaque: number
}

const CASES: CaseSpec[] = [
  {
    id: 'peek',
    label: 'Peeking girl',
    width: 340,
    height: 416,
    manifestFile: 'peek-manifest.json',
    enter: { file: 'girl-peek-enter.webp', count: 151, totalMs: 6342 },
    loop: { file: 'girl-peek-loop.webp', count: 74, totalMs: 3566 },
    preserveHoleRegions: [[250, 307, 190, 248]],
    maxSourceMaeOpaque: 0.2,
  },
  {
    id: 'eyes-closed',
    label: 'Eyes-closed girl',
    width: 340,
    height: 416,
    manifestFile: 'eyes-closed-manifest.json',
    enter: { file: 'girl-eyes-closed-enter.webp', count: 64, totalMs: 2688 },
    loop: { file: 'girl-eyes-closed-loop.webp', count: 96, totalMs: 4210 },
    preserveHoleRegions: [[250, 307, 190, 248]],
    maxSourceMaeOpaque: 0.2,
  },
  {
    id: 'success-password',
    label: 'Success-password girl',
    width: 526,
    height: 692,
    manifestFile: 'success-password-manifest.json',
    enter: { file: 'girl-success-enter.webp', count: 145, totalMs: 6248 },
    loop: { file: 'girl-success-loop.webp', count: 16, totalMs: 1396 },
    preserveHoleRegions: [
      [200, 245, 492, 590],
      [310, 345, 550, 615],
      [103, 150, 346, 392],
    ],
    // Source crop x=626..1152, y=28..720; watermark x=1120..1280, y=575..720.
    watermarkBox: [494, 547, 526, 692],
    maxSourceMaeOpaque: 0.2,
  },
]

interface EnclosedHole {
  area: number
  centroidX: number
  centroidY: number
}

/**
 * Matches the Python QA definition: a hole is a transparent pixel
 * (alpha <= 128) that is not connected to the image border inside the
 * alpha > 128 silhouette.
 */
function findEnclosedHoles(buf: Buffer, width: number, height: number): EnclosedHole[] {
  const total = width * height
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
  for (let x = 0; x < width; x++) {
    push(x)
    push((height - 1) * width + x)
  }
  for (let y = 0; y < height; y++) {
    push(y * width)
    push(y * width + width - 1)
  }
  while (head < tail) {
    const i = queue[head++]
    const x = i % width
    const y = (i - x) / width
    if (x > 0) push(i - 1)
    if (x < width - 1) push(i + 1)
    if (y > 0) push(i - width)
    if (y < height - 1) push(i + width)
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
    let sumX = 0
    let sumY = 0
    while (head < tail) {
      const i = queue[head++]
      const x = i % width
      const y = (i - x) / width
      area++
      sumX += x
      sumY += y
      const neighbors = [
        x > 0 ? i - 1 : -1,
        x < width - 1 ? i + 1 : -1,
        y > 0 ? i - width : -1,
        y < height - 1 ? i + width : -1,
      ]
      for (const n of neighbors) {
        if (n >= 0 && transparent[n] && !outside[n] && !seen[n]) {
          seen[n] = 1
          queue[tail++] = n
        }
      }
    }
    holes.push({ area, centroidX: sumX / area, centroidY: sumY / area })
  }
  return holes
}

async function decodeFrame(filePath: string, page: number): Promise<Buffer> {
  const { data } = await sharp(filePath, { page })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return data
}

function sha256(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

function meanAbsDiff(a: Buffer, b: Buffer): number {
  let sum = 0
  for (let i = 3; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i])
  }
  return sum / (a.length / 4)
}

describe('Peeking girl clean-plate regression', () => {
  it('keeps the early intro hand solid instead of hollowing it against the plate', async () => {
    const enterPath = path.join(ANIMATIONS_DIR, CASES[0].enter.file)
    for (const [page, minimumOpaque] of [
      [3, 350],
      [4, 600],
    ] as const) {
      const buf = await decodeFrame(enterPath, page)
      let opaque = 0
      for (let i = 3; i < buf.length; i += 4) {
        if (buf[i] === 255) opaque++
      }
      expect(opaque, `peek enter frame ${page} must stay opaque`).toBeGreaterThanOrEqual(
        minimumOpaque
      )
    }
  })
})

describe.each(CASES)('$label production asset forensic QA', (spec) => {
  const manifestPath = path.join(ANIMATIONS_DIR, spec.manifestFile)
  const enterPath = path.join(ANIMATIONS_DIR, spec.enter.file)
  const loopPath = path.join(ANIMATIONS_DIR, spec.loop.file)

  it('matches manifest schema, frame counts, timings, and published bytes', async () => {
    expect(fs.existsSync(manifestPath)).toBe(true)
    expect(fs.existsSync(enterPath)).toBe(true)
    expect(fs.existsSync(loopPath)).toBe(true)

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
    expect(manifest.pipeline_version).toBe('5.1-scenegraph')
    expect(manifest.canonical.width).toBe(spec.width)
    expect(manifest.canonical.height).toBe(spec.height)
    expect(manifest.canonical.enter_frame_count).toBe(spec.enter.count)
    expect(manifest.canonical.loop_frame_count).toBe(spec.loop.count)
    expect(manifest.canonical.enter_total_ms).toBe(spec.enter.totalMs)
    expect(manifest.canonical.loop_total_ms).toBe(spec.loop.totalMs)
    expect(manifest.enter_frames.length).toBe(spec.enter.count)
    expect(manifest.loop_frames.length).toBe(spec.loop.count)

    expect(manifest.qa.all_pass).toBe(true)
    expect(manifest.qa.summary.status).toBe('pass')
    expect(manifest.qa.summary.fail_count).toBe(0)
    expect(manifest.qa.seam.max_alpha_diff).toBe(0)
    expect(manifest.qa.seam.status).toBe('pass')
    expect(manifest.qa.temporal.status).toBe('pass')

    expect(manifest.assets.enter.path).toBe(spec.enter.file)
    expect(manifest.assets.loop.path).toBe(spec.loop.file)
    expect(manifest.assets.enter.sha256).toBe(sha256(enterPath))
    expect(manifest.assets.loop.sha256).toBe(sha256(loopPath))

    const enterMeta = await sharp(enterPath, { pages: -1 }).metadata()
    const loopMeta = await sharp(loopPath, { pages: -1 }).metadata()
    for (const [meta, timeline] of [
      [enterMeta, spec.enter],
      [loopMeta, spec.loop],
    ] as const) {
      expect(meta.width).toBe(spec.width)
      expect(meta.pageHeight).toBe(spec.height)
      expect(meta.pages).toBe(timeline.count)
      expect(meta.channels).toBe(4)
      const delays = meta.delay ?? []
      expect(delays.length).toBe(timeline.count)
      expect(delays.reduce((sum, value) => sum + value, 0)).toBe(timeline.totalMs)
    }
  })

  it(
    'passes every decoded all-frame gate: alpha, holes, timings, seam, and timeline cadence',
    async () => {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
      const enterMeta = await sharp(enterPath, { pages: -1 }).metadata()
      const loopMeta = await sharp(loopPath, { pages: -1 }).metadata()
      const enterDelays = enterMeta.delay ?? []
      const loopDelays = loopMeta.delay ?? []

      const frameEntries = [
        ...manifest.enter_frames.map((frame: Record<string, unknown>) => ({
          ...frame,
          kind: 'enter' as const,
        })),
        ...manifest.loop_frames.map((frame: Record<string, unknown>) => ({
          ...frame,
          kind: 'loop' as const,
        })),
      ]
      expect(frameEntries.length).toBe(spec.enter.count + spec.loop.count)

      const decodedDelays = [...enterDelays, ...loopDelays]
      expect(decodedDelays.length).toBe(frameEntries.length)
      for (let i = 0; i < frameEntries.length; i++) {
        expect(decodedDelays[i], `delay drift at frame ${i}`).toBe(
          frameEntries[i].duration_ms
        )
      }

      let unexpectedHolePx = 0
      let watermarkVisiblePx = 0
      let previousEnter: Buffer | null = null
      let previousLoop: Buffer | null = null
      let enterDiffSum = 0
      let loopDiffSum = 0

      for (let index = 0; index < frameEntries.length; index++) {
        const frame = frameEntries[index] as {
          kind: 'enter' | 'loop'
          source_frame: number
          duration_ms: number
          qa: {
            status: string
            flags: Record<string, unknown>
            source_rgb_mae_opaque: number | null
            watermark_visible_px: number | null
          }
          alpha_stats: { visible_px: number; opaque_px: number; soft_px: number }
        }
        const file = frame.kind === 'enter' ? enterPath : loopPath
        const page = frame.kind === 'enter' ? index : index - spec.enter.count
        const buf = await decodeFrame(file, page)

        expect(frame.qa.status, `${frame.kind}#${page} src${frame.source_frame}`).toBe(
          'pass'
        )
        expect(
          frame.qa.flags,
          `${frame.kind}#${page} src${frame.source_frame}`
        ).toEqual({})
        if (frame.qa.source_rgb_mae_opaque !== null) {
          expect(
            frame.qa.source_rgb_mae_opaque,
            `source fidelity at ${frame.kind}#${page}`
          ).toBeLessThanOrEqual(spec.maxSourceMaeOpaque)
        }

        let visible = 0
        let opaque = 0
        let soft = 0
        for (let i = 3; i < buf.length; i += 4) {
          const a = buf[i]
          if (a > 10) visible++
          if (a === 255) opaque++
          else if (a > 0) soft++
        }
        expect(visible, `empty frame ${frame.kind}#${page}`).toBeGreaterThan(0)
        expect(opaque, `no opaque core ${frame.kind}#${page}`).toBeGreaterThan(0)
        expect(visible).toBe(frame.alpha_stats.visible_px)
        expect(opaque).toBe(frame.alpha_stats.opaque_px)
        expect(soft).toBe(frame.alpha_stats.soft_px)

        const holes = findEnclosedHoles(buf, spec.width, spec.height)
        for (const hole of holes) {
          const preserved = spec.preserveHoleRegions.some(
            ([x0, x1, y0, y1]) =>
              hole.centroidX >= x0 &&
              hole.centroidX <= x1 &&
              hole.centroidY >= y0 &&
              hole.centroidY <= y1
          )
          if (!preserved) unexpectedHolePx += hole.area
        }

        if (spec.watermarkBox) {
          const [x0, y0, x1, y1] = spec.watermarkBox
          for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
              if (buf[(y * spec.width + x) * 4 + 3] > 0) watermarkVisiblePx++
            }
          }
        }

        if (frame.kind === 'enter') {
          if (previousEnter) enterDiffSum += meanAbsDiff(previousEnter, buf)
          previousEnter = buf
        } else {
          if (previousLoop) loopDiffSum += meanAbsDiff(previousLoop, buf)
          previousLoop = buf
        }
      }

      expect(unexpectedHolePx).toBe(0)
      expect(watermarkVisiblePx).toBe(0)

      const enterMean = enterDiffSum / (spec.enter.count - 1)
      const loopMean = loopDiffSum / (spec.loop.count - 1)
      const threshold = Number(manifest.qa.temporal.threshold)
      // The loop must be visually stable; the enter clip legitimately contains
      // fast entrance motion, so only its recorded value is cross-checked.
      expect(loopMean).toBeLessThanOrEqual(threshold)
      expect(Math.abs(enterMean - manifest.qa.temporal.enter_mean_alpha_diff)).toBeLessThan(
        0.05
      )
      expect(Math.abs(loopMean - manifest.qa.temporal.loop_mean_alpha_diff)).toBeLessThan(
        0.05
      )

      const enterLast = await decodeFrame(enterPath, spec.enter.count - 1)
      const loopFirst = await decodeFrame(loopPath, 0)
      let maxAlphaDiff = 0
      let maxPremulDiff = 0
      for (let i = 0; i < spec.width * spec.height; i++) {
        const o = i * 4
        const a1 = enterLast[o + 3]
        const a2 = loopFirst[o + 3]
        maxAlphaDiff = Math.max(maxAlphaDiff, Math.abs(a1 - a2))
        for (let c = 0; c < 3; c++) {
          maxPremulDiff = Math.max(
            maxPremulDiff,
            Math.abs(enterLast[o + c] * (a1 / 255) - loopFirst[o + c] * (a2 / 255))
          )
        }
      }
      expect(maxAlphaDiff).toBe(0)
      expect(maxPremulDiff).toBeLessThan(0.01)
      expect(manifest.qa.seam.max_premultiplied_diff).toBeLessThanOrEqual(maxPremulDiff)
    },
    180_000
  )

  it('preserves the canonical source-frame timeline', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
    const enterFrames = manifest.enter_frames.map(
      (frame: { source_frame: number }) => frame.source_frame
    )
    const loopFrames = manifest.loop_frames.map(
      (frame: { source_frame: number }) => frame.source_frame
    )
    const enterDurations = manifest.enter_frames.map(
      (frame: { duration_ms: number }) => frame.duration_ms
    )
    const loopDurations = manifest.loop_frames.map(
      (frame: { duration_ms: number }) => frame.duration_ms
    )

    if (spec.id === 'peek') {
      expect(enterFrames[0]).toBe(0)
      expect(enterFrames[enterFrames.length - 1]).toBe(150)
      expect(loopFrames[0]).toBe(150)
      expect(loopFrames[1]).toBe(151)
      expect(loopFrames[loopFrames.length - 1]).toBe(151)
      expect(enterDurations.every((value: number) => value === 42)).toBe(true)
      expect(loopDurations[0]).toBe(500)
      expect(loopDurations.slice(1).every((value: number) => value === 42)).toBe(true)
    }

    if (spec.id === 'eyes-closed') {
      expect(enterFrames[0]).toBe(240)
      expect(enterFrames[enterFrames.length - 1]).toBe(286)
      expect(loopFrames[0]).toBe(286)
      expect(loopFrames[1]).toBe(286)
      expect(loopFrames[2]).toBe(287)
      expect(loopFrames[loopFrames.length - 1]).toBe(286)
      expect(enterDurations.every((value: number) => value === 42)).toBe(true)
      expect(loopDurations[0]).toBe(220)
      expect(loopDurations.slice(1).every((value: number) => value === 42)).toBe(true)
    }

    if (spec.id === 'success-password') {
      expect(enterFrames[0]).toBe(0)
      expect(enterFrames[enterFrames.length - 1]).toBe(144)
      expect(enterDurations[enterDurations.length - 1]).toBe(200)
      expect(loopFrames[0]).toBe(144)
      expect(loopFrames[1]).toBe(143)
      expect(loopFrames[loopFrames.length - 1]).toBe(143)
      expect(loopFrames[8]).toBe(136)
      expect(loopDurations[0]).toBe(320)
      expect(loopDurations[8]).toBe(180)
      expect(loopDurations.filter((value: number) => value === 64).length).toBe(14)
    }
  })
})
