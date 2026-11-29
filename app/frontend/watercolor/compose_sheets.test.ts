// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { PaintBox } from './compose'
import { sheetWashes } from './compose_sheets'
import type { Rect } from './painter'
import { seeded } from './pigments'

const band = (rect: Rect, data: Record<string, string>): PaintBox => {
  const element = document.createElement('div')
  Object.assign(element.dataset, data)
  return { name: 'phrase', key: 'capturing-flow', element, ...rect }
}

function articleBand(prose: string | undefined, rect: Rect = { x: 40, y: 20, w: 400, h: 25 }) {
  const box = band(rect, { of: 'article' })
  const article = document.createElement('article')
  article.append(box.element)
  if (prose !== undefined) article.insertAdjacentHTML('beforeend', `<div class="wc-prose">${prose}</div>`)
  return { box, article }
}

describe('sheetWashes beside an entry', () => {
  it('paints nothing after the first word that does not fit, not even a shorter one', () => {
    const rect = { x: 30, y: 10, w: 100, h: 20 }
    const washes = sheetWashes([band(rect, { strong: 'Seventeen bright lanterns', pale: 'a' })], seeded(1))
    expect(washes).toHaveLength(2)
    expect(washes[0].x).toBe(rect.x)
    for (const wash of washes) expect(wash.x + wash.w).toBeLessThanOrEqual(rect.x + rect.w)
  })
})

describe('sheetWashes over an article', () => {
  it.each([
    ['there is no prose', undefined],
    ['the prose is empty', ''],
    ['no block has words', '<p></p><figure><img alt=""></figure><p>...</p>'],
  ])('leaves the paper bare where %s', (_, prose) => {
    const { box } = articleBand(prose)
    expect(sheetWashes([box], seeded(1))).toEqual([])
  })

  it('leaves the paper bare where the band stands outside any article', () => {
    expect(sheetWashes([band({ x: 40, y: 20, w: 400, h: 25 }, { of: 'article' })], seeded(1))).toEqual([])
  })

  it('gives squares to sentences only, past a block without words and a mark too short to be one', () => {
    const { box, article } = articleBand('<p></p><p>A. The river bends.</p><p>It rests.</p>')
    const washes = sheetWashes([box], seeded(1))
    const [, first, second] = article.querySelectorAll('p')
    expect(washes.map((wash) => wash.leads)).toEqual([first, second])
    expect(washes[0].x).toBe(box.x)
    expect(washes[1].x + washes[1].w).toBeCloseTo(box.x + box.w)
  })

  it('leaves bare the place of a sentence too thin to paint', () => {
    const { box, article } = articleBand(`<p>No.</p><p>${'a'.repeat(97)}</p>`, { x: 40, y: 20, w: 55, h: 25 })
    const washes = sheetWashes([box], seeded(1))
    expect(washes.map((wash) => wash.leads)).toEqual([article.querySelectorAll('p')[1]])
    // 3 letters of 100 share 50 pixels, and then there is a gap of 5
    expect(washes[0].x).toBeCloseTo(40 + 1.5 + 5)
    expect(washes[0].x + washes[0].w).toBeCloseTo(40 + 55)
  })
})
