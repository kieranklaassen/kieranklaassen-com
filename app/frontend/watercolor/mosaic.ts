import { of, PAPER, type Compose } from './compose_shared'
import { sheetWashes } from './compose_sheets'
import { Kind, type Rect, type Wash } from './painter'
import { clamp, four, pigment, type Random } from './pigments'

// Mosaic: the net again, and the name is in it. A square inside a letter is deep, one outside is light.
export const mosaic: Compose = ({ width, boxes: measure, shell, random }) => {
  const boxes = measure()
  const washes: Wash[] = [...sheetWashes(boxes, random)]
  const small = width < 700
  const name = of(boxes, 'name')[0]
  const letters = name && linesOf(name.element, shell, small ? 7 : 9)
  if (!name || !letters) return { washes, paper: PAPER }
  if (small && name.element.closest('[data-small]')) return { washes, paper: PAPER } // too small for squares
  const { row, stretches } = letters
  const turn = random() * 6
  const top = 10
  const bottom = name.y + name.h + row * (small ? 2.4 : 2.1)
  const edge = small ? 6 : 12
  // one stretch of a row, cut into squares
  const lay = (from: number, to: number, y: number, inside: boolean) => {
    let x = from
    while (x < to - 3) {
      let w = row * rowsWide(inside, small, random)
      if (to - x - w < row * 0.5) w = to - x
      const cx = (x + w / 2) / width
      const cy = (y - top) / (bottom - top)
      washes.push(square({ x, y, w, h: row }, cx, cy, turn, inside, small, random))
      x += w
    }
  }
  for (let at = letters.top % row - row; at < bottom; at += row) {
    const y = at + (random() - 0.5) * 1.5
    if (y < top - row * 0.4) continue
    // the stretches of this row that are in a letter, and those between
    const stops = [edge, ...stretches(y, y + row).filter((x) => x > edge && x < width - edge), width - edge]
    for (let i = 0; i + 1 < stops.length; i++) lay(stops[i], stops[i + 1], y, i % 2 === 1)
  }
  return { washes, paper: PAPER }
}

/** How wide the next square is, in rows. */
function rowsWide(inside: boolean, small: boolean, random: Random) {
  if (inside) return small ? 2.6 + 1.2 * random() : 0.9 + 1.5 * random()
  return small ? 1.4 + 3 * random() : 0.55 + 1.9 * random()
}

/** A square of paint in a cell, `cx` across the page and `cy` down the net. */
function square({ x, y, w, h }: Rect, cx: number, cy: number, turn: number, inside: boolean, small: boolean, random: Random): Wash {
  const warmth = 0.5 + 0.46 * Math.sin(cx * 5.2 - cy * 2.6 + turn) + (random() - 0.5) * 0.7
  const light = inside ? clamp(0.02 + 0.36 * random() * random() + 0.1 * Math.sin(cx * 9 + turn)) : clamp(0.97 - 0.34 * random() ** 2.4 - 0.1 * Math.abs(cx - 0.5))
  const gap = small ? 0.9 : 1.6
  return {
    x: x + gap, y: y + gap, w: w - gap * 2, h: h - gap * 2,
    kind: Kind.Square,
    ink: pigment(light, warmth),
    ink2: pigment(clamp(light + 0.08), warmth + 0.5 * (random() - 0.5)),
    density: inside ? 1.0 + 0.35 * random() : 0.42 + 0.4 * random(),
    seed: four(random),
    extra: [0, w > 30 ? 1 : 0, 0, 0],
    from: [0.5, 0.5],
    delay: inside ? 900 + 900 * random() : 700 * random() + 300 * cx,
    lasts: 900,
    grow: 0,
  }
}

/** The name as rows, and where the stretches that lie in a letter begin and end. */
function linesOf(element: HTMLElement, shell: HTMLElement, rows: number) {
  const style = getComputedStyle(element)
  const size = parseFloat(style.fontSize)
  const capital = size * 0.727
  const from = shell.getBoundingClientRect()
  const canvas = document.createElement('canvas')
  const box = element.getBoundingClientRect()
  const left = Math.floor(box.left - from.left - 20)
  const start = Math.floor(box.top - from.top - size * 0.3)
  canvas.width = Math.ceil(shell.clientWidth - left)
  canvas.height = Math.ceil(box.height + size * 0.6)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return undefined
  context.font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`
  const ascent = context.measureText('Hg').fontBoundingBoxAscent
  let top = Infinity
  eachLetter(element, (letter, at) => {
    const base = at.top - from.top + ascent
    top = Math.min(top, base - capital)
    context.fillText(style.textTransform === 'uppercase' ? letter.toUpperCase() : letter, at.left - from.left - left, base - start)
  })
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  // whole rows to a capital, so that a letter's bars fall on them
  const row = capital / rows
  const stretches = (y0: number, y1: number) => painted(data, canvas, Math.round(y0 - start), Math.round(y1 - start)).map((x) => x + left)
  return { row, top, stretches }
}

function eachLetter(element: HTMLElement, visit: (letter: string, at: DOMRect) => void) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? ''
    for (let i = 0; i < text.length; i++) {
      if (!text[i].trim()) continue
      const range = document.createRange()
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      visit(text[i], range.getBoundingClientRect())
    }
  }
}

/** Where the stretches painted between two heights begin and end. */
function painted(data: Uint8ClampedArray, { width, height }: HTMLCanvasElement, y0: number, y1: number): number[] {
  const foot = Math.min(height, y1)
  const on = (x: number) => {
    let sum = 0
    let n = 0
    for (let y = Math.max(0, y0); y < foot; y += 2, n++) sum += data[(y * width + x) * 4 + 3]
    return n > 0 && sum / n > 120
  }
  const found: number[] = []
  let open = -1
  for (let x = 0; x <= width; x++) {
    const lit = x < width && on(x)
    if (lit && open < 0) open = x
    if (!lit && open >= 0) {
      if (x - open > 4) found.push(open, x)
      open = -1
    }
  }
  return found
}
