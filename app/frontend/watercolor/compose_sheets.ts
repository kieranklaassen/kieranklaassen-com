import { of, toneOf, type PaintBox, type Tone } from './compose_shared'
import { Kind, type Rect, type Wash } from './painter'
import { clamp, four, hashOf, pigment, seeded, type Random } from './pigments'

/** Squares made of what is written: a word to a square beside an entry, a sentence to a square over an article. */
export function sheetWashes(boxes: PaintBox[], random: Random): Wash[] {
  return of(boxes, 'phrase').flatMap((band) => (band.element.dataset.of === 'article' ? sentences(band, random) : words(band, random)))
}

function square(rect: Rect, light: number, warmth: number, own: Random, delay: number): Wash {
  return { ...rect, kind: Kind.Square, ink: pigment(light, warmth), ink2: pigment(clamp(light + 0.1), warmth + 0.4 * (own() - 0.5)), density: 0.9 + 0.3 * own(), seed: four(own), extra: [0, 1, 0, 0], from: [0, own()], delay, lasts: 900, grow: 0 }
}

/** The words of a title in strong paint and those under it in pale, each as wide as it is long. */
function words(band: PaintBox, random: Random): Wash[] {
  const own = seeded(hashOf(band.key))
  const tone = toneOf(band.key)
  const parts = (text = '') => text.split(/\s+/).filter(Boolean)
  const strong = parts(band.element.dataset.strong)
  const all = [...strong.map((word) => ({ word, strong: true })), ...parts(band.element.dataset.pale).map((word) => ({ word, strong: false }))]
  const letter = Math.max(4.4, Math.min(8.5, (band.w * 0.72) / strong.reduce((sum, word) => sum + word.length + 0.8, 0)))
  const washes: Wash[] = []
  let x = band.x
  for (const one of all) {
    const w = Math.max(7, one.word.length * letter)
    if (x + w > band.x + band.w + 1) break
    const warmth = one.strong ? tone.warmth + 0.5 * (own() - 0.5) : 0.4 + 0.5 * own()
    const light = one.strong ? clamp(tone.light * 0.6 + 0.3 * own() ** 2) : 0.72 + 0.24 * own()
    washes.push(square({ x, y: band.y, w, h: band.h }, light, warmth, own, 700 * ((x - band.x) / band.w) + 150 * random()))
    x += w + 4.5
  }
  return washes
}

interface Sentence {
  length: number
  kind: 'heading' | 'question' | 'other'
  /** Where its block stands among the blocks of the prose. */
  block: number
  element: Element
}

const GAP = 5

/** Every sentence of an article, in its order and as wide as it is long: deep for a heading, red for a question. */
function sentences(band: PaintBox, random: Random): Wash[] {
  const own = seeded(hashOf(band.key))
  const tone = toneOf(band.key)
  const most = clamp(Math.round(band.h / 25), 1, 9)
  const h = band.h / most
  return inRows(sentencesOf(band), most).flatMap((row, i) =>
    rowWashes(row, { x: band.x, y: band.y + i * h, w: band.w, h: h - GAP }, 160 * i, tone, own, random)
  )
}

function sentencesOf(band: PaintBox): Sentence[] {
  const prose = band.element.closest('article')?.querySelector('.wc-prose')
  return [...(prose?.children ?? [])].flatMap((element, block): Sentence[] => {
    const text = element.textContent?.trim() ?? ''
    if (/^H\d$/.test(element.tagName)) return [{ length: text.length, kind: 'heading', block, element }]
    const parts = (text.match(/[^.!?\n]+[.!?]*/g) ?? []).map((part) => part.trim()).filter((part) => part.length > 2)
    return parts.map((part) => ({ length: part.length, kind: part.endsWith('?') ? 'question' : 'other', block, element }))
  })
}

const lettersIn = (all: Sentence[]) => all.reduce((sum, one) => sum + one.length, 0)

/** As many sentences to a row as make it full: never more rows than `most`, and fewer where sentences are few. */
function inRows(all: Sentence[], most: number): Sentence[][] {
  const perRow = lettersIn(all) / most
  const rows: Sentence[][] = [[]]
  let sum = 0
  for (const one of all) {
    if (sum + one.length / 2 > perRow * rows.length && rows.length < most) rows.push([])
    rows[rows.length - 1].push(one)
    sum += one.length
  }
  return rows
}

function lightAndWarmth({ kind, block }: Sentence, tone: Tone, own: Random): [number, number] {
  if (kind === 'heading') return [0.02 + 0.14 * own(), 0.1 + 0.2 * own()]
  if (kind === 'question') return [0.24 + 0.1 * own(), 0.95]
  const pale = 0.5 + 0.5 * Math.sin(block * 1.9 + tone.warmth * 6)
  return [clamp(0.5 + 0.42 * pale + (own() - 0.5) * 0.24), tone.warmth + 0.55 * Math.sin(block * 2.4) + 0.2 * (own() - 0.5)]
}

/** The squares of one row, drawn out to the edge of its place. The place of a sentence too thin to paint stays bare. */
function rowWashes(row: Sentence[], place: Rect, delay: number, tone: Tone, own: Random, random: Random): Wash[] {
  const letters = lettersIn(row)
  const room = place.w - GAP * (row.length - 1)
  const washes: Wash[] = []
  let x = place.x
  for (const one of row) {
    const w = (one.length / letters) * room
    const [light, warmth] = lightAndWarmth(one, tone, own)
    if (w > 3) washes.push({ ...square({ ...place, x, w }, light, warmth, own, delay + 500 * ((x - place.x) / place.w) + 100 * random()), leads: one.element })
    x += w + GAP
  }
  return washes
}
