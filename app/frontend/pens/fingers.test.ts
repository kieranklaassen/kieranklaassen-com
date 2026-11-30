// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Fingers } from './fingers'

const touch = (pointerId: number, clientY: number) => ({ pointerId, pointerType: 'touch', clientY })
const mouse = { pointerId: 9, pointerType: 'mouse', clientY: 0 }
const scrolled = vi.fn()

beforeEach(() => void vi.stubGlobal('scrollBy', scrolled.mockClear()))
afterEach(() => void vi.unstubAllGlobals())

describe('Fingers', () => {
  it('leaves one finger and any mouse to draw', () => {
    const fingers = new Fingers()
    expect(fingers.press(mouse)).toBe(false)
    expect(fingers.move(mouse)).toBe(false)
    expect(fingers.press(touch(1, 100))).toBe(false)
    expect(fingers.move(touch(1, 80))).toBe(false)
    expect(scrolled).not.toHaveBeenCalled()
  })

  it('pans as far as the middle of two fingers goes', () => {
    const fingers = new Fingers()
    fingers.press(touch(1, 100))
    expect(fingers.press(touch(2, 200))).toBe(true)
    expect(fingers.move(touch(2, 140))).toBe(true)
    expect(scrolled).toHaveBeenCalledExactlyOnceWith({ top: 30, behavior: 'instant' })
  })

  it('draws again only when every finger is lifted', () => {
    const fingers = new Fingers()
    fingers.press(touch(1, 100))
    fingers.press(touch(2, 200))
    fingers.lift(touch(2, 200))
    expect(fingers.move(touch(1, 50))).toBe(true)
    expect(scrolled).not.toHaveBeenCalled()
    fingers.lift(touch(1, 50))
    expect(fingers.panning).toBe(false)
    expect(fingers.press(touch(3, 10))).toBe(false)
  })

  it('knows of no finger once they are forgotten', () => {
    const fingers = new Fingers()
    fingers.press(touch(1, 100))
    fingers.press(touch(2, 200))
    fingers.forget()
    expect(fingers.panning).toBe(false)
    expect(fingers.press(touch(3, 10))).toBe(false)
  })
})
