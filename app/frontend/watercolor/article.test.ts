// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { around, book, paintedTitle, river, wide } from './article'
import { PAPER, courseAt, type Composition, type Page, type PaintBox } from './compose'
import { Cutter } from './mask'
import { Kind, type RGB, type Rect, type Wash } from './painter'
import { WHOLE } from './picture_core'
import { seeded } from './pigments'

function setRect(element: Element, rect: Rect) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: rect.x,
    y: rect.y,
    left: rect.x,
    top: rect.y,
    right: rect.x + rect.w,
    bottom: rect.y + rect.h,
    width: rect.w,
    height: rect.h,
    toJSON: () => ({}),
  } as DOMRect)
}

function makeBox(name: string, rect: Rect, key = name, element: HTMLElement = document.createElement('div')): PaintBox {
  setRect(element, rect)
  return { name, key, element, ...rect }
}

function makeShell(width: number, height: number): HTMLElement {
  const shell = document.createElement('div')
  setRect(shell, { x: 0, y: 0, w: width, h: height })
  return shell
}

function isValidRgb(rgb: RGB): boolean {
  if (rgb.length !== 3) return false
  for (let i = 0; i < 3; i++) {
    const ch = rgb[i]
    if (!Number.isFinite(ch) || ch < 0 || ch > 1) return false
  }
  return true
}

function expectValidRgb(rgb: RGB) {
  expect(rgb).toHaveLength(3)
  for (const ch of rgb) {
    expect(Number.isFinite(ch)).toBe(true)
    expect(ch).toBeGreaterThanOrEqual(0)
    expect(ch).toBeLessThanOrEqual(1)
  }
}

function expectValidWashes(washes: Wash[]) {
  expect(washes.length).toBeGreaterThan(0)
  for (let i = 0; i < washes.length; i++) {
    const wash = washes[i]
    if (
      !(wash.w > 0) ||
      !(wash.h > 0) ||
      !Number.isFinite(wash.x) ||
      !Number.isFinite(wash.y) ||
      !(wash.density > 0) ||
      !isValidRgb(wash.ink) ||
      !isValidRgb(wash.ink2) ||
      wash.seed.length !== 4
    ) {
      expect(wash.w, `wash[${i}].w`).toBeGreaterThan(0)
      expect(wash.h, `wash[${i}].h`).toBeGreaterThan(0)
      expect(Number.isFinite(wash.x), `wash[${i}].x`).toBe(true)
      expect(Number.isFinite(wash.y), `wash[${i}].y`).toBe(true)
      expect(wash.density, `wash[${i}].density`).toBeGreaterThan(0)
      expectValidRgb(wash.ink)
      expectValidRgb(wash.ink2)
      expect(wash.seed, `wash[${i}].seed`).toHaveLength(4)
    }
  }
}

function expectSameBytes(actual: Uint8Array, expected: Uint8Array) {
  expect(actual).toBeInstanceOf(Uint8Array)
  expect(expected).toBeInstanceOf(Uint8Array)
  expect(actual.length).toBe(expected.length)
  const len = actual.length
  const words = len >>> 2
  const alignedBytes = words << 2
  if ((actual.byteOffset & 3) === 0 && (expected.byteOffset & 3) === 0) {
    const a32 = new Uint32Array(actual.buffer, actual.byteOffset, words)
    const b32 = new Uint32Array(expected.buffer, expected.byteOffset, words)
    for (let i = 0; i < words; i++) {
      if (a32[i] !== b32[i]) {
        const start = i << 2
        for (let j = start; j < start + 4; j++) {
          if (actual[j] !== expected[j]) {
            expect(actual[j], `mask.field byte mismatch at index ${j}`).toBe(expected[j])
          }
        }
      }
    }
  } else {
    for (let i = 0; i < alignedBytes; i++) {
      if (actual[i] !== expected[i]) {
        expect(actual[i], `mask.field byte mismatch at index ${i}`).toBe(expected[i])
      }
    }
  }
  for (let i = alignedBytes; i < len; i++) {
    if (actual[i] !== expected[i]) {
      expect(actual[i], `mask.field byte mismatch at index ${i}`).toBe(expected[i])
    }
  }
}

