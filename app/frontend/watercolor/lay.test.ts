// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ear } from '../sound/ear'
import type { Compose, Composition } from './compose'
import { laySheet, seedOfVisit } from './lay'
import { Kind, Painter, type Wash } from './painter'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((r, j) => {
    resolve = r
    reject = j
  })
  return { promise, resolve, reject }
}

function flushMicrotasks() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0))
}

function makeWash(overrides: Partial<Wash> = {}): Wash {
  return {
    kind: Kind.Square,
    x: 40,
    y: 40,
    w: 120,
    h: 120,
    ink: [0.2, 0.4, 0.7],
    ink2: [0.3, 0.5, 0.8],
    density: 0.8,
    seed: [1, 2, 3, 4],
    grow: 0,
    ...overrides,
  }
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = []
  readonly observe = vi.fn()
  readonly unobserve = vi.fn()
  readonly disconnect = vi.fn()
  constructor(readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this)
  }
}

interface FakePainter {
  canvas: HTMLCanvasElement
  ready: ReturnType<typeof vi.fn<() => Promise<boolean>>>
  setPaper: ReturnType<typeof vi.fn>
  setCourse: ReturnType<typeof vi.fn>
  setMask: ReturnType<typeof vi.fn>
  setUp: ReturnType<typeof vi.fn>
  paint: ReturnType<typeof vi.fn>
}

let reducedMotion = false
let fontsReady: Deferred<void>
let painterReady: Deferred<boolean>
let fakePainter: FakePainter
let rafId = 0
let rafQueue: Map<number, FrameRequestCallback>
let cancelRafSpy: ReturnType<typeof vi.fn<(id: number) => void>>
let originalFonts: PropertyDescriptor | undefined
let cleanups: (() => void)[]

function runFrames(now = 1000) {
  const pending = [...rafQueue.entries()]
  rafQueue.clear()
  for (const [, cb] of pending) cb(now)
  return pending.length
}

function track(leave: (() => void) | undefined) {
  if (leave) cleanups.push(leave)
  return leave
}

function makeSheet({ width = 1000, height = 800 }: { width?: number; height?: number } = {}) {
  const shell = document.createElement('div')
  const sheet = document.createElement('div')
  shell.append(sheet)
  document.body.append(shell)

  Object.defineProperty(shell, 'clientWidth', { configurable: true, value: width })
  Object.defineProperty(shell, 'scrollHeight', { configurable: true, value: height })
  vi.spyOn(sheet, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  })
  return { shell, sheet }
}

beforeEach(() => {
  reducedMotion = false
  fontsReady = deferred<void>()
  painterReady = deferred<boolean>()
  FakeResizeObserver.instances = []
  cleanups = []
  rafId = 0
  rafQueue = new Map()
  cancelRafSpy = vi.fn((id: number) => {
    rafQueue.delete(id)
  })

  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = ++rafId
    rafQueue.set(id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', cancelRafSpy)
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)' ? reducedMotion : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))

  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 })

  originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts')
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { ready: fontsReady.promise },
  })

  const fake2d = { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((kind: string) =>
    kind === '2d' ? fake2d : null) as HTMLCanvasElement['getContext'])

  fakePainter = {
    canvas: document.createElement('canvas'),
    ready: vi.fn(() => painterReady.promise),
    setPaper: vi.fn(),
    setCourse: vi.fn(),
    setMask: vi.fn(),
    setUp: vi.fn(),
    paint: vi.fn(),
  }
  vi.spyOn(Painter, 'get').mockReturnValue(fakePainter as unknown as Painter)

  ear.view = undefined
  ear.hears = undefined
  window.history.replaceState({}, '', '/')
  document.body.innerHTML = ''
})

afterEach(() => {
  for (const leave of cleanups) leave()
  cleanups = []
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalFonts) Object.defineProperty(document, 'fonts', originalFonts)
  else delete (document as { fonts?: unknown }).fonts
  ear.view = undefined
  ear.hears = undefined
  window.history.replaceState({}, '', '/')
  document.body.innerHTML = ''
})

describe('seedOfVisit', () => {
  it('returns the numeric seed query parameter when provided', () => {
    window.history.replaceState({}, '', '/?seed=42')
    expect(seedOfVisit()).toBe(42)

    window.history.replaceState({}, '', '/?foo=bar&seed=0')
    expect(seedOfVisit()).toBe(0)
  })

  it('falls back to a bounded random integer when no seed parameter is present', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    expect(seedOfVisit()).toBe(2 ** 30)

    window.history.replaceState({}, '', '/?seed=')
    expect(seedOfVisit()).toBe(2 ** 30)
  })
})

