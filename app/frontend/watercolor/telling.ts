import { ear, type Gesture, type View } from '../sound/ear'
import { Kind, type RGB, type Wash } from './painter'
import { clamp } from './pigments'

/** What the window shows of the sheet, in page pixels from its top. */
interface Showing {
  top: number
  bottom: number
}

const GESTURE: Record<Kind, Gesture> = { [Kind.Square]: 'square', [Kind.Pencil]: 'square', [Kind.Letter]: 'letter', [Kind.Puddle]: 'puddle', [Kind.Bank]: 'bank', [Kind.Run]: 'run' }

const lightOf = ([r, g, b]: RGB) => clamp(r * 0.3 + g * 0.5 + b * 0.2)
const warmthOf = ([r, , b]: RGB) => clamp(0.5 + (r - b) * 0.9)

/** What a sheet tells the sound: what its washes do, and, when asked, what the window holds of them. */
export function telling(showing: () => Showing, washes: () => Wash[]) {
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

  /** Tells that a wash begins to be laid. */
  const tellLaid = (wash: Wash, lasts: number) => tell(wash, wash.kind === Kind.Letter && wash.index === undefined ? 'square' : GESTURE[wash.kind], lasts)

  /** What the window holds, weighed by how much of it there is. */
  const view = (): View | undefined => {
    const { top, bottom } = showing()
    let weight = 0
    let light = 0
    let warmth = 0
    for (const w of washes()) {
      if (w.kind === Kind.Pencil || w.flood || w.grow < 0.5 || w.y > bottom || w.y + w.h < top) continue
      const much = Math.min(w.w * w.h, 60_000)
      weight += much
      light += much * lightOf(w.ink)
      warmth += much * warmthOf(w.ink)
    }
    return weight ? { light: light / weight, warmth: warmth / weight } : undefined
  }

  return { tell, tellLaid, view }
}
