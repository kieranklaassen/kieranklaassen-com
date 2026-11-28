import { memo } from 'react'
import { seeded } from '../watercolor/pigments'
import { inkOf, type Point, type Stroke } from './ink'
import { PENS, type PenName } from './pens'

const GRAIN = 26

const grainOf = (colour: string) => `wc-grain-${colour.slice(1)}`

const SPECKS = (() => {
  const random = seeded(7)
  return Array.from({ length: 420 }, () => `M${(random() * GRAIN).toFixed(1)} ${(random() * GRAIN).toFixed(1)}h${(0.4 + 0.5 * random()).toFixed(1)}v0.7h-0.5z`).join('')
})()

/** Graphite catches on the paper's tooth and leaves the rest bare. */
export const Grains = memo(function Grains() {
  return (
    <defs>
      {PENS.pencil.colours.map(([, colour]) => (
        <pattern key={colour} id={grainOf(colour)} width={GRAIN} height={GRAIN} patternUnits="userSpaceOnUse">
          <path d={`M0 0h${GRAIN}v${GRAIN}H0z`} fill={colour} opacity="0.62" />
          <path d={SPECKS} fill={colour} />
        </pattern>
      ))}
    </defs>
  )
})

/** How a pen's ink is drawn, for what is drawn and for what is being drawn. */
export function drawn(name: PenName, colour: string, points: Point[]) {
  const pen = PENS[name]
  const { d, width } = inkOf(pen, points)
  const paint = pen.grain ? `url(#${grainOf(colour)})` : colour
  return width
    ? { d, fill: 'none', stroke: paint, strokeWidth: width, strokeLinecap: pen.chisel ? ('butt' as const) : ('round' as const), strokeLinejoin: 'round' as const, opacity: pen.opacity }
    : { d, fill: paint, opacity: pen.opacity }
}

export const Ink = memo(function Ink({ stroke, pieces }: { stroke: Stroke; pieces: Point[][] }) {
  return pieces.map((points, i) => <path key={i} data-stroke={stroke.id} {...drawn(stroke.pen, stroke.colour, points)} />)
})