describe('laySheet', () => {
  it('returns undefined when sheet has no parent element', () => {
    const detached = document.createElement('div')
    const compose = vi.fn<Compose>()

    expect(laySheet(detached, compose, 7)).toBeUndefined()
    expect(compose).not.toHaveBeenCalled()
    expect(ear.view).toBeUndefined()
  })

  it('returns undefined when Painter.get() is unavailable', () => {
    vi.spyOn(Painter, 'get').mockReturnValue(undefined)
    const { sheet } = makeSheet()
    const compose = vi.fn<Compose>()

    expect(laySheet(sheet, compose, 7)).toBeUndefined()
    expect(compose).not.toHaveBeenCalled()
    expect(ear.view).toBeUndefined()
  })

  it('waits for both painter.ready() and document.fonts.ready before laying and painting tiles', async () => {
    const { shell, sheet } = makeSheet({ width: 1000, height: 800 })
    const wash = makeWash({ x: 50, y: 50, w: 100, h: 100 })
    const compose = vi.fn<Compose>(() => ({
      washes: [wash],
      paper: [0.97, 0.95, 0.91],
    }))

    const leave = track(laySheet(sheet, compose, 123))!
    expect(leave).toBeTypeOf('function')

    painterReady.resolve(true)
    await flushMicrotasks()
    expect(compose).not.toHaveBeenCalled()
    expect(sheet.querySelectorAll('canvas')).toHaveLength(0)
    expect(shell.dataset.painted).toBeUndefined()

    fontsReady.resolve()
    await flushMicrotasks()

    expect(compose).toHaveBeenCalledTimes(1)
    expect(fakePainter.setPaper).toHaveBeenCalledWith([0.97, 0.95, 0.91])
    expect(sheet.querySelectorAll('canvas')).toHaveLength(2)
    expect(shell.dataset.painted).toBe('')
    expect(FakeResizeObserver.instances[0].observe).toHaveBeenCalledWith(shell)

    expect(runFrames(1000)).toBe(1)
    expect(fakePainter.paint).toHaveBeenCalledTimes(2)
    expect(wash.grow).toBeGreaterThan(0)

    leave()
  })

  it('does not wait indefinitely when document.fonts.ready stalls', async () => {
    vi.useFakeTimers()
    const { shell, sheet } = makeSheet()
    const compose = vi.fn<Compose>(() => ({ washes: [makeWash()], paper: [1, 1, 1] }))

    const leave = track(laySheet(sheet, compose, 9))!
    painterReady.resolve(true)
    await Promise.resolve()
    expect(compose).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(2500)

    expect(compose).toHaveBeenCalledTimes(1)
    expect(shell.dataset.painted).toBe('')
    expect(sheet.querySelectorAll('canvas').length).toBeGreaterThan(0)

    leave()
  })

  it('calls leave and tears down listeners when shader linking fails', async () => {
    const { shell, sheet } = makeSheet()
    const compose = vi.fn<Compose>(() => ({ washes: [makeWash()], paper: [1, 1, 1] }))

    track(laySheet(sheet, compose, 11))
    expect(ear.view).toBeTypeOf('function')

    painterReady.resolve(false)
    fontsReady.resolve()
    await flushMicrotasks()

    expect(compose).not.toHaveBeenCalled()
    expect(sheet.querySelectorAll('canvas')).toHaveLength(0)
    expect(shell.dataset.painted).toBeUndefined()
    expect(ear.view).toBeUndefined()
    expect(FakeResizeObserver.instances[0].disconnect).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new Event('scroll'))
    expect(rafQueue.size).toBe(0)

    const lostEvent = new Event('webglcontextlost', { cancelable: true })
    fakePainter.canvas.dispatchEvent(lostEvent)
    expect(lostEvent.defaultPrevented).toBe(false)

    fakePainter.canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(fakePainter.setUp).not.toHaveBeenCalled()
  })

  it('treats early frame() ticks and bare-paper clicks before tiles exist as harmless', async () => {
    const { shell, sheet } = makeSheet()
    const hears = vi.fn()
    ear.hears = hears
    const compose = vi.fn<Compose>(() => ({ washes: [makeWash()], paper: [1, 1, 1] }))

    const leave = track(laySheet(sheet, compose, 17))!

    window.dispatchEvent(new Event('scroll'))
    expect(rafQueue.size).toBe(1)
    expect(() => runFrames(100)).not.toThrow()
    expect(fakePainter.paint).not.toHaveBeenCalled()
    expect(rafQueue.size).toBe(0)

    shell.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 500, clientY: 500 }))
    expect(hears).not.toHaveBeenCalled()
    expect(rafQueue.size).toBe(0)

    painterReady.resolve(true)
    fontsReady.resolve()
    await flushMicrotasks()
    runFrames(200)
    runFrames(2200)
    expect(rafQueue.size).toBe(0)
    hears.mockClear()

    shell.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 500, clientY: 500 }))
    expect(hears).toHaveBeenCalledWith(expect.objectContaining({ gesture: 'splash' }))
    expect(rafQueue.size).toBe(1)

    leave()
  })

  it('says when it is laid, once what it composes stands where it will', async () => {
    const { shell, sheet } = makeSheet()
    const order: string[] = []
    shell.addEventListener('wc:laid', () => order.push('laid'))
    track(
      laySheet(
        sheet,
        () => {
          order.push('composed')
          return { washes: [makeWash()], paper: [1, 1, 1] }
        },
        17,
      ),
    )
    painterReady.resolve(true)
    fontsReady.resolve()
    await flushMicrotasks()
    expect(order.slice(0, 2)).toEqual(['composed', 'laid'])
  })

  it.each(['wc-ink', 'wc-pens'])('throws no paint and drops no water where it is drawn on (%s)', async (name) => {
    const { shell, sheet } = makeSheet()
    const drawn = document.createElement('div')
    drawn.className = name
    shell.append(drawn)
    const hears = vi.fn()
    ear.hears = hears
    track(laySheet(sheet, () => ({ washes: [makeWash()], paper: [1, 1, 1] }), 17))
    painterReady.resolve(true)
    fontsReady.resolve()
    await flushMicrotasks()
    runFrames(200)
    runFrames(2200)
    hears.mockClear()

    drawn.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 500, clientY: 500 }))
    drawn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 80, clientY: 80 }))
    expect(hears).not.toHaveBeenCalled()

    shell.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 80, clientY: 80 }))
    expect(hears).toHaveBeenCalledWith(expect.objectContaining({ gesture: 'drop' }))
  })

  it('tears down cleanly without painting if unmounted before ready() resolves', async () => {
    const { shell, sheet } = makeSheet()
    const compose = vi.fn<Compose>(() => ({ washes: [makeWash()], paper: [1, 1, 1] }))

    const leave = track(laySheet(sheet, compose, 21))!
    leave()

    painterReady.resolve(true)
    fontsReady.resolve()
    await flushMicrotasks()

    expect(compose).not.toHaveBeenCalled()
    expect(fakePainter.setPaper).not.toHaveBeenCalled()
    expect(fakePainter.paint).not.toHaveBeenCalled()
    expect(sheet.querySelectorAll('canvas')).toHaveLength(0)
    expect(shell.dataset.painted).toBeUndefined()
    expect(FakeResizeObserver.instances[0].observe).not.toHaveBeenCalled()
  })

  it('settles washes immediately under prefers-reduced-motion without animation or splash listeners', async () => {
    reducedMotion = true
    const { shell, sheet } = makeSheet()
    const floodEl = document.createElement('a')
    shell.append(floodEl)
    const normalWash = makeWash({ x: 20, y: 20, w: 100, h: 100 })
    const floodWash = makeWash({ x: 200, y: 200, w: 100, h: 100, flood: floodEl })
    const compose = vi.fn<Compose>(() => ({
      washes: [normalWash, floodWash],
      paper: [0.97, 0.95, 0.91],
    }))

    const leave = track(laySheet(sheet, compose, 33))!
    painterReady.resolve(true)
    fontsReady.resolve()
    await flushMicrotasks()

    expect(normalWash.grow).toBe(1)
    expect(floodWash.grow).toBe(0)

    runFrames(500)
    expect(fakePainter.paint).toHaveBeenCalledTimes(2)
    expect(rafQueue.size).toBe(0)

    const hears = vi.fn()
    ear.hears = hears
    shell.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 600, clientY: 600 }))
    window.dispatchEvent(new Event('wc:again'))
    expect(hears).not.toHaveBeenCalled()
    expect(normalWash.grow).toBe(1)
    expect(rafQueue.size).toBe(0)

    leave()
  })

  it('handles WebGL context loss and restore by calling painter.setUp() and re-painting tiles', async () => {
    const { sheet } = makeSheet()
    const washes = [makeWash({ x: 10, y: 10, w: 100, h: 100 })]
    const compose = vi.fn<Compose>((): Composition => ({
      washes: washes.map((w) => ({ ...w })),
      paper: [0.96, 0.94, 0.9],
    }))

    const leave = track(laySheet(sheet, compose, 55))!
    painterReady.resolve(true)
    fontsReady.resolve()
    await flushMicrotasks()

    runFrames(1000)
    expect(fakePainter.paint).toHaveBeenCalledTimes(2)
    runFrames(3000)
    expect(rafQueue.size).toBe(0)
    fakePainter.paint.mockClear()

    const lost = new Event('webglcontextlost', { cancelable: true })
    fakePainter.canvas.dispatchEvent(lost)
    expect(lost.defaultPrevented).toBe(true)

    fakePainter.canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(fakePainter.setUp).toHaveBeenCalledTimes(1)
    expect(rafQueue.size).toBe(1)

    runFrames(3100)
    expect(compose).toHaveBeenCalledTimes(2)
    expect(fakePainter.setPaper).toHaveBeenCalledTimes(2)
    expect(rafQueue.size).toBe(1)

    runFrames(3200)
    expect(fakePainter.paint).toHaveBeenCalledTimes(2)

    leave()
  })

  it('cleanup removes listeners, disconnects observer, cancels pending rAFs, clears ear.view, and removes tiles', async () => {
    const { shell, sheet } = makeSheet()
    const compose = vi.fn<Compose>(() => ({ washes: [makeWash()], paper: [1, 1, 1] }))

    const leave = track(laySheet(sheet, compose, 77))!
    painterReady.resolve(true)
    fontsReady.resolve()
    await flushMicrotasks()

    const pendingFrameId = [...rafQueue.keys()][0]
    expect(pendingFrameId).toBeDefined()
    fakePainter.canvas.dispatchEvent(new Event('webglcontextrestored'))
    const pendingComposeId = [...rafQueue.keys()][1]
    expect(pendingComposeId).toBeDefined()

    expect(sheet.querySelectorAll('canvas')).toHaveLength(2)
    expect(shell.dataset.painted).toBe('')
    expect(ear.view).toBeTypeOf('function')

    leave()

    expect(cancelRafSpy).toHaveBeenCalledWith(pendingFrameId)
    expect(cancelRafSpy).toHaveBeenCalledWith(pendingComposeId)
    expect(rafQueue.size).toBe(0)
    expect(FakeResizeObserver.instances[0].disconnect).toHaveBeenCalledTimes(1)
    expect(sheet.querySelectorAll('canvas')).toHaveLength(0)
    expect(shell.dataset.painted).toBeUndefined()
    expect(ear.view).toBeUndefined()

    fakePainter.setUp.mockClear()
    const hears = vi.fn()
    ear.hears = hears
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('resize'))
    window.dispatchEvent(new Event('wc:rain'))
    window.dispatchEvent(new Event('wc:again'))
    shell.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 500, clientY: 500 }))
    const lost = new Event('webglcontextlost', { cancelable: true })
    fakePainter.canvas.dispatchEvent(lost)
    fakePainter.canvas.dispatchEvent(new Event('webglcontextrestored'))

    expect(rafQueue.size).toBe(0)
    expect(hears).not.toHaveBeenCalled()
    expect(lost.defaultPrevented).toBe(false)
    expect(fakePainter.setUp).not.toHaveBeenCalled()
  })

  it('waits for a deferred Promise<Compose> that resolves after painter.ready() and fonts.ready, then paints normally', async () => {
    const { shell, sheet } = makeSheet({ width: 1000, height: 800 })
    const wash = makeWash({ x: 50, y: 50, w: 100, h: 100 })
    const compose = vi.fn<Compose>(() => ({
      washes: [wash],
      paper: [0.97, 0.95, 0.91],
    }))
    const composeReady = deferred<Compose>()

    const leave = track(laySheet(sheet, composeReady.promise, 123))!

    painterReady.resolve(true)
    fontsReady.resolve()
    await flushMicrotasks()

    expect(compose).not.toHaveBeenCalled()
    expect(sheet.querySelectorAll('canvas')).toHaveLength(0)
    expect(shell.dataset.painted).toBeUndefined()
    expect(FakeResizeObserver.instances[0].observe).not.toHaveBeenCalled()

    composeReady.resolve(compose)
    await flushMicrotasks()

    expect(compose).toHaveBeenCalledTimes(1)
    expect(fakePainter.setPaper).toHaveBeenCalledWith([0.97, 0.95, 0.91])
    expect(sheet.querySelectorAll('canvas')).toHaveLength(2)
    expect(shell.dataset.painted).toBe('')
    expect(FakeResizeObserver.instances[0].observe).toHaveBeenCalledWith(shell)

    expect(runFrames(1000)).toBe(1)
    expect(fakePainter.paint).toHaveBeenCalledTimes(2)
    expect(wash.grow).toBeGreaterThan(0)

    leave()
  })

  it('tears down listeners, ResizeObserver, and ear.view via leave() when Promise<Compose> rejects', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (event: PromiseRejectionEvent) => unhandled.push(event.reason)
    window.addEventListener('unhandledrejection', onUnhandled)

    try {
      const { shell, sheet } = makeSheet()
      const composeReady = deferred<Compose>()

      track(laySheet(sheet, composeReady.promise, 19))
      expect(ear.view).toBeTypeOf('function')

      painterReady.resolve(true)
      fontsReady.resolve()
      composeReady.reject(new Error('composer chunk failed'))
      await flushMicrotasks()

      expect(unhandled).toEqual([])
      expect(sheet.querySelectorAll('canvas')).toHaveLength(0)
      expect(shell.dataset.painted).toBeUndefined()
      expect(ear.view).toBeUndefined()
      expect(FakeResizeObserver.instances[0].disconnect).toHaveBeenCalledTimes(1)

      window.dispatchEvent(new Event('scroll'))
      expect(rafQueue.size).toBe(0)

      const lostEvent = new Event('webglcontextlost', { cancelable: true })
      fakePainter.canvas.dispatchEvent(lostEvent)
      expect(lostEvent.defaultPrevented).toBe(false)

      fakePainter.canvas.dispatchEvent(new Event('webglcontextrestored'))
      expect(fakePainter.setUp).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('unhandledrejection', onUnhandled)
    }
  })

  it('does not double-lay or skip observer.observe(shell) when restored() fires while Promise<Compose> is pending, then repaints on restore after started', async () => {
    const { shell, sheet } = makeSheet()
    const compose = vi.fn<Compose>(() => ({ washes: [makeWash()], paper: [1, 1, 1] }))
    const composeReady = deferred<Compose>()

    const leave = track(laySheet(sheet, composeReady.promise, 29))!
    painterReady.resolve(true)
    fontsReady.resolve()
    await flushMicrotasks()

    fakePainter.canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(fakePainter.setUp).toHaveBeenCalledTimes(1)
    expect(rafQueue.size).toBe(0)
    expect(compose).not.toHaveBeenCalled()
    expect(fakePainter.paint).not.toHaveBeenCalled()
    expect(sheet.querySelectorAll('canvas')).toHaveLength(0)
    expect(shell.dataset.painted).toBeUndefined()

    composeReady.resolve(compose)
    await flushMicrotasks()

    expect(compose).toHaveBeenCalledTimes(1)
    expect(FakeResizeObserver.instances[0].observe).toHaveBeenCalledTimes(1)
    expect(FakeResizeObserver.instances[0].observe).toHaveBeenCalledWith(shell)
    expect(shell.dataset.painted).toBe('')
    expect(runFrames(500)).toBe(1)
    expect(fakePainter.paint).toHaveBeenCalledTimes(2)
    runFrames(2500)
    fakePainter.paint.mockClear()

    fakePainter.canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(fakePainter.setUp).toHaveBeenCalledTimes(2)
    expect(rafQueue.size).toBe(1)

    runFrames(2600)
    expect(compose).toHaveBeenCalledTimes(2)
    expect(rafQueue.size).toBe(1)

    runFrames(2700)
    expect(fakePainter.paint).toHaveBeenCalledTimes(2)

    leave()
  })

  it('does not compose or paint when leave() is called while Promise<Compose> is pending', async () => {
    const { shell, sheet } = makeSheet()
    const compose = vi.fn<Compose>(() => ({ washes: [makeWash()], paper: [1, 1, 1] }))
    const composeReady = deferred<Compose>()

    const leave = track(laySheet(sheet, composeReady.promise, 31))!
    painterReady.resolve(true)
    fontsReady.resolve()
    await flushMicrotasks()

    leave()
    composeReady.resolve(compose)
    await flushMicrotasks()
    runFrames(600)

    expect(compose).not.toHaveBeenCalled()
    expect(fakePainter.setPaper).not.toHaveBeenCalled()
    expect(fakePainter.paint).not.toHaveBeenCalled()
    expect(sheet.querySelectorAll('canvas')).toHaveLength(0)
    expect(shell.dataset.painted).toBeUndefined()
    expect(ear.view).toBeUndefined()
    expect(FakeResizeObserver.instances[0].observe).not.toHaveBeenCalled()
  })

  it('suppresses unhandled rejection when Promise<Compose> rejects after early return on detached sheet or missing painter', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (event: PromiseRejectionEvent) => unhandled.push(event.reason)
    window.addEventListener('unhandledrejection', onUnhandled)

    try {
      const detached = document.createElement('div')
      const detachedCompose = deferred<Compose>()
      expect(laySheet(detached, detachedCompose.promise, 7)).toBeUndefined()
      detachedCompose.reject(new Error('detached rejection'))

      vi.spyOn(Painter, 'get').mockReturnValue(undefined)
      const { sheet } = makeSheet()
      const missingPainterCompose = deferred<Compose>()
      expect(laySheet(sheet, missingPainterCompose.promise, 8)).toBeUndefined()
      missingPainterCompose.reject(new Error('missing painter rejection'))

      await flushMicrotasks()
      expect(unhandled).toEqual([])
    } finally {
      window.removeEventListener('unhandledrejection', onUnhandled)
    }
  })

  describe('once it is laid', () => {
    async function laid(washes: Wash[]) {
      const { shell, sheet } = makeSheet()
      const leave = track(laySheet(sheet, () => ({ washes, paper: [1, 1, 1] }), 17))!
      painterReady.resolve(true)
      fontsReady.resolve()
      await flushMicrotasks()
      runFrames(0)
      runFrames(5000)
      vi.spyOn(performance, 'now').mockReturnValue(10_000)
      vi.mocked(sheet.getBoundingClientRect).mockReturnValue({ ...sheet.getBoundingClientRect(), left: 10, top: 20 })
      return { shell, leave }
    }

    const point = (type: string, clientX = 0, clientY = 0) => new PointerEvent(type, { bubbles: true, clientX, clientY })

    it('keeps the newer sheet audible when the older sheet leaves', async () => {
      const older = await laid([makeWash({ ink: [0, 0, 0] })])
      await laid([makeWash({ ink: [1, 1, 1] })])

      older.leave()
      expect(ear.view?.()).toEqual({ light: 1, warmth: 0.5 })
    })

    it('drops water on the topmost open wash under the pointer', async () => {
      const below = makeWash()
      const open = makeWash()
      const still = makeWash({ still: true })
      await laid([below, open, still])
      const hears = vi.fn()
      ear.hears = hears

      window.dispatchEvent(point('pointerdown', 90, 120))
      vi.mocked(performance.now).mockReturnValue(10_500)
      window.dispatchEvent(point('pointerdown', 100, 120))
      runFrames(10_500 + 1700)

      expect(open.drop).toEqual([90, 100, 48, 1])
      expect(below.drop).toBeUndefined()
      expect(still.drop).toBeUndefined()
      expect(rafQueue.size).toBe(0)
      expect(hears).toHaveBeenCalledTimes(2)
      const heard = hears.mock.calls[0][0]
      expect(heard.gesture).toBe('drop')
      expect(heard.light).toBeCloseTo(0.4)
      expect(heard.warmth).toBeCloseTo(0.05)
    })

    it('takes a point on the left and top edge of a wash for in it, and on the right and bottom edge for out', async () => {
      await laid([makeWash()])
      const hears = vi.fn()
      ear.hears = hears
      const on = (x: number, y: number) => {
        hears.mockClear()
        window.dispatchEvent(point('pointerdown', x + 10, y + 20))
        return hears.mock.calls.length
      }
      expect([on(40, 40), on(159, 159), on(39, 40), on(40, 39), on(160, 40), on(40, 160)]).toEqual([1, 1, 0, 0, 0, 0])
    })

    it('rains on an open wash, choosing the wash before the place', async () => {
      const rainedOn = makeWash({ x: 100, y: 100, w: 100, h: 200 })
      await laid([makeWash(), rainedOn, makeWash({ still: true })])
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.9).mockReturnValueOnce(0.25).mockReturnValueOnce(0.75)

      window.dispatchEvent(new Event('wc:rain'))
      runFrames(10_000 + 1700)

      expect(Math.random).toHaveBeenCalledTimes(3)
      expect(rainedOn.drop).toEqual([140, 220, 28, 0.9])
    })

    it('drops water on a stroke that sounded, and later on its other voices, in place of any drop there', async () => {
      const staff = document.createElement('div')
      const stroke = document.createElement('i')
      staff.dataset.paint = 'staff'
      staff.append(stroke)
      const own = makeWash({ x: 100, y: 100, w: 20, h: 40, stands: stroke })
      const mirrored = makeWash({ x: 100, y: 260, w: 20, h: 40 })
      const { shell } = await laid([own, mirrored])
      shell.append(staff)
      vi.spyOn(staff, 'getBoundingClientRect').mockReturnValue({ ...staff.getBoundingClientRect(), top: 120, height: 200 })

      window.dispatchEvent(point('pointerdown', 120, 300)) // the drop that is to fall takes the place of this one
      stroke.dispatchEvent(new Event('wc:heard', { bubbles: true }))
      runFrames(10_059)
      expect(own.drop?.[0]).toBe(110)
      expect(mirrored.drop).toBeUndefined()

      runFrames(10_060 + 1700)
      expect(own.drop).toEqual([110, 120, 20, 1])
      expect(mirrored.drop).toEqual([110, 280, 16.8, 1.1])
    })

    it('leads to what the pressed square stands for', async () => {
      const to = document.createElement('p')
      to.scrollIntoView = vi.fn()
      const { shell } = await laid([makeWash({ leads: to })])
      const article = document.createElement('div')
      article.dataset.of = 'article'
      shell.append(article)

      article.dispatchEvent(point('click', 400, 400))
      expect(to.scrollIntoView).not.toHaveBeenCalled()
      article.dispatchEvent(point('click', 100, 120))
      expect(to.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })
    })

    it('floods from where the pointer came in, and dries when it goes', async () => {
      const link = document.createElement('a')
      const wash = makeWash({ flood: link })
      const { shell } = await laid([wash])
      shell.append(link)

      link.dispatchEvent(point('pointerover', 80, 150))
      runFrames(10_900)
      expect(wash.from).toEqual([0.25, 0.75])
      expect(wash.grow).toBe(1)
      expect(ear.view?.()).toBeUndefined()

      link.dispatchEvent(point('pointerout'))
      runFrames(10_500)
      expect(wash.grow).toBe(0)
    })

    it('weighs the light and warmth of visible paint up to 60,000 square pixels per wash', async () => {
      await laid([
        makeWash({ w: 100, h: 100, ink: [1, 1, 1] }),
        makeWash({ w: 100, h: 300, ink: [0.5, 0, 0] }),
        makeWash({ w: 300, h: 300, ink: [0, 0, 1] }),
        makeWash({ kind: Kind.Pencil, ink: [0, 0, 1] }),
      ])
      const view = ear.view?.()
      expect(view?.light).toBeCloseTo((1 + 3 * 0.15 + 6 * 0.2) / 10, 6)
      expect(view?.warmth).toBeCloseTo((0.5 + 3 * 0.95) / 10, 6)
    })

    it.each([
      ['a link', 'a'],
      ['a button', 'button'],
      ['a field', 'input'],
      ['code', 'pre'],
    ])('throws no paint when %s is pressed', async (_, tag) => {
      const { shell } = await laid([makeWash()])
      const pressed = document.createElement(tag)
      shell.append(pressed)
      const hears = vi.fn()
      ear.hears = hears

      pressed.dispatchEvent(point('click', 500, 500))
      expect(hears).not.toHaveBeenCalled()
      shell.dispatchEvent(point('click', 500, 500))
      expect(hears).toHaveBeenCalledWith(expect.objectContaining({ gesture: 'splash' }))
    })

    it('throws no paint at a wash, with another button, or while somebody selects what is written', async () => {
      const { shell } = await laid([makeWash()])
      const hears = vi.fn()
      ear.hears = hears

      shell.dispatchEvent(point('click', 100, 120))
      shell.dispatchEvent(new PointerEvent('click', { bubbles: true, button: 2, clientX: 500, clientY: 500 }))
      const selection = vi.spyOn(window, 'getSelection').mockReturnValue({ isCollapsed: false } as Selection)
      shell.dispatchEvent(point('click', 500, 500))
      expect(hears).not.toHaveBeenCalled()

      selection.mockReturnValue({ isCollapsed: true } as Selection)
      shell.dispatchEvent(point('click', 500, 500))
      expect(hears).toHaveBeenCalledTimes(1)
    })

    it('takes the oldest splash off the paper when a thirteenth is thrown', async () => {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1500 })
      const washes = [makeWash()]
      const { shell } = await laid(washes)
      const throwAt = (x: number, y: number) => {
        shell.dispatchEvent(point('click', x, y))
        runFrames(20_000)
      }
      throwAt(500, 120)
      const oldest = washes.slice(1)
      expect(oldest.length).toBeGreaterThan(0)
      for (let i = 0; i < 11; i++) throwAt(500, 1400)
      const shown = () => fakePainter.paint.mock.lastCall?.[3] as Wash[]
      expect(shown()).toEqual(expect.arrayContaining(oldest))

      fakePainter.paint.mockClear()
      throwAt(500, 1400)
      expect(shown().filter((wash) => oldest.includes(wash))).toEqual([])
      expect(shown().length).toBeGreaterThan(1)
      expect(fakePainter.paint.mock.calls.map(([, tile]) => tile.y)).toContain(0) // where it was is painted over
    })

    it('drops water where a mouse comes into a wash, once, and where a finger presses but not where it moves', async () => {
      await laid([makeWash()])
      const hears = vi.fn()
      ear.hears = hears
      const by = (type: string, pointerType: string) => {
        hears.mockClear()
        window.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType, clientX: 100, clientY: 120 }))
        return hears.mock.calls.length
      }
      expect(by('pointermove', 'touch')).toBe(0)
      expect(by('pointermove', 'mouse')).toBe(1)
      expect(by('pointermove', 'mouse')).toBe(0)
      expect(by('pointerdown', 'touch')).toBe(1)
    })

    it('rains on nothing when no open wash is in the window', async () => {
      const { shell } = await laid([makeWash({ still: true }), makeWash({ w: 10 }), makeWash()])
      const sheet = shell.firstElementChild!
      const here = sheet.getBoundingClientRect()
      const hears = vi.fn()
      ear.hears = hears
      vi.mocked(sheet.getBoundingClientRect).mockReturnValue({ ...here, top: 3000 })
      window.dispatchEvent(new Event('wc:rain'))
      vi.mocked(sheet.getBoundingClientRect).mockReturnValue({ ...here, top: -3000 })
      window.dispatchEvent(new Event('wc:rain'))
      expect(hears).not.toHaveBeenCalled()
      expect(rafQueue.size).toBe(0)

      vi.mocked(sheet.getBoundingClientRect).mockReturnValue(here)
      vi.spyOn(Math, 'random').mockReturnValue(0)
      window.dispatchEvent(new Event('wc:rain'))
      expect(hears).toHaveBeenCalledTimes(1)
      expect(hears.mock.calls[0][0].size).toBeCloseTo(120 / 700) // on the wash that is large enough
    })

    it('has no light or warmth to tell where the window holds no paint', async () => {
      await laid([makeWash({ kind: Kind.Pencil }), makeWash({ y: 5000 })])
      expect(ear.view?.()).toBeUndefined()
    })

    it('paints the page again from bare paper, with no drops, and leaves what is flooded', async () => {
      const link = document.createElement('a')
      const early = makeWash()
      const late = makeWash({ x: 300, delay: 1000 })
      const flooded = makeWash({ x: 600, flood: link })
      const { shell } = await laid([early, late, flooded])
      shell.append(link)
      window.dispatchEvent(point('pointerdown', 100, 120))
      link.dispatchEvent(point('pointerover', 620, 120))
      runFrames(20_000)
      expect([early.grow, late.grow, flooded.grow]).toEqual([1, 1, 1])
      expect(early.drop).toBeDefined()

      window.dispatchEvent(new Event('wc:again'))
      expect([early.grow, late.grow, flooded.grow]).toEqual([0, 0, 1])
      expect(early.drop).toBeUndefined()

      runFrames(30_000)
      runFrames(30_900)
      expect(early.grow).toBeGreaterThan(0.5)
      expect(late.grow).toBe(0) // it waits as long as it did at first
      runFrames(40_000)
      expect([early.grow, late.grow, flooded.grow]).toEqual([1, 1, 1])
    })

    it('under reduced motion lets rain and strokes sound without a drop, leads without gliding and floods at once', async () => {
      reducedMotion = true
      const link = document.createElement('a')
      const staff = document.createElement('div')
      staff.dataset.paint = 'staff'
      const stroke = document.createElement('i')
      staff.append(stroke)
      const article = document.createElement('div')
      article.dataset.of = 'article'
      const to = document.createElement('p')
      to.scrollIntoView = vi.fn()
      const wash = makeWash({ leads: to, stands: stroke })
      const flooded = makeWash({ x: 600, flood: link })
      const { shell } = await laid([wash, flooded])
      shell.append(link, staff, article)
      const hears = vi.fn()
      ear.hears = hears

      window.dispatchEvent(new Event('wc:rain'))
      expect(hears).toHaveBeenCalledWith(expect.objectContaining({ gesture: 'rain' }))
      stroke.dispatchEvent(new Event('wc:heard', { bubbles: true }))
      runFrames(12_000)
      expect(wash.drop).toBeUndefined()

      article.dispatchEvent(point('click', 100, 120))
      expect(to.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'center' })

      link.dispatchEvent(point('pointerover', 620, 120))
      runFrames(10_001)
      expect(flooded.grow).toBe(1)
    })

    it('floods a link that is tabbed to, and keeps it wet while the pointer moves about inside it', async () => {
      const link = document.createElement('a')
      const inside = document.createElement('span')
      link.append(inside)
      const wash = makeWash({ flood: link, from: [0.5, 0.5] })
      const { shell } = await laid([wash])
      shell.append(link)

      link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      runFrames(10_900)
      expect(wash.grow).toBe(1)
      expect(wash.from).toEqual([0.5, 0.5])

      link.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: inside }))
      runFrames(20_000)
      expect(wash.grow).toBe(1)

      link.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      runFrames(20_000)
      expect(wash.grow).toBe(0)
    })

    it('listens to nothing after it leaves', async () => {
      const link = document.createElement('a')
      const { shell, leave } = await laid([makeWash({ flood: link, stands: link }), makeWash()])
      const staff = document.createElement('div')
      staff.dataset.paint = 'staff'
      staff.append(link)
      shell.append(staff)
      const hears = vi.fn()
      ear.hears = hears
      leave()

      window.dispatchEvent(point('pointermove', 100, 120))
      window.dispatchEvent(point('pointerdown', 100, 120))
      for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout', 'wc:heard', 'click']) link.dispatchEvent(point(type, 100, 120))

      expect(hears).not.toHaveBeenCalled()
      expect(performance.now).not.toHaveBeenCalled()
      expect(rafQueue.size).toBe(0)
    })
  })

  describe('down a long page', () => {
    async function lay(washes: Wash[], { width = 1000, height = 8000, top = 0, more = {} as Partial<Composition> } = {}) {
      const { shell, sheet } = makeSheet({ width, height })
      const rect = sheet.getBoundingClientRect()
      const scrollTo = (y: number) => {
        vi.mocked(sheet.getBoundingClientRect).mockReturnValue({ ...rect, top: -y })
        window.dispatchEvent(new Event('scroll'))
      }
      vi.mocked(sheet.getBoundingClientRect).mockReturnValue({ ...rect, top: -top })
      const compose = vi.fn<Compose>(() => ({ washes, paper: [1, 1, 1], ...more }))
      track(laySheet(sheet, compose, 17))
      painterReady.resolve(true)
      fontsReady.resolve()
      await flushMicrotasks()
      const canvases = () => [...sheet.querySelectorAll('canvas')]
      const shown = () => canvases().filter((canvas) => canvas.width > 0).map((canvas) => parseFloat(canvas.style.top))
      return { shell, compose, scrollTo, canvases, shown }
    }

    it('paints what is in the window first, then what is near it a tile a frame', async () => {
      const { shown } = await lay([], { top: 2000 })
      runFrames(0)
      const first = shown()
      expect(first).toEqual(expect.arrayContaining([1536, 2048, 2560]))
      expect(first).toHaveLength(4)
      runFrames(16)
      expect(shown()).toEqual([1024, 1536, 2048, 2560, 3072])
      runFrames(32)
      expect(rafQueue.size).toBe(0)
    })

    it('gives up the tiles that are far behind, and paints them when the reader comes back', async () => {
      const { shown, scrollTo } = await lay([])
      runFrames(0)
      runFrames(16)
      expect(shown()).toContain(0)
      scrollTo(1500)
      runFrames(32)
      expect(shown()).toContain(0) // not far enough
      scrollTo(6000)
      runFrames(48)
      expect(shown()).not.toContain(0)
      scrollTo(0)
      fakePainter.paint.mockClear()
      runFrames(64)
      expect(shown()).toContain(0)
      expect(fakePainter.paint.mock.calls.map(([, tile]) => tile.y)).toContain(0)
    })

    it('lays a wash when it is first seen, sooner than it would have been at the start', async () => {
      const wash = makeWash({ y: 3000, delay: 1000 })
      const { scrollTo } = await lay([wash])
      runFrames(0)
      runFrames(5000)
      expect(wash.grow).toBe(0)
      scrollTo(2800)
      runFrames(10_000)
      expect(wash.grow).toBe(0)
      runFrames(10_800)
      expect(wash.grow).toBeGreaterThan(0)
    })

    it('sounds a letter as a letter, a lone letter as a square, a pencil line light and small, and nothing below the window', async () => {
      const hears = vi.fn()
      ear.hears = hears
      const unseen = makeWash({ y: 830 })
      await lay([
        makeWash({ kind: Kind.Letter, index: 3 }),
        makeWash({ kind: Kind.Letter }),
        makeWash({ kind: Kind.Pencil, ink: [0, 0, 0] }),
        unseen,
      ])
      runFrames(0)
      const heard = hears.mock.calls.map(([one]) => one)
      expect(heard.map((one) => one.gesture)).toEqual(['letter', 'square', 'square'])
      expect(heard[0].index).toBe(3)
      expect(heard[2].light).toBe(1)
      expect(heard[2].size).toBe(0.01)
      expect(unseen.grow).toBeGreaterThan(0)
    })

    it('sounds and describes the washes in the current window after scrolling', async () => {
      const hears = vi.fn()
      ear.hears = hears
      const { scrollTo } = await lay([
        makeWash({ ink: [1, 1, 1] }),
        makeWash({ kind: Kind.Bank, delay: 3000, ink: [1, 1, 1] }),
        makeWash({ kind: Kind.Run, y: 3000, ink: [0, 0, 1] }),
      ])
      runFrames(0)
      runFrames(1500)
      expect(ear.view?.()).toEqual({ light: 1, warmth: 0.5 })
      expect(hears.mock.calls.map(([wash]) => wash.gesture)).toEqual(['square'])

      scrollTo(3000)
      runFrames(3000) // The delayed bank begins offscreen as the run starts in view.
      expect(hears.mock.calls.map(([wash]) => wash.gesture)).toEqual(['square', 'run'])
      expect(ear.view?.()).toBeUndefined()
      runFrames(5000)
      expect(ear.view?.()).toEqual({ light: 0.2, warmth: 0 })

      scrollTo(0)
      expect(ear.view?.()).toEqual({ light: 1, warmth: 0.5 })
    })

    it('tells all there is of a wash: where, how large, how light and warm, how long, and which it is', async () => {
      const hears = vi.fn()
      ear.hears = hears
      await lay([
        makeWash({ kind: Kind.Letter, x: 700, w: 100, h: 49, ink: [0.5, 0.25, 0], lasts: 2500, index: 3 }),
        makeWash({ x: -2000 }),
        makeWash({ x: 2000, w: 3000, h: 400, ink: [1, 1, 0] }),
      ])
      runFrames(0)
      const [letter, left, right] = hears.mock.calls.map(([one]) => one)
      expect(letter).toEqual({
        gesture: 'letter',
        pan: expect.closeTo(0.5),
        size: expect.closeTo(0.1),
        light: expect.closeTo(0.275),
        warmth: expect.closeTo(0.95),
        lasts: 2.5,
        index: 3,
      })
      expect([left.pan, right.pan]).toEqual([-1, 1])
      expect([right.size, right.warmth]).toEqual([1, 1])
      expect(left.lasts).toBe(1.5)
    })

    it('sounds each kind of wash as its own gesture, in the order they are laid, and nothing above the window', async () => {
      const hears = vi.fn()
      ear.hears = hears
      const unseen = makeWash({ y: 860 })
      await lay([makeWash({ kind: Kind.Bank, y: 1100 }), makeWash({ kind: Kind.Run, y: 1100 }), unseen, makeWash({ kind: Kind.Puddle, y: 1100 }), makeWash({ y: 1100 })], { top: 1000 })
      runFrames(0)
      expect(hears.mock.calls.map(([one]) => one.gesture)).toEqual(['bank', 'run', 'puddle', 'square'])
      expect(unseen.grow).toBeGreaterThan(0)
    })

    it('measures what asks for paint from the corner of the sheet', async () => {
      const { shell, sheet } = makeSheet()
      vi.mocked(sheet.getBoundingClientRect).mockReturnValue({ ...sheet.getBoundingClientRect(), left: 10, top: -100 })
      const keyed = document.createElement('h1')
      keyed.dataset.paint = 'title'
      keyed.dataset.key = 'a-slug'
      keyed.textContent = 'A title'
      const bare = document.createElement('h2')
      bare.dataset.paint = 'heading'
      bare.textContent = 'Thoughts'
      shell.append(keyed, document.createElement('p'), bare)
      vi.spyOn(keyed, 'getBoundingClientRect').mockReturnValue({ ...keyed.getBoundingClientRect(), left: 60, top: 40, width: 300, height: 80 })
      const compose = vi.fn<Compose>(() => ({ washes: [], paper: [1, 1, 1] }))
      track(laySheet(sheet, compose, 17))
      painterReady.resolve(true)
      fontsReady.resolve()
      await flushMicrotasks()

      const boxes = compose.mock.calls[0][0].boxes()
      expect(boxes).toHaveLength(2)
      expect(boxes[0]).toEqual({ name: 'title', key: 'a-slug', element: keyed, x: 50, y: 140, w: 300, h: 80 })
      expect(boxes[1]).toMatchObject({ name: 'heading', key: 'Thoughts' })
    })

    it('gives the painter the course and the mask the page is composed with', async () => {
      const course = { step: 12, points: new Float32Array(4) }
      const mask = { width: 2, height: 1, field: new Uint8Array(2) }
      await lay([], { more: { course, mask } })
      expect(fakePainter.setCourse).toHaveBeenCalledWith(course)
      expect(fakePainter.setMask).toHaveBeenCalledWith(2, 1, mask.field)
    })

    it('composes again when the page takes another size, with the paint already dry', async () => {
      const washes = [makeWash()]
      const { shell, compose, canvases } = await lay(washes, { height: 800 })
      runFrames(0)
      runFrames(5000)
      const { callback } = FakeResizeObserver.instances[0]
      callback([], {} as ResizeObserver)
      expect(rafQueue.size).toBe(0) // the same size

      Object.defineProperty(shell, 'clientWidth', { configurable: true, value: 600 })
      const before = canvases()
      callback([], {} as ResizeObserver)
      callback([], {} as ResizeObserver)
      runFrames(6000)
      expect(compose).toHaveBeenCalledTimes(2)
      expect(compose.mock.lastCall?.[0].width).toBe(600)
      expect(washes[0].grow).toBe(1)
      expect(canvases()).toHaveLength(2)
      expect(canvases().some((canvas) => before.includes(canvas))).toBe(false)
    })

    it('is not laid where a canvas gives nothing to paint with, and paints the tiles it has', async () => {
      const context = {} as CanvasRenderingContext2D
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(context as never).mockReturnValueOnce(null)
      const { shell, canvases, scrollTo } = await lay([], { height: 1500 })
      expect(canvases()).toHaveLength(1)
      expect(shell.dataset.painted).toBeUndefined()
      expect(rafQueue.size).toBe(0)

      scrollTo(0)
      runFrames(0)
      expect(fakePainter.paint).toHaveBeenCalledTimes(1)
    })

    it('paints again only what moved, in every tile it reaches', async () => {
      const settled = { grow: 1, kind: Kind.Pencil }
      const washes = [makeWash({ ...settled, y: 300, w: 600, h: 50 }), makeWash({ ...settled, x: 400, y: 450, h: 100 })]
      const { shell } = await lay(washes, { height: 1500 })
      for (let now = 0; rafQueue.size; now += 5000) runFrames(now)
      fakePainter.paint.mockClear()

      window.dispatchEvent(new Event('wc:again'))
      runFrames(20_000)
      const again = fakePainter.paint.mock.calls.map(([, tile, rect]) => ({ tile: tile.y as number, ...(rect as { x: number; y: number; w: number; h: number }) }))
      expect(again.map(({ tile }) => tile)).toEqual([0, 512])
      const [both, second] = again
      expect(both.x).toBeLessThanOrEqual(40)
      expect(both.x + both.w).toBeGreaterThanOrEqual(640)
      expect(both.x + both.w).toBeLessThan(1000)
      expect(both.y).toBeLessThanOrEqual(300)
      expect(both.y).toBeGreaterThan(0)
      expect(both.y + both.h).toBeGreaterThanOrEqual(550)
      expect(second.x).toBeGreaterThan(100)
      expect(shell.dataset.painted).toBe('')
    })

    it('paints as sharp as the screen, but no sharper than watercolor needs', async () => {
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1.5 })
      const sharp = await lay([])
      runFrames(0)
      expect(sharp.canvases()[0].width).toBe(1500)

      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 })
      const sharper = await lay([])
      runFrames(0)
      expect(sharper.canvases()[0].width).toBe(1750)
    })

    it('paints a whole board dry, a tile a frame, and coarser the larger it is', async () => {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 2000 })
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 })
      const wash = makeWash()
      const { shown, canvases } = await lay([wash], { height: 2000 })
      expect(wash.grow).toBe(1)
      for (let tiles = 1; tiles <= 4; tiles++) {
        runFrames(tiles)
        expect(shown()).toHaveLength(tiles)
      }
      expect(canvases()[0].width).toBe(1000)

      const larger = await lay([], { height: 24_000 })
      runFrames(10)
      expect(larger.canvases()[0].width).toBe(500)
    })
  })
})
