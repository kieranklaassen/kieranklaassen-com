import type { Compose, Composition, PaintBox } from './compose_shared'
import { ear, type Gesture } from '../sound/ear'
import { Moving } from './moving'
import { clamp, seeded } from './pigments'
import { Kind, Painter, type RGB, type Wash } from './painter'
import { splash } from './splash'
import { Tiles } from './tiles'

// Watercolor is soft: past this many device pixels a page pixel, more only costs.
const MOST_PIXELS = 1.75
const LAYS_OVER = 1500
const MOST_SPLASHES = 12
// A window as tall as this is not looked through but looked at, as a page laid out on a board is.
const BOARD = 1600
const BOARD_PIXELS = 6_000_000

// Where somebody draws, the paint keeps still.
const DRAWN_ON = '.wc-ink, .wc-pens'

const GESTURE: Record<Kind, Gesture> = { [Kind.Square]: 'square', [Kind.Pencil]: 'square', [Kind.Letter]: 'letter', [Kind.Puddle]: 'puddle', [Kind.Bank]: 'bank', [Kind.Run]: 'run' }

const lightOf = ([r, g, b]: RGB) => clamp(r * 0.3 + g * 0.5 + b * 0.2)
const warmthOf = ([r, , b]: RGB) => clamp(0.5 + (r - b) * 0.9)

const holds = (wash: Wash, x: number, y: number) => x >= wash.x && x < wash.x + wash.w && y >= wash.y && y < wash.y + wash.h
const takesDrops = (wash: Wash) => !wash.still && !wash.flood && wash.grow > 0.9

export function seedOfVisit() {
  const asked = new URLSearchParams(window.location.search).get('seed')
  if (asked) return Number(asked)
  return Math.floor(Math.random() * 2 ** 31)
}

/**
 * The paper under a page. It is painted in tiles, near the window only and only when something
 * changed, so a page at rest costs nothing and scrolling moves what is already painted.
 */
