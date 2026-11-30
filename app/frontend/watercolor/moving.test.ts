import { describe, expect, it, vi } from 'vitest'
import { Moving } from './moving'
import { Kind, type Wash } from './painter'

const makeWash = (overrides: Partial<Wash> = {}): Wash => ({
  kind: Kind.Square,
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  ink: [0.2, 0.4, 0.7],
  ink2: [0.3, 0.5, 0.8],
  density: 0.8,
  seed: [1, 2, 3, 4],
  grow: 0,
  ...overrides,
})

function stepping(moving: Moving) {
  const begins = vi.fn<(wash: Wash, lasts: number) => void>()
  const moved = vi.fn<(wash: Wash) => void>()
  return { begins, moved, step: (now: number) => moving.step(now, begins, moved) }
}

describe('Moving', () => {
  it('leaves a lay alone until it starts, tells once when it begins, and forgets it when it is done', () => {
    const moving = new Moving()
    const wash = makeWash()
    const { begins, moved, step } = stepping(moving)
    moving.lay(wash, 100, 200)

    step(99)
    expect(wash.grow).toBe(0)
    expect(moved).not.toHaveBeenCalled()

    begins.mockImplementationOnce((one) => expect(one.grow).toBe(0))
    step(100)
    expect(begins).toHaveBeenCalledExactlyOnceWith(wash, 200)
    expect(wash.grow).toBe(0.001)

    step(200)
    expect(wash.grow).toBe(0.875)
    expect(moving.empty).toBe(false)

    step(300)
    expect(wash.grow).toBe(1)
    expect(moving.empty).toBe(true)
    expect(begins).toHaveBeenCalledTimes(1)
    expect(moved).toHaveBeenCalledTimes(3)
  })

  it('does not tell of a lay that was told already', () => {
    const moving = new Moving()
    const { begins, moved, step } = stepping(moving)
    moving.lay(makeWash(), 0, 100, true)
    step(50)
    expect(moved).toHaveBeenCalledTimes(1)
    expect(begins).not.toHaveBeenCalled()
  })

  it('floods from where the wash is, in place of all else it does', () => {
    const moving = new Moving()
    const wash = makeWash()
    const { begins, moved, step } = stepping(moving)
    moving.lay(wash, 0, 100)
    moving.drop(wash, [10, 10, 25, 1], 0)
    wash.grow = 0.5
    moving.flood(wash, 0, 100, 1)

    step(50)
    expect(wash.grow).toBe(0.9375)
    expect(wash.drop).toBeUndefined()
    expect(moved).toHaveBeenCalledTimes(1)

    moving.flood(wash, 50, 100, 0)
    step(150)
    expect(wash.grow).toBe(0)
    expect(moving.empty).toBe(true)
    expect(begins).not.toHaveBeenCalled()
  })

  it('lets a drop widen, one to a wash, and keeps the lay under it', () => {
    const moving = new Moving()
    const wash = makeWash()
    const { moved, step } = stepping(moving)
    moving.lay(wash, 0, 1700)
    moving.drop(wash, [10, 10, 25, 1], 0)
    moving.drop(wash, [20, 30, 45, 0.5], 0)

    step(170)
    const [x, y, radius, strength] = wash.drop!
    expect([x, y]).toEqual([20, 30])
    expect(radius).toBeCloseTo(5 + 40 * 0.271)
    expect(strength).toBeCloseTo(0.25)
    expect(wash.grow).toBeCloseTo(0.271)
    expect(moved).toHaveBeenCalledTimes(2)

    step(1700)
    expect(wash.drop).toEqual([20, 30, 45, 0.5])
    expect(moving.empty).toBe(true)
  })

  it('moves washes in the order they were started, and one that is replaced goes last', () => {
    const moving = new Moving()
    const [a, b, c] = [makeWash(), makeWash(), makeWash()]
    const { moved, step } = stepping(moving)
    for (const wash of [a, b, c]) moving.drop(wash, [0, 0, 10, 1], 0)
    moving.drop(a, [0, 0, 10, 1], 0)
    step(10)
    expect(moved.mock.calls.map(([wash]) => [a, b, c].indexOf(wash))).toEqual([1, 2, 0])
  })

  it('forgets washes that are removed, and everything when cleared', () => {
    const moving = new Moving()
    const [a, b] = [makeWash(), makeWash()]
    const { moved, step } = stepping(moving)
    moving.lay(a, 0, 100)
    moving.drop(a, [0, 0, 10, 1], 0)
    moving.lay(b, 0, 100)
    moving.forget(new Set([a]))
    step(10)
    expect(moved).toHaveBeenCalledExactlyOnceWith(b)

    moving.clear()
    expect(moving.empty).toBe(true)
  })
})
