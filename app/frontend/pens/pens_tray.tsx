import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useUnfold } from '../looks/fold'
import { anchor } from './anchor'
import { drawn, Grains, Ink } from './drawn'
import { Fingers } from './fingers'
import { hits, pressed, type Point } from './ink'
import { colours as keptColours, FIRST_COLOURS, keepColours, type Change, type Colours } from './kept'
import { PENS, type Pen, type PenName, type Tool } from './pens'
import { usePlaces } from './places'
import { useStrokes } from './strokes'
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
  const drawing = useRef<Drawing>(undefined)
  const rubbing = useRef<Rubbing>(undefined)
  const [fingers] = useState(() => new Fingers())
  const [live, setLive] = useState<Point[]>()
  const [held, setHeld] = useState<Tool>()
  const [open, unfold] = useUnfold('pens')
  const { strokes, undoable, add, erase, restore, undo, clear } = useStrokes(path)
  const [chosen, setChosen] = useState<Colours>(FIRST_COLOURS)

  useEffect(() => setChosen(keptColours()), [path])
  useEffect(() => setLive(undefined), [strokes])
  const places = usePlaces(strokes, layer)

  const drop = () => {
    const erased = rubbing.current?.change
    drawing.current = rubbing.current = undefined
    setLive(undefined)
    if (erased) restore(erased)
  }

  const putDown = () => {
    drop()
    fingers.forget()
    setHeld(undefined)
  }

  useEffect(() => {
    if (!held) return
    const escaped = (event: KeyboardEvent) => event.key === 'Escape' && putDown()
    window.addEventListener('keydown', escaped)
    return () => window.removeEventListener('keydown', escaped)
  }, [held])

  const at = (event: { clientX: number; clientY: number }): [number, number] => {
    const from = layer.current!.getBoundingClientRect()
    return [event.clientX - from.left, event.clientY - from.top]
  }

  const rub = (rubbed: Rubbing, to: [number, number]) => {
    const from = rubbed.at
    rubbed.at = to
    rubbed.change = erase(({ id, pen }) => !!places.get(id)?.some((points) => hits(points, RUBBER + PENS[pen].width / 2, from, to)), rubbed.change)
  }

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (!held || event.button) return
    event.preventDefault()
    if (fingers.press(event)) return drop()
    if (fingers.panning || drawing.current || rubbing.current) return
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
    if (fingers.move(event)) return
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

  const lift = (event: PointerEvent<HTMLDivElement>) => {
    fingers.lift(event)
    if (rubbing.current?.pointer === event.pointerId) rubbing.current = undefined
    const line = drawing.current
    const shell = layer.current?.parentElement
    if (line?.pointer !== event.pointerId || !shell || !held || held === 'eraser') return
    drawing.current = undefined
    add({ id: newId(), pen: held, colour: chosen[held], ...anchor(line.points, shell) })
  }

  const cancel = (event: PointerEvent<HTMLDivElement>) => {
    fingers.lift(event)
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
        undoable={undoable}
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