export function laySheet(sheet: HTMLElement, compose: Compose | Promise<Compose>, seed = seedOfVisit()): (() => void) | undefined {
  const shell = sheet.parentElement
  const painter = Painter.get()
  if (!shell || !painter) {
    if (typeof compose !== 'function') void compose.catch(() => {})
    return undefined
  }

  let composeFn: Compose | undefined = typeof compose === 'function' ? compose : undefined
  const loaded =
    typeof compose === 'function'
      ? Promise.resolve(compose)
      : compose.then(
          (fn) => (composeFn = fn),
          () => undefined,
        )

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let composition: Composition = { washes: [], paper: [1, 1, 1] }
  const tiles = new Tiles(sheet)
  let waiting = new Set<Wash>()
  const moving = new Moving()
  let frameAsked = 0
  let composeAsked = 0
  let gone = false
  let started = false
  let ratio = 1
  let size = ''
  let under: Wash | undefined
  let first = true
  let splashes: Wash[][] = []

  const origin = () => sheet.getBoundingClientRect()

  const ask = () => {
    if (!frameAsked && !gone) frameAsked = requestAnimationFrame(frame)
  }

  const showing = () => {
    const top = -origin().top
    return { top, bottom: top + window.innerHeight }
  }

  /** Tells whoever listens what a wash does. Nobody listens until Sound is pressed. */
  const tell = (wash: Wash, gesture: Gesture, lasts = 0) => {
    if (!ear.hears) return
    const { top, bottom } = showing()
    if (wash.y > bottom || wash.y + wash.h < top) return
    const pencil = wash.kind === Kind.Pencil
    ear.hears({
      gesture,
      pan: clamp(((wash.x + wash.w / 2) / window.innerWidth) * 2 - 1, -1, 1),
      size: pencil ? 0.01 : clamp(Math.sqrt(wash.w * wash.h) / 700),
      light: pencil ? 1 : lightOf(wash.ink),
      warmth: warmthOf(wash.ink),
      lasts: lasts / 1000,
      index: wash.index,
    })
  }

  // A wash is laid when it is first seen.
  const startSeen = (now: number) => {
    const { top, bottom } = showing()
    for (const wash of waiting) {
      if (wash.y > bottom + 40 || wash.y + wash.h < top - 40) continue
      waiting.delete(wash)
      const delay = (wash.delay ?? 0) * (first ? 1 : 0.35)
      moving.lay(wash, now + delay, wash.lasts ?? LAYS_OVER)
    }
    first = false
  }

  const tellLaid = (wash: Wash, lasts: number) => tell(wash, wash.kind === Kind.Letter && wash.index === undefined ? 'square' : GESTURE[wash.kind], lasts)

  const frame = (now: number) => {
    frameAsked = 0
    if (gone || tiles.empty) return
    startSeen(now)
    moving.step(now, tellLaid, (wash) => tiles.spoil(wash))
    const owed = tiles.paint(painter, composition.washes, ratio, {
      ...showing(),
      margin: window.innerHeight * 0.75,
      board: window.innerHeight > BOARD,
    })
    if (!moving.empty || owed) ask()
  }

  const measure = (): PaintBox[] => {
    const from = origin()
    return [...shell.querySelectorAll<HTMLElement>('[data-paint]')].map((element) => {
      const box = element.getBoundingClientRect()
      return {
        name: element.dataset.paint ?? '',
        key: element.dataset.key ?? element.textContent ?? '',
        element,
        x: box.left - from.left,
        y: box.top - from.top,
        w: box.width,
        h: box.height,
      }
    })
  }

  const lay = () => {
    cancelAnimationFrame(composeAsked)
    composeAsked = 0
    if (gone || !composeFn) return
    const width = shell.clientWidth
    const height = Math.max(shell.scrollHeight, window.innerHeight)
    const board = window.innerHeight > BOARD
    ratio = board ? Math.min(1, Math.sqrt(BOARD_PIXELS / (width * height))) : Math.min(window.devicePixelRatio || 1, MOST_PIXELS)
    const before = composition.washes
    const laidBefore = before.length > 0
    composition = composeFn({ width, height, boxes: measure, shell, random: seeded(seed) })
    size = `${width}x${Math.max(shell.scrollHeight, window.innerHeight)}`
    painter.setPaper(composition.paper)
    if (composition.course) painter.setCourse(composition.course)
    if (composition.mask) painter.setMask(composition.mask.width, composition.mask.height, composition.mask.field)
    moving.clear()
    waiting = new Set()
    splashes = []
    for (const wash of composition.washes) {
      if (wash.flood) wash.grow = 0
      else if (reduced || board || laidBefore) wash.grow = 1
      else {
        wash.grow = 0
        waiting.add(wash)
      }
    }
    if (!tiles.lay(width, height)) return
    shell.dataset.painted = ''
    under = undefined
    shell.dispatchEvent(new CustomEvent('wc:laid'))
    ask()
  }

  const layAgain = () => {
    const now = `${shell.clientWidth}x${Math.max(shell.scrollHeight, window.innerHeight)}`
    if (now === size || composeAsked) return
    composeAsked = requestAnimationFrame(lay)
  }

  const pointOf = (event: MouseEvent) => {
    const from = origin()
    return { x: event.clientX - from.left, y: event.clientY - from.top }
  }

  const at = (event: MouseEvent) => {
    const { x, y } = pointOf(event)
    const wash = composition.washes.filter((w) => takesDrops(w) && holds(w, x, y)).pop()
    return { x, y, wash }
  }

  // A drop of water where the pointer comes into a wash: it pushes the pigment out to a ring.
  const fall = (event: PointerEvent) => {
    if (event.type === 'pointermove' && event.pointerType === 'touch') return
    if (event.target instanceof Element && event.target.closest(DRAWN_ON)) {
      under = undefined
      return
    }
    const { x, y, wash } = at(event)
    if (wash && (wash !== under || event.type === 'pointerdown')) {
      const radius = Math.min(64, 12 + 0.3 * Math.min(wash.w, wash.h))
      moving.drop(wash, [x, y, radius, 1], performance.now())
      tell(wash, 'drop')
      ask()
    }
    under = wash
  }

  // Paint thrown at bare paper, where nothing is to be pressed and nobody is selecting what is written.
  const thrown = (event: MouseEvent) => {
    const target = event.target as Element | null
    if (tiles.empty || event.button || target?.closest(`a, button, input, pre, iframe, [data-of], ${DRAWN_ON}`)) return
    if (!window.getSelection()?.isCollapsed) return
    const { x, y, wash } = at(event)
    if (wash) return
    const washes = splash(x, y, Math.random)
    splashes.push(washes)
    composition.washes.push(...washes)
    const now = performance.now()
    for (const one of washes) moving.lay(one, now + (one.delay ?? 0), one.lasts ?? 400, true)
    tell(washes[0], 'splash')
    for (const old of splashes.splice(0, splashes.length - MOST_SPLASHES)) {
      const gone = new Set(old)
      composition.washes = composition.washes.filter((one) => !gone.has(one))
      moving.forget(gone)
      for (const one of old) tiles.spoil(one)
    }
    ask()
  }

  // Rain that is heard is seen: it falls on some wash in the window, and the wash is its note.
  const rained = () => {
    const { top, bottom } = showing()
    const seen = composition.washes.filter((w) => takesDrops(w) && w.h > 12 && w.w > 12 && w.y + w.h / 2 > top && w.y + w.h / 2 < bottom)
    const wash = seen[Math.floor(Math.random() * seen.length)]
    if (!wash) return
    tell(wash, 'rain')
    if (reduced) return
    moving.drop(wash, [wash.x + wash.w * (0.3 + 0.4 * Math.random()), wash.y + wash.h * (0.3 + 0.4 * Math.random()), Math.min(30, 6 + 0.22 * Math.min(wash.w, wash.h)), 0.9], performance.now())
    ask()
  }

  // What the window holds, weighed by how much of it there is.
  const view = () => {
    const { top, bottom } = showing()
    let weight = 0
    let light = 0
    let warmth = 0
    for (const w of composition.washes) {
      if (w.kind === Kind.Pencil || w.flood || w.grow < 0.5 || w.y > bottom || w.y + w.h < top) continue
      const much = Math.min(w.w * w.h, 60_000)
      weight += much
      light += much * lightOf(w.ink)
      warmth += much * warmthOf(w.ink)
    }
    return weight ? { light: light / weight, warmth: warmth / weight } : undefined
  }

  // The page is painted again, from bare paper.
  const again = () => {
    if (reduced) return
    moving.clear()
    first = true
    for (const wash of composition.washes) {
      if (wash.flood) continue
      wash.grow = 0
      wash.drop = undefined
      waiting.add(wash)
      tiles.spoil(wash)
    }
    ask()
  }

  // A stroke sounded: water falls on it, and where its other voices stand about the middle line.
  const heard = (event: Event) => {
    const staff = (event.target as Element).closest('[data-paint="staff"]')?.getBoundingClientRect()
    const own = composition.washes.find((one) => one.stands && one.stands === event.target)
    if (!own || !staff || reduced) return
    const x = own.x + own.w / 2
    const line = staff.top - origin().top + staff.height / 2
    const off = own.y + own.h / 2 - line
    ;[1, -1, 0.5, -0.5].forEach((share, i) => {
      const y = line + off * share
      const wash = i === 0 ? own : composition.washes.filter((w) => w.kind === 0 && !w.flood && holds(w, x, y)).pop()
      if (!wash) return
      moving.drop(wash, [x, y, Math.min(34, own.h * (i === 0 ? 0.5 : 0.42)), i === 0 ? 1 : 1.1], performance.now() + i * 60)
    })
    ask()
  }

  // A square that stands for a sentence leads to it.
  const led = (event: MouseEvent) => {
    const target = event.target as Element | null
    if (!target?.closest('[data-of="article"]')) return
    const { x, y } = pointOf(event)
    const wash = composition.washes.find((w) => w.leads && holds(w, x, y))
    wash?.leads?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' })
  }

  const flood = (goal: number) => (event: Event) => {
    const target = event.target as Element | null
    const wash = composition.washes.find((w) => w.flood && target && (w.flood === target || w.flood.contains(target)))
    if (!wash) return
    const related = (event as PointerEvent).relatedTarget as Node | null
    if (related && wash.flood?.contains(related)) return
    if (goal && event instanceof PointerEvent) {
      const { x, y } = pointOf(event)
      wash.from = [clamp((x - wash.x) / wash.w), clamp((y - wash.y) / wash.h)]
    }
    moving.flood(wash, performance.now(), reduced ? 1 : goal ? 900 : 500, goal)
    if (goal) tell(wash, 'flood', 900)
    ask()
  }
  const wet = flood(1)
  const dry = flood(0)
  const restored = () => {
    painter.setUp()
    if (!started) return
    size = ''
    layAgain()
  }

  const observer = new ResizeObserver(layAgain)
  // letters are cut from the face they are set in, and a face that is slow is not waited for
  const faces = document.fonts.ready
  void faces.then(() => {
    if (composition.washes.length && !gone) layAgain()
  })
  const faced = Promise.race([faces, new Promise((done) => window.setTimeout(done, 2500))])
  void Promise.all([painter.ready(), faced, loaded]).then(([paints]) => {
    if (gone || started) return
    if (!paints || !composeFn) return leave()
    started = true
    lay()
    observer.observe(shell)
  })
  const listening = new AbortController()
  const here = { signal: listening.signal }
  const passive = { ...here, passive: true }
  window.addEventListener('scroll', ask, passive)
  window.addEventListener('resize', ask, passive)
  if (!reduced) {
    window.addEventListener('pointermove', fall, passive)
    window.addEventListener('pointerdown', fall, passive)
    shell.addEventListener('click', thrown, here)
  }
  ear.view = view
  window.addEventListener('wc:rain', rained, here)
  window.addEventListener('wc:again', again, here)
  shell.addEventListener('wc:heard', heard, here)
  shell.addEventListener('click', led, here)
  shell.addEventListener('pointerover', wet, here)
  shell.addEventListener('pointerout', dry, here)
  shell.addEventListener('focusin', wet, here)
  shell.addEventListener('focusout', dry, here)
  painter.canvas.addEventListener('webglcontextlost', (event) => event.preventDefault(), here)
  painter.canvas.addEventListener('webglcontextrestored', restored, here)

  const leave = () => {
    gone = true
    cancelAnimationFrame(frameAsked)
    cancelAnimationFrame(composeAsked)
    observer.disconnect()
    listening.abort()
    if (ear.view === view) ear.view = undefined
    tiles.remove()
    delete shell.dataset.painted
  }
  return leave
}
