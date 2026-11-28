import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useUnfold } from '../looks/fold'
import { anchor, blocksOf, place } from './anchor'
import { drawn, Grains, Ink } from './drawn'
import { hits, pressed, type Point, type Stroke } from './ink'
import { colours as keptColours, FIRST_COLOURS, keepChange, keepColours, keptInk, withChange, type Change, type Colours } from './kept'
import { PENS, type Pen, type PenName, type Tool } from './pens'
import { Tray } from './tray'

const RUBBER = 9
// Nearer than this to the point before, a point says nothing.
const NEAR = 1.4

// A page that is not served securely has no randomUUID.
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2)

interface Rubbing {
  pointer: number
  at: [number, number]
  /** Everything that one movement erases is one change. */
  change?: Change
}

interface Drawing {
  pointer: number
  points: Point[]
  at: number
}

/** The pens, and what is drawn with them on one page. */
export function Pens({ path }: { path: string }) {
  const layer = useRef<HTMLDivElement>(null)
  const mine = useRef<Stroke[]>([])
  const done = useRef<Change[]>([])
  const drawing = useRef<Drawing>(undefined)
  const rubbing = useRef<Rubbing>(undefined)
  const touches = useRef(new Map<number, number>())
  const panning = useRef(false)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [places, setPlaces] = useState(new Map<string, Point[][]>())
  const [live, setLive] = useState<Point[]>()
  const [held, setHeld] = useState<Tool>()
  const [open, unfold] = useUnfold('pens')
  const [chosen, setChosen] = useState<Colours>(FIRST_COLOURS)

  useEffect(() => {
    mine.current = keptInk(path)
    setStrokes(mine.current)
    setChosen(keptColours())
  }, [path])

  // The page is laid out anew now and then, and the ink goes with what it is on.
  useEffect(() => {
    const shell = layer.current?.parentElement
    setLive(undefined)
    if (!shell || !strokes.length) return
    const lay = () => {
      const blocks = blocksOf(shell)
      setPlaces(new Map(strokes.map((stroke) => [stroke.id, place(stroke, blocks, shell) ?? []])))
    }
    lay()
    let left = false
    const observer = new ResizeObserver(lay)
    observer.observe(shell)
    shell.addEventListener('wc:laid', lay)
    void document.fonts?.ready.then(() => left || lay())
    return () => {
      left = true
      observer.disconnect()
      shell.removeEventListener('wc:laid', lay)
    }
  }, [strokes])

  const drop = () => {
    const erased = rubbing.current?.change
    drawing.current = rubbing.current = undefined
    setLive(undefined)
    if (!erased) return
    done.current = done.current.filter((one) => one !== erased)
    change({ added: erased.removed, removed: [] }, false)
  }

  const putDown = () => {
    drop()
    touches.current.clear()
    panning.current = false
    setHeld(undefined)
  }

  useEffect(() => {
    if (!held) return
    const escaped = (event: KeyboardEvent) => event.key === 'Escape' && putDown()
    window.addEventListener('keydown', escaped)
    return () => window.removeEventListener('keydown', escaped)
  }, [held])

  const change = (one: Change, remembered = true) => {
    mine.current = withChange(mine.current, one)
    setStrokes(mine.current)
    keepChange(path, one)
    if (remembered) done.current.push(one)
  }

  const undo = () => {
    const last = done.current.pop()
    if (last) change({ added: last.removed, removed: last.added }, false)
  }

  // What another tab has drawn here since goes too.
  const clear = () => {
    const known = new Set(mine.current.map(({ id }) => id))
    change({ added: [], removed: [...mine.current, ...keptInk(path).filter(({ id }) => !known.has(id))] })
  }

  const at = (event: { clientX: number; clientY: number }): [number, number] => {
    const from = layer.current!.getBoundingClientRect()
    return [event.clientX - from.left, event.clientY - from.top]
  }

  const rub = (rubbed: Rubbing, to: [number, number]) => {
    const from = rubbed.at
    rubbed.at = to
    const removed = mine.current.filter(({ id, pen }) => places.get(id)?.some((points) => hits(points, RUBBER + PENS[pen].width / 2, from, to)))
    if (!removed.length) return
    if (!rubbed.change) done.current.push((rubbed.change = { added: [], removed: [] }))
    rubbed.change.removed.push(...removed)
    change({ added: [], removed }, false)
  }

  const middle = () => [...touches.current.values()].reduce((sum, y) => sum + y, 0) / touches.current.size

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (!held || event.button) return
    event.preventDefault()
    if (event.pointerType === 'touch') touches.current.set(event.pointerId, event.clientY)
    if (touches.current.size > 1) {
      panning.current = true
      return drop()
    }
    if (panning.current || drawing.current || rubbing.current) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const [x, y] = at(event)
    if (held === 'eraser') {
      rubbing.current = { pointer: event.pointerId, at: [x, y] }
      return rub(rubbing.current, [x, y])
    }
    drawing.current = { pointer: event.pointerId, points: [[x, y, pressed(PENS[held], event, 0.6, 1)]], at: event.timeStamp }
    setLive([...drawing.current.points])
  }

  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (touches.current.has(event.pointerId)) {
      const before = middle()
      touches.current.set(event.pointerId, event.clientY)
      if (panning.current) {
        if (touches.current.size > 1) window.scrollBy({ top: before - middle(), behavior: 'instant' })
        return
      }
    }
    const rubbed = rubbing.current
    if (rubbed?.pointer === event.pointerId) {
      return rub(rubbed, at(event))
    }
    const line = drawing.current
    if (line?.pointer !== event.pointerId || !held || held === 'eraser') return
    for (const one of event.nativeEvent.getCoalescedEvents?.() ?? []) draw(line, PENS[held], one)
    draw(line, PENS[held], event)
    setLive([...line.points])
  }

  const draw = (line: Drawing, pen: Pen, event: { clientX: number; clientY: number; timeStamp: number; pointerType: string; pressure: number }) => {
    const [x, y] = at(event)
    const [bx, by, before] = line.points[line.points.length - 1]
    const gone = Math.hypot(x - bx, y - by)
    if (gone < NEAR) return
    const speed = gone / Math.max(1, event.timeStamp - line.at)
    line.points.push([x, y, pressed(pen, event, speed, before)])
    line.at = event.timeStamp
  }

  const forget = ({ pointerId }: PointerEvent) => {
    touches.current.delete(pointerId)
    if (!touches.current.size) panning.current = false
  }

  const lift = (event: PointerEvent<HTMLDivElement>) => {
    forget(event)
    if (rubbing.current?.pointer === event.pointerId) rubbing.current = undefined
    const line = drawing.current
    const shell = layer.current?.parentElement
    if (line?.pointer !== event.pointerId || !shell || !held || held === 'eraser') return
    drawing.current = undefined
    change({ added: [{ id: newId(), pen: held, colour: chosen[held], ...anchor(line.points, shell) }], removed: [] })
  }

  const cancel = (event: PointerEvent<HTMLDivElement>) => {
    forget(event)
    if (drawing.current?.pointer === event.pointerId || rubbing.current?.pointer === event.pointerId) drop()
  }

  const take = (tool: Tool) => {
    if (tool === held) return putDown()
    drop()
    setHeld(tool)
  }

  const dip = (pen: PenName, colour: string) => {
    const next = { ...chosen, [pen]: colour }
    setChosen(next)
    keepColours(next)
  }

  const pen = held === 'eraser' ? undefined : held
  const inked = strokes.length > 0 || live !== undefined

  return (
    <>
      <div ref={layer} className="wc-ink" data-held={held} data-inked={inked || undefined} aria-hidden="true" onPointerDown={down} onPointerMove={move} onPointerUp={lift} onPointerCancel={cancel}>
        {inked && (
          <svg>
            <Grains />
            {strokes.map((stroke) => {
              const pieces = places.get(stroke.id)
              return pieces && <Ink key={stroke.id} stroke={stroke} pieces={pieces} />
            })}
            {live && pen && <path {...drawn(pen, chosen[pen], live)} />}
          </svg>
        )}
      </div>
      <Tray
        open={open}
        held={held}
        chosen={chosen}
        undoable={done.current.length > 0}
        clearable={strokes.length > 0}
        onUnfold={unfold}
        onTake={take}
        onDip={dip}
        onUndo={undo}
        onClear={clear}
        onPutDown={putDown}
      />
    </>
  )
}