function expectSameComposition(actual: Composition, expected: Composition) {
  const { mask: actualMask, ...actualRest } = actual
  const { mask: expectedMask, ...expectedRest } = expected
  expect(actualRest).toEqual(expectedRest)
  if (!actualMask || !expectedMask) {
    expect(actualMask).toEqual(expectedMask)
    return
  }
  const { field: actualField, ...actualMaskRest } = actualMask
  const { field: expectedField, ...expectedMaskRest } = expectedMask
  expect(actualMaskRest).toEqual(expectedMaskRest)
  expectSameBytes(actualField, expectedField)
}

const originalRangeRect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect')

function stubCanvasAndRanges(defaultShapeBox: Rect = { x: 20, y: 15, w: 60, h: 40 }) {
  class FakePath2D {
    readonly d: string
    constructor(d = '') {
      this.d = d
    }
  }
  vi.stubGlobal('Path2D', FakePath2D)

  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value(this: Range) {
      const owner = this.startContainer.parentElement
      const parentRect = owner?.getBoundingClientRect() ?? { left: 0, top: 0, width: 200, height: 60 }
      const left = parentRect.left + this.startOffset * 18
      const top = parentRect.top + 4
      const width = 16
      const height = Math.max(24, parentRect.height * 0.7)
      return {
        x: left,
        y: top,
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        toJSON: () => ({}),
      } as DOMRect
    },
  })

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    if (kind !== '2d') return null
    const canvas = this
    let tx = 0
    let ty = 0
    let sx = 1
    let sy = 1
    let composite = 'source-over'
    let cw = canvas.width
    let ch = canvas.height
    let alpha = new Uint8Array(Math.max(1, cw * ch))

    const syncDimensions = () => {
      cw = canvas.width
      ch = canvas.height
      const size = Math.max(1, cw * ch)
      if (alpha.length !== size) alpha = new Uint8Array(size)
    }

    const rasterize = (box: Rect) => {
      syncDimensions()
      const x0 = Math.max(0, Math.floor(box.x * sx + tx))
      const y0 = Math.max(0, Math.floor(box.y * sy + ty))
      const x1 = Math.min(cw, Math.ceil((box.x + box.w) * sx + tx))
      const y1 = Math.min(ch, Math.ceil((box.y + box.h) * sy + ty))
      if (x0 >= x1 || y0 >= y1) return
      for (let y = y0; y < y1; y++) alpha.fill(255, y * cw + x0, y * cw + x1)
    }

    return {
      font: '400 48px serif',
      textBaseline: 'alphabetic',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      get globalCompositeOperation() {
        return composite
      },
      set globalCompositeOperation(value: string) {
        composite = value
      },
      setTransform(a: number, _b: number, _c: number, d: number, e: number, f: number) {
        sx = a
        sy = d
        tx = e
        ty = f
      },
      translate(dx: number, dy: number) {
        tx += dx * sx
        ty += dy * sy
      },
      scale(fx: number, fy: number) {
        sx *= fx
        sy *= fy
      },
      clearRect() {
        syncDimensions()
        alpha.fill(0)
      },
      measureText(text: string) {
        return { width: Math.max(10, text.length * 16), fontBoundingBoxAscent: 36 }
      },
      fillText(_text: string, x: number, y: number) {
        rasterize({ x, y: Math.max(0, y - 28), w: 14, h: 28 })
      },
      beginPath() {},
      moveTo() {},
      lineTo() {},
      fill() {
        if (composite === 'destination-out') return
        rasterize(defaultShapeBox)
      },
      stroke() {
        rasterize(defaultShapeBox)
      },
      getImageData(x: number, y: number, w: number, h: number) {
        syncDimensions()
        const out = new Uint8ClampedArray(w * h * 4)
        for (let row = 0; row < h; row++) {
          const srcRow = (y + row) * cw + x
          let dst = row * w * 4 + 3
          for (let col = 0; col < w; col++, dst += 4) {
            const a = alpha[srcRow + col]
            if (a) out[dst] = a
          }
        }
        return { data: out }
      },
    } as unknown as CanvasRenderingContext2D
  })
}

function makeTitleBox(text: string, rect: Rect, key = 'capturing-flow', fontSize = '64px'): PaintBox {
  const el = document.createElement('h1')
  el.textContent = text
  el.style.fontSize = fontSize
  el.style.fontFamily = 'Newsreader'
  return makeBox('title', rect, key, el)
}

