import type { Wash } from './painter'
import { clamp } from './pigments'

const DROP_LASTS = 1700

type Drop = NonNullable<Wash['drop']>

interface Timed {
  wash: Wash
  start: number
  lasts: number
}

interface Lay extends Timed {
  kind: 'lay'
  told: boolean
}

interface Flood extends Timed {
  kind: 'flood'
  began: number
  goal: number
}

interface DropFall extends Timed {
  kind: 'drop'
  drop: Drop
}

type Move = Lay | Flood | DropFall

const ease = (t: number) => 1 - (1 - t) ** 3

function put(move: Move, t: number) {
  const { wash } = move
  if (move.kind === 'lay') wash.grow = Math.max(0.001, ease(t))
  else if (move.kind === 'flood') wash.grow = Math.max(0, move.began + (move.goal - move.began) * ease(t))
  else {
    const [x, y, radius, strength] = move.drop
    wash.drop = [x, y, 5 + (radius - 5) * ease(t), strength * clamp(t * 5)]
  }
}

/** What moves on a sheet: washes being laid, flooded and dried, and drops of water on them. */
export class Moving {
  private moves: Move[] = []

  get empty() {
    return !this.moves.length
  }

  /** One that is `told` already is not told when it begins. */
  lay(wash: Wash, start: number, lasts: number, told = false) {
    this.moves.push({ kind: 'lay', wash, start, lasts, told })
  }

  /** Floods a wash from where it is to `goal`, in place of anything else it does. */
  flood(wash: Wash, start: number, lasts: number, goal: number) {
    this.moves = this.moves.filter((one) => one.wash !== wash)
    this.moves.push({ kind: 'flood', wash, start, lasts, goal, began: wash.grow })
  }

  /** A wash holds one drop: the last takes the place of the one before. */
  drop(wash: Wash, drop: Drop, start: number) {
    this.moves = this.moves.filter((one) => !(one.kind === 'drop' && one.wash === wash))
    this.moves.push({ kind: 'drop', wash, start, lasts: DROP_LASTS, drop })
  }

  /** Moves what has begun by `now` and forgets what is done. Tells once when a lay begins, and each time a wash moved. */
  step(now: number, begins: (wash: Wash, lasts: number) => void, moved: (wash: Wash) => void) {
    const still: Move[] = []
    for (const one of this.moves) {
      const t = clamp((now - one.start) / one.lasts)
      if (now >= one.start) {
        if (one.kind === 'lay' && !one.told) {
          one.told = true
          begins(one.wash, one.lasts)
        }
        put(one, t)
        moved(one.wash)
      }
      if (t < 1) still.push(one)
    }
    this.moves = still
  }

  forget(washes: Set<Wash>) {
    this.moves = this.moves.filter((one) => !washes.has(one.wash))
  }

  clear() {
    this.moves = []
  }
}
