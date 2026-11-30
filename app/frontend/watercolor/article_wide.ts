import { localPictureOf } from '../art/pictures_local'
import type { Picture } from '../art/pictures_shared'
import { paintedTitle, parts, vignette, type Parts } from './article_shared'
import { grown, meets, of, PAPER, type Compose } from './compose_shared'
import type { Rect, Wash } from './painter'
import { DETAIL, fitted, groundOf, laid, runsOff, WHOLE } from './picture_core'
import { clamp, smooth, type Random } from './pigments'

const edgeToEdge = ({ y, h }: Rect, width: number): Rect => ({ x: -10, y, w: width + 20, h })

/** The ground of the painting from edge to edge, bare where something is written. */
function paintingGround(picture: Rect, drawing: Picture, width: number, { boxes, narrow, random }: Parts): Wash[] {
  const taken = of(boxes, 'title', 'quiet', 'name', 'nav').map((box) => grown(box, narrow ? 10 : 26))
  const ground: Picture['ground'] = (u, v) => drawing.ground(narrow ? u : clamp((u - 0.36) / 0.64), v)
  return groundOf(edgeToEdge(picture, width), ground, narrow ? 38 : 70, random, 0, (cell, u, v) => {
    if (taken.some((box) => meets(cell, box))) return true
    const written = narrow ? 1 : smooth(0.2, 0.5, u)
    return random() > 0.08 + 0.92 * written * (1 - 0.7 * smooth(0.86, 1, v))
  })
}

/** Where the drawing goes on the painting. What runs off its sheet runs off the window. */
function drawingPlace(picture: Rect, drawing: Picture, width: number, narrow: boolean) {
  const off = runsOff(drawing.shapes)
  if (narrow) return fitted(off ? { ...picture, x: -6, w: width + 12 } : { ...picture, x: picture.x + 12, w: picture.w - 24 })
  const inside = { x: width * 0.4, y: picture.y + picture.h * 0.06, w: width * 0.58, h: picture.h * 0.88 }
  if (!off) return fitted(inside)
  const at = fitted({ ...inside, w: width * 0.6 + 6 })
  return { ...at, x: width + 6 - WHOLE.across * at.k }
}

function painting(picture: Rect, drawing: Picture, width: number, all: Parts): Wash[] {
  const ground = paintingGround(picture, drawing, width, all)
  const at = drawingPlace(picture, drawing, width, all.narrow)
  return [...ground, ...laid(drawing.shapes, WHOLE, at.x, at.y, at.k, all.cutter, all.random, 600, !all.narrow)]
}

/** The squares that come loose from the painting and fall a little way down the page. */
function looseSquares(picture: Rect, prose: Rect | undefined, drawing: Picture, width: number, random: Random): Wash[] {
  const below = { x: 0, y: picture.y + picture.h, w: width, h: 380 }
  return groundOf(below, (u) => drawing.ground(u, 1), 46, random, 0, (cell, u, v) => (prose && meets(grown(cell, 46), prose)) || random() > 0.5 * (1 - v) ** 2 * (0.2 + Math.abs(u - 0.5) * 1.6))
}

/** A detail in the margin at every heading, where there is room for it. */
function headingDetails({ key, headings, cutter, random }: Parts): Wash[] {
  return headings.flatMap((heading, i) => {
    const side = Math.min(150, heading.x - 90)
    if (side <= 60) return []
    return vignette({ x: heading.x - side - 46, y: heading.y - side * 0.34, w: side, h: side }, key, i, cutter, random)
  })
}

/** The foot of the page: ground from edge to edge, and a row of details on it. */
function footWashes(foot: Rect, drawing: Picture, width: number, { narrow, cutter, random }: Parts): Wash[] {
  const washes = groundOf(edgeToEdge(foot, width), (u) => drawing.ground(u, 1), narrow ? 34 : 56, random, 0.4, (_, __, v) => random() > 0.25 + 0.75 * v)
  const side = Math.min(foot.h * 0.94, 190)
  const count = narrow ? 2 : 4
  for (let i = 0; i < count; i++) {
    const x = ((i + 0.5) / count) * width - side / 2 + (random() - 0.5) * 40
    washes.push(...laid(drawing.details[i % drawing.details.length], DETAIL, x, foot.y + (foot.h - side) / 2, side / DETAIL.across, cutter, random, 300))
  }
  return washes
}

// Wide: the top of the page is the painting from edge to edge, and it lets the title have bare paper.
export const wide: Compose = (page) => {
  const all = parts(page)
  const { key, picture, title, prose, cutter, random, narrow, boxes } = all
  const { width } = page
  const drawing = localPictureOf(key)
  const foot = of(boxes, 'foot')[0]
  const washes: Wash[] = []
  if (picture) washes.push(...painting(picture, drawing, width, all))
  if (title) washes.push(...paintedTitle(title, page, cutter, random, 300))
  if (picture && !narrow) washes.push(...looseSquares(picture, prose, drawing, width, random))
  if (!narrow) washes.push(...headingDetails(all))
  if (foot) washes.push(...footWashes(foot, drawing, width, all))
  return { washes, paper: PAPER, mask: cutter.sheet() }
}