interface ArticleFixtureOptions {
  width: number
  height: number
  slug?: string
  titleText?: string
  includeInitial?: boolean
  includeTailAndRules?: boolean
  includeFoot?: boolean
  includeStream?: boolean
  includeWander?: boolean
}

function makeArticlePage(opts: ArticleFixtureOptions): Page {
  const { width, height, slug = 'capturing-flow', titleText = 'Quiet River' } = opts
  const narrow = width < 900
  const shell = makeShell(width, height)

  const proseX = narrow ? 24 : Math.round((width - 620) / 2)
  const proseW = narrow ? width - 48 : 620
  const proseY = 560
  const proseH = height - proseY - 180

  const prose = document.createElement('div')
  prose.className = 'wc-prose'
  setRect(prose, { x: proseX, y: proseY, w: proseW, h: proseH })

  const p1 = document.createElement('p')
  p1.textContent = 'First paragraph of the essay.'
  setRect(p1, { x: proseX, y: proseY, w: proseW, h: 90 })

  const h2 = document.createElement('h2')
  h2.textContent = 'First Section'
  setRect(h2, { x: proseX, y: proseY + 140, w: proseW, h: 40 })

  const p2 = document.createElement('p')
  p2.textContent = 'Second paragraph with details.'
  setRect(p2, { x: proseX, y: proseY + 210, w: proseW, h: 120 })

  const h3 = document.createElement('h3')
  h3.textContent = 'Second Section'
  setRect(h3, { x: proseX, y: proseY + 420, w: proseW, h: 36 })

  const p3 = document.createElement('p')
  p3.textContent = 'Closing paragraph of the essay.'
  setRect(p3, { x: proseX, y: proseY + 490, w: proseW, h: 120 })

  if (opts.includeWander) {
    h2.dataset.wander = ''
    p2.dataset.wander = ''
  }

  prose.append(p1, h2, p2, h3, p3)
  shell.appendChild(prose)

  const title = makeTitleBox(titleText, { x: proseX, y: 120, w: proseW, h: 80 }, slug)
  const picture = makeBox('picture', { x: proseX, y: 240, w: proseW, h: 260 }, slug)
  const nav = makeBox('nav', { x: 24, y: 20, w: width - 48, h: 40 }, 'nav')
  const boxes: PaintBox[] = [nav, title, picture]

  if (opts.includeInitial) {
    const initialEl = document.createElement('span')
    initialEl.textContent = 'F'
    initialEl.style.fontSize = '72px'
    boxes.push(makeBox('initial', { x: proseX, y: proseY, w: 68, h: 72 }, slug, initialEl))
  }

  if (opts.includeTailAndRules) {
    boxes.push(
      makeBox('tail', { x: proseX + proseW / 2 - 50, y: proseY + proseH + 20, w: 100, h: 100 }, slug),
      makeBox('rule', { x: proseX, y: proseY + proseH + 140, w: proseW, h: 3 }, 'rule-1'),
    )
  }

  if (opts.includeFoot) {
    boxes.push(makeBox('foot', { x: 0, y: height - 160, w: width, h: 150 }, slug))
  }

  if (opts.includeStream) {
    boxes.push(makeBox('stream', { x: proseX, y: 0, w: proseW, h: height }, slug))
  }

  return {
    width,
    height,
    shell,
    boxes: () => boxes,
    random: seeded(42),
  }
}

