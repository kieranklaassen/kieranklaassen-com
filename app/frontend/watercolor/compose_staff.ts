import { grown, meets, noteInk, of, pencil, type PaintBox } from './compose_shared'
import { Kind, type Rect, type Wash } from './painter'
import { clamp, four, hashOf, pigment, seeded, type Random } from './pigments'

/** What is left of `cell` beside every rectangle in `taken`: the largest piece each time. */
export function beside(cell: Rect, taken: Rect[], least: number): Rect | undefined {
  let left = cell
  for (const t of taken) {
    if (!meets(left, t)) continue
    const pieces: Rect[] = [
      { x: left.x, y: left.y, w: t.x - left.x, h: left.h },
      { x: t.x + t.w, y: left.y, w: left.x + left.w - t.x - t.w, h: left.h },
      { x: left.x, y: left.y, w: left.w, h: t.y - left.y },
      { x: left.x, y: t.y + t.h, w: left.w, h: left.y + left.h - t.y - t.h },
    ]
    left = pieces.reduce((best, piece) => (piece.w > 0 && piece.h > 0 && piece.w * piece.h > Math.max(0, best.w * best.h) ? piece : best), { x: 0, y: 0, w: 0, h: 0 })
    if (left.w < least || left.h < least) return undefined
  }
  return left.w < least || left.h < least ? undefined : left
}

const SLIVER = 16

function cellWidth(room: number, lane: number, random: Random) {
  let w = lane * (0.28 + 0.95 * random())
  if (random() < 0.14) w *= 1.8
  return room - w < SLIVER ? room : w
}

function halved(whole: Rect, random: Random): Rect[] {
  if (random() <= 0.82) return [whole]
  const h = whole.h / 2 - 3
  return [{ ...whole, h }, { ...whole, y: whole.y + whole.h / 2 + 3, h }]
}

/** Light a little right of the middle of the staff, darker away from it. A second `half` is warmer than a first. */
function squareWash(cell: Rect, half: number, cy: number, staff: Rect, turn: number, random: Random): Wash {
  const cx = (cell.x + cell.w / 2 - staff.x) / staff.w
  const away = Math.hypot((cx - 0.56) * 1.9, (cy - 0.46) * 1.5)
  const light = clamp(1.16 - 0.78 * away + (random() - 0.5) * 0.24)
  const warmth = 0.46 + 0.34 * Math.sin(cx * 3.6 - cy * 2.4 + turn) + (half - 0.5) * 0.6 + (random() - 0.5) * 0.6
  return {
    ...cell,
    kind: Kind.Square,
    ink: pigment(light, warmth),
    ink2: pigment(clamp(light + 0.05), warmth + 0.4 * (random() - 0.5)),
    density: 0.5 + 0.4 * random(),
    seed: four(random),
    extra: [0, 1, 0, 0],
    from: [0, random()],
    delay: 1500 * cx + 250 * random(),
    lasts: 900,
    grow: 0,
  }
}

function noteWash(note: PaintBox, staff: Rect): Wash {
  const [ink, ink2] = noteInk(note.key)
  return {
    ...note,
    kind: Kind.Square,
    ink,
    ink2,
    density: 1.12,
    seed: four(seeded(hashOf(note.key))),
    extra: [0, 1, 0, 0],
    from: [0, 0.5],
    delay: 300 + 1500 * ((note.x - staff.x) / staff.w),
    lasts: 1200,
    grow: 0,
    stands: note.element,
  }
}

export function staffWashes(boxes: PaintBox[], random: Random): Wash[] {
  const staff = of(boxes, 'staff')[0]
  const notes = of(boxes, 'note')
  const turn = random() * 6
  if (!staff) return []

  const lanes = Math.max(1, Number(staff.element.dataset.lanes ?? 8))
  const lane = staff.h / lanes
  const right = staff.x + staff.w
  const taken = notes.map((note) => grown(note, 3))
  const washes: Wash[] = []
  const rule = (line: Rect) => washes.push(pencil(line, random))

  for (let j = 0; j < lanes; j++) {
    const bottom = staff.y + (j + 1) * lane
    let x = staff.x + (random() - 0.5) * 16
    while (x < right - 10) {
      const w = cellWidth(right - x, lane, random)
      halved(grown({ x, y: bottom - lane, w, h: lane }, -3), random).forEach((part, half) => {
        const cell = beside(part, taken, 10)
        if (cell) washes.push(squareWash(cell, half, (j + 0.5) / lanes, staff, turn, random))
      })
      x += w
    }
    rule({ x: staff.x - 10, y: bottom - 1.5, w: staff.w + 20, h: 3 })
  }
  washes.push(...notes.map((note) => noteWash(note, staff)))
  for (const tick of of(boxes, 'tick')) rule({ x: tick.x - 1, y: staff.y - 14, w: 3, h: staff.h + 28 })
  // the line the voices are mirrored in
  for (const by of [-2, 0.5]) rule({ x: staff.x - 22, y: staff.y + staff.h / 2 + by, w: staff.w + 44, h: 3 })
  return washes
}

export function swatchWash(swatch: PaintBox, random: Random): Wash {
  const own = seeded(hashOf(swatch.key))
  const [ink, ink2] = noteInk(swatch.key)
  return { ...swatch, kind: Kind.Square, ink, ink2, density: 1.1, seed: four(own), extra: [0, 1, 0, 0], from: [own(), own()], delay: 400 + 500 * random(), lasts: 1100, grow: 0 }
}
