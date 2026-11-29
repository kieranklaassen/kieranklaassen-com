import { reachOf, type Painter, type Rect, type Wash } from './painter'

const TILE_HEIGHT = 512

interface Tile {
  canvas: HTMLCanvasElement
  context: CanvasRenderingContext2D
  rect: Rect
  painted: boolean
  dirty?: Rect
}

/** What the window shows of the sheet, in page pixels from its top. */
interface Showing {
  top: number
  bottom: number
  /** How far past the window a tile is still near it. */
  margin: number
  /** The whole page is looked at, not through. */
  board: boolean
}

/** The canvases a sheet is painted on, one below the other. */
export class Tiles {
  private tiles: Tile[] = []

  constructor(private readonly sheet: HTMLElement) {}

  get empty() {
    return !this.tiles.length
  }

  /** Puts new tiles in place of the old, and tells whether all of them could be made. */
  lay(width: number, height: number) {
    this.remove()
    this.tiles = []
    for (let y = 0; y < height; y += TILE_HEIGHT) {
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')
      if (!context) return false
      const rect = { x: 0, y, w: width, h: Math.min(TILE_HEIGHT, height - y) }
      canvas.style.cssText = `position:absolute;left:0;top:${y}px;width:${rect.w}px;height:${rect.h}px`
      canvas.width = canvas.height = 0
      this.sheet.append(canvas)
      this.tiles.push({ canvas, context, rect, painted: false })
    }
    return true
  }

  spoil(wash: Wash) {
    const reach = reachOf(wash)
    const x = wash.x - reach
    const y = wash.y - reach
    const right = wash.x + wash.w + reach
    const bottom = wash.y + wash.h + reach
    for (const tile of this.tiles) {
      if (bottom < tile.rect.y || y > tile.rect.y + tile.rect.h) continue
      const was = tile.dirty
      tile.dirty = was
        ? {
            x: Math.min(was.x, x),
            y: Math.min(was.y, y),
            w: Math.max(was.x + was.w, right) - Math.min(was.x, x),
            h: Math.max(was.y + was.h, bottom) - Math.min(was.y, y),
          }
        : { x, y, w: right - x, h: bottom - y }
    }
  }

  /** Paints what is near the window and lets go of what is far from it. Tells whether more may be owed. */
  paint(painter: Painter, washes: Wash[], ratio: number, { top, bottom, margin, board }: Showing) {
    let owed = false
    for (const tile of this.tiles) {
      const near = tile.rect.y < bottom + margin && tile.rect.y + tile.rect.h > top - margin
      if (!near) {
        if (tile.painted && (tile.rect.y > bottom + margin * 3 || tile.rect.y + tile.rect.h < top - margin * 3)) {
          tile.canvas.width = tile.canvas.height = 0
          tile.painted = false
        }
        continue
      }
      const inView = tile.rect.y < bottom && tile.rect.y + tile.rect.h > top
      if (!tile.painted) {
        if (owed && (!inView || board)) continue // one tile out of sight a frame, or of a whole board
        tile.canvas.width = Math.round(tile.rect.w * ratio)
        tile.canvas.height = Math.round(tile.rect.h * ratio)
        painter.paint(tile.context, tile.rect, tile.rect, washes, ratio)
        tile.painted = true
        tile.dirty = undefined
        if (!inView || board) owed = true
      } else if (tile.dirty) {
        painter.paint(tile.context, tile.rect, tile.dirty, washes, ratio)
        tile.dirty = undefined
      }
    }
    return owed
  }

  remove() {
    for (const tile of this.tiles) tile.canvas.remove()
  }
}