afterEach(() => {
  if (originalRangeRect) Object.defineProperty(Range.prototype, 'getBoundingClientRect', originalRangeRect)
  else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('paintedTitle', () => {
  it('returns [] when lettersOf finds no text or when 2d canvas context is unavailable', () => {
    stubCanvasAndRanges()
    const shell = makeShell(1000, 600)
    const page: Page = { width: 1000, height: 600, shell, boxes: () => [], random: seeded(1) }

    const emptyBox = makeTitleBox('   \n\t  ', { x: 80, y: 60, w: 300, h: 70 })
    expect(paintedTitle(emptyBox, page, new Cutter(), seeded(1))).toEqual([])

    vi.restoreAllMocks()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const textBox = makeTitleBox('Hello', { x: 80, y: 60, w: 300, h: 70 })
    expect(paintedTitle(textBox, page, new Cutter(), seeded(1))).toEqual([])
  })

  it('produces Kind.Letter washes with sequential indices, monotonic delays, valid bounds/colors, and font-size density', () => {
    stubCanvasAndRanges()
    const shell = makeShell(1000, 600)
    const page: Page = { width: 1000, height: 600, shell, boxes: () => [], random: seeded(7) }

    const smallTitle = makeTitleBox('Ab c', { x: 100, y: 80, w: 300, h: 64 }, 'capturing-flow', '64px')
    const cutterA = new Cutter()
    const cutterB = new Cutter()
    const first = paintedTitle(smallTitle, page, cutterA, seeded(7), 300)
    const second = paintedTitle(smallTitle, page, cutterB, seeded(7), 300)

    expect(first).toEqual(second)
    expect(first).toHaveLength(3)
    expectValidWashes(first)

    first.forEach((wash, i) => {
      expect(wash.kind).toBe(Kind.Letter)
      expect(wash.index).toBe(i)
      expect(wash.delay).toBe(300 + i * 60)
      expect(wash.density).toBe(1.4)
      expect(wash.lasts).toBe(1300)
      expect(wash.grow).toBe(0)
      expect(wash.field).toBeCloseTo(64 * 0.09, 5)
      expect(wash.extra).toHaveLength(4)
      expect(wash.from).toHaveLength(2)
    })

    const mask = cutterA.sheet()
    expect(mask).toBeDefined()
    expect(mask!.width).toBe(2048)
    expect(mask!.height).toBeGreaterThan(0)

    const longBigTitle = makeTitleBox('ABCDEFGHIJKLMNOPQRSTUVWXYZ1234', { x: 40, y: 80, w: 800, h: 120 }, 'capturing-flow', '104px')
    const longWashes = paintedTitle(longBigTitle, page, new Cutter(), seeded(9), 100)
    expect(longWashes).toHaveLength(30)
    expect(longWashes.every((w) => w.density === 1.15)).toBe(true)
    expect(longWashes[1].delay! - longWashes[0].delay!).toBeCloseTo(1400 / 30, 5)
  })
})

describe('article compositions', () => {
  it('book composes deterministic framed plate, title, initial, vignettes, and rules with PAPER and mask', () => {
    stubCanvasAndRanges()
    const opts: ArticleFixtureOptions = {
      width: 1200,
      height: 1600,
      includeInitial: true,
      includeTailAndRules: true,
    }

    const a = book(makeArticlePage(opts))
    const b = book(makeArticlePage(opts))

    expectSameComposition(a, b)
    expect(a.paper).toEqual(PAPER)
    expect(a.course).toBeUndefined()
    expect(a.mask).toBeDefined()
    expect(a.mask!.field.length).toBe(a.mask!.width * a.mask!.height)
    expectValidWashes(a.washes)
    expect(a.washes.some((w) => w.kind === Kind.Pencil)).toBe(true)
    expect(a.washes.some((w) => w.kind === Kind.Square)).toBe(true)
    expect(a.washes.some((w) => w.kind === Kind.Letter)).toBe(true)

    const narrow = book(makeArticlePage({ ...opts, width: 600, height: 1500 }))
    expect(narrow.paper).toEqual(PAPER)
    expect(narrow.mask).toBeDefined()
    expectValidWashes(narrow.washes)
  })

  it('wide composes deterministic full-bleed header, margin vignettes, and footer on wide and narrow viewports', () => {
    stubCanvasAndRanges()
    const wideOpts: ArticleFixtureOptions = {
      width: 1280,
      height: 1600,
      includeFoot: true,
    }

    const a = wide(makeArticlePage(wideOpts))
    const b = wide(makeArticlePage(wideOpts))

    expectSameComposition(a, b)
    expect(a.paper).toEqual(PAPER)
    expect(a.course).toBeUndefined()
    expect(a.mask).toBeDefined()
    expectValidWashes(a.washes)
    expect(a.washes.some((w) => w.kind === Kind.Square)).toBe(true)
    expect(a.washes.some((w) => w.kind === Kind.Letter)).toBe(true)

    const proseLeft = Math.round((wideOpts.width - 620) / 2)
    expect(a.washes.some((w) => w.y > 520 && w.y < wideOpts.height - 200 && w.x < proseLeft)).toBe(true)

    const narrow = wide(makeArticlePage({ ...wideOpts, width: 580, height: 1500 }))
    expect(narrow.paper).toEqual(PAPER)
    expect(narrow.mask).toBeDefined()
    expectValidWashes(narrow.washes)
    expect(narrow.washes.some((w) => w.y > 540 && w.y < 1300)).toBe(false)
  })

  it('around composes deterministic title, plate, brush drops, and margin details on wide and narrow viewports', () => {
    stubCanvasAndRanges()
    const wideOpts: ArticleFixtureOptions = {
      width: 1400,
      height: 2000,
    }

    const a = around(makeArticlePage(wideOpts))
    const b = around(makeArticlePage(wideOpts))

    expectSameComposition(a, b)
    expect(a.paper).toEqual(PAPER)
    expect(a.course).toBeUndefined()
    expect(a.mask).toBeDefined()
    expectValidWashes(a.washes)
    expect(a.washes.some((w) => w.kind === Kind.Puddle && w.still === true)).toBe(true)
    expect(a.washes.some((w) => w.kind === Kind.Letter)).toBe(true)
    expect(a.washes.some((w) => w.kind === Kind.Square)).toBe(true)

    const narrow = around(makeArticlePage({ width: 580, height: 1600 }))
    expect(narrow.paper).toEqual(PAPER)
    expect(narrow.mask).toBeDefined()
    expectValidWashes(narrow.washes)
  })

  it('river composes deterministic banks, course, wandering prose, and details on wide and narrow viewports', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    stubCanvasAndRanges()

    const wideOpts: ArticleFixtureOptions = {
      width: 1280,
      height: 1600,
      includeStream: true,
      includeWander: true,
    }

    const pageA = makeArticlePage(wideOpts)
    const a = river(pageA)
    const b = river(makeArticlePage(wideOpts))

    expectSameComposition(a, b)
    expect(a.paper).toEqual(PAPER)
    expect(a.mask).toBeDefined()
    expect(a.course).toBeDefined()
    expect(a.course!.step).toBeGreaterThan(0)
    expect(a.course!.points.length).toBeGreaterThan(0)
    expectValidWashes(a.washes)
    expect(a.washes.some((w) => w.kind === Kind.Bank)).toBe(true)
    expect(a.washes.some((w) => w.kind === Kind.Letter)).toBe(true)

    const wandered = [...pageA.shell.querySelectorAll<HTMLElement>('[data-wander]')]
    expect(wandered.some((el) => el.style.translate !== '')).toBe(true)

    const narrowPage = makeArticlePage({ width: 580, height: 1500, includeWander: true })
    const preWandered = narrowPage.shell.querySelector<HTMLElement>('[data-wander]')!
    preWandered.style.translate = '12px 0'
    const narrow = river(narrowPage)

    expect(preWandered.style.translate).toBe('')
    expect(narrow.paper).toEqual(PAPER)
    expect(narrow.course).toBeDefined()
    expect(narrow.course!.points.length).toBeGreaterThan(0)
    expect(narrow.mask).toBeDefined()
    expectValidWashes(narrow.washes)
    expect(narrow.washes.some((w) => w.kind === Kind.Bank)).toBe(true)
  })

  it('book paints no initial where the words open with something other than a letter', () => {
    stubCanvasAndRanges()
    const { washes } = book(makeArticlePage({ width: 1200, height: 1600 }))
    expectValidWashes(washes)
    expect(washes.filter((w) => w.y > 560 && w.y < 640 && w.x < 360)).toEqual([])
  })

  it.each([1280, 580])('wide keeps its squares off the title and the menu (%i wide)', (width) => {
    stubCanvasAndRanges()
    const page = makeArticlePage({ width, height: 1600 })
    const boxes = page.boxes().map((box) => (box.name === 'picture' ? { ...box, y: 0, h: 500 } : box))
    const { washes } = wide({ ...page, boxes: () => boxes })
    const squares = washes.filter((w) => w.kind === Kind.Square && w.y < 480)
    expect(squares.length).toBeGreaterThan(20)
    for (const box of boxes.filter(({ name }) => name === 'title' || name === 'nav')) {
      expect(squares.filter((w) => w.x < box.x + box.w && w.x + w.w > box.x && w.y < box.y + box.h && w.y + w.h > box.y)).toEqual([])
    }
  })

  // each drawing is measured once, so one that is to run off has a slug of its own
  it.each([
    { width: 1280, height: 400, inside: 'tool-tailor', off: 'unlocking-ideas' },
    { width: 580, height: 452, inside: 'enthusiasm', off: 'silencing-your-inner-critic' },
  ])('wide takes a picture that runs off its sheet to the edge of a window $width wide, and keeps another inside', ({ width, height, inside, off }) => {
    const reach = (shape: Rect, slug: string) => {
      stubCanvasAndRanges(shape)
      const page = makeArticlePage({ width, height: 1600, slug })
      const boxes = page.boxes().filter(({ name }) => name !== 'title' && name !== 'picture')
      const { washes } = wide({ ...page, boxes: () => [...boxes, makeBox('title', { x: 24, y: 0, w: 10, h: 10 }, slug), makeBox('picture', { x: 0, y: 60, w: width, h: height }, slug)] })
      const drawn = washes.filter((w) => w.kind === Kind.Letter && w.y < 60 + height)
      expect(drawn.length).toBeGreaterThan(0)
      return Math.max(...drawn.map((w) => w.x + w.w))
    }
    expect(reach({ x: 20, y: 15, w: WHOLE.across - 22, h: 40 }, inside)).toBeLessThan(width)
    expect(reach({ x: 20, y: 15, w: WHOLE.across - 20, h: 40 }, off)).toBeGreaterThanOrEqual(width)
  })

  it.each([
    ['wide', wide],
    ['around', around],
  ])('%s hangs nothing in margins too narrow for it', (_, compose) => {
    stubCanvasAndRanges()
    const { washes } = compose(makeArticlePage({ width: 902, height: 2000 }))
    expect(washes.length).toBeGreaterThan(0)
    expect(washes.filter((w) => w.kind === Kind.Letter && w.y > 540)).toEqual([])
  })

  const without = (name: string, page: Page): Page => {
    const boxes = page.boxes().filter((box) => box.name !== name)
    return { ...page, boxes: () => boxes }
  }
  const layouts = [
    { layout: 'book', compose: book },
    { layout: 'around', compose: around },
    { layout: 'river', compose: river },
  ]

  it.each(layouts)('$layout leaves the place of the plate bare where a piece has no picture', ({ compose }) => {
    vi.useFakeTimers({ now: 0 })
    stubCanvasAndRanges()
    const opts = { width: 1400, height: 2000 }
    const inPlate = ({ washes }: Composition) => washes.filter((w) => w.kind !== Kind.Bank && w.kind !== Kind.Puddle && w.y >= 225 && w.y < 500)
    expect(inPlate(compose(makeArticlePage(opts))).length).toBeGreaterThan(0)
    const bare = compose(without('picture', makeArticlePage(opts)))
    expect(inPlate(bare)).toEqual([])
    expect(bare.washes.some((w) => w.kind === Kind.Letter && w.y < 225)).toBe(true)
  })

  it.each(layouts)('$layout leaves the top of the page bare where there is no title, and still paints the plate', ({ compose }) => {
    vi.useFakeTimers({ now: 0 })
    stubCanvasAndRanges()
    const opts = { width: 1400, height: 2000 }
    const overPlate = ({ washes }: Composition) => washes.filter((w) => (w.kind === Kind.Letter || w.kind === Kind.Puddle) && w.y < 225)
    expect(overPlate(compose(makeArticlePage(opts))).length).toBeGreaterThan(0)
    const untitled = compose(without('title', makeArticlePage(opts)))
    expect(overPlate(untitled)).toEqual([])
    expect(untitled.washes.some((w) => w.kind === Kind.Letter && w.y >= 225 && w.y < 500)).toBe(true)
  })

  it.each([...layouts, { layout: 'wide', compose: wide }])('$layout hangs nothing under the plate where nothing is written', ({ compose }) => {
    vi.useFakeTimers({ now: 0 })
    stubCanvasAndRanges()
    const hung = (page: Page) => compose(page).washes.filter((w) => w.kind === Kind.Letter && w.y > 540)
    const opts = { width: 1400, height: 2000 }
    expect(hung(makeArticlePage(opts)).length).toBeGreaterThan(0)
    const empty = makeArticlePage(opts)
    empty.shell.querySelector('.wc-prose')!.remove()
    expect(hung(empty)).toEqual([])
  })

  it('book lays only squares for an initial that has no letter', () => {
    stubCanvasAndRanges()
    const atInitial = (text: string) => {
      const page = makeArticlePage({ width: 1200, height: 1600, includeInitial: true })
      page.boxes().find(({ name }) => name === 'initial')!.element.textContent = text
      const { washes } = book(page)
      return new Set(washes.filter((w) => w.kind !== Kind.Pencil && w.y > 500 && w.y < 640 && w.x < 360).map((w) => w.kind))
    }
    expect(atInitial('F')).toEqual(new Set([Kind.Square, Kind.Letter]))
    expect(atInitial('')).toEqual(new Set([Kind.Square]))
  })

  it('around begins its right margin under the picture, or under the top of the prose without one', () => {
    stubCanvasAndRanges()
    const opts = { width: 1400, height: 2000 }
    const top = (page: Page) => Math.min(...around(page).washes.filter((w) => w.kind === Kind.Square && w.x > 1074).map((w) => w.y))
    for (const [page, under] of [
      [makeArticlePage(opts), 500],
      [without('picture', makeArticlePage(opts)), 560],
    ] as const) {
      expect(top(page)).toBeGreaterThan(under + 120)
      expect(top(page)).toBeLessThan(under + 120 + 60)
    }
  })

  // each drawing is measured once, so another shape for it needs a module that has measured none
  const measuringAnew = async (shape: Rect) => {
    stubCanvasAndRanges(shape)
    vi.resetModules()
    return import('./article')
  }

  it('around hangs no piece further than 60 under the foot of the prose', () => {
    stubCanvasAndRanges()
    // so short that the first piece already decides it
    const foot = 1005 - 180
    const ends = Array.from({ length: 8 }, (_, seed) => {
      const { washes } = around({ ...makeArticlePage({ width: 1400, height: 1005 }), random: seeded(seed) })
      return Math.max(...washes.filter((w) => w.kind === Kind.Square).map((w) => w.y + w.h))
    })
    expect(Math.max(...ends)).toBeGreaterThan(foot)
    for (const end of ends) expect(end).toBeLessThanOrEqual(foot + 60)
  })

  it.each([
    { width: 1180, small: 1 },
    { width: 1400, small: 3 },
  ])('around brings $small small details with each piece in the margins of a page $width wide', async ({ width, small }) => {
    const { around } = await measuringAnew({ x: 5, y: 5, w: 30, h: 30 })
    const { washes } = around(makeArticlePage({ width, height: 2600 }))
    const hung = washes.filter((w) => w.kind === Kind.Letter && w.y > 560)
    const places = (some: Wash[]) => new Set(some.map((w) => `${w.x},${w.y}`)).size
    // the least piece is 110 across and the largest small one 84, and a drawing fills 30 of 40
    const pieces = places(hung.filter((w) => w.w > 90))
    expect(pieces).toBeGreaterThan(2)
    expect(places(hung.filter((w) => w.w <= 90))).toBe(pieces * small)
  })

  it('river leaves a creek where no stream is marked', () => {
    vi.useFakeTimers({ now: 0 })
    stubCanvasAndRanges()
    const foot = (includeStream: boolean) => courseAt(river(makeArticlePage({ width: 1280, height: 1600, includeStream })).course!, 1500)[1]
    expect(foot(true)).toBeCloseTo(310 + 46)
    expect(foot(false)).toBeCloseTo(360 + 46)
  })

  it('river closes its mouth by the title, and lower down the page where there is none', () => {
    vi.useFakeTimers({ now: 0 })
    stubCanvasAndRanges()
    const opts = { width: 1280, height: 1600 }
    const half = ({ course }: Composition, y: number) => courseAt(course!, y)[1]
    const titled = river(makeArticlePage(opts))
    const untitled = river(without('title', makeArticlePage(opts)))
    expect(half(titled, 400)).toBeCloseTo(406)
    expect(half(untitled, 600)).toBeGreaterThan(406 + 10)
    expect(half(untitled, 732)).toBeCloseTo(406)
  })

  it('river on a phone goes round the picture, and is a trickle in its place without one', () => {
    stubCanvasAndRanges()
    const opts = { width: 580, height: 1500 }
    const half = (page: Page) => courseAt(river(page).course!, 370)[1]
    expect(half(makeArticlePage(opts))).toBeGreaterThan(290)
    expect(half(without('picture', makeArticlePage(opts)))).toBeCloseTo(9)
  })
})
