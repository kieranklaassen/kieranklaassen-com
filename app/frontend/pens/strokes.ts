import { useEffect, useRef, useState } from 'react'
import type { Stroke } from './ink'
import { keepChange, keptInk, withChange, type Change } from './kept'

/** The strokes of one page, kept as they change, and what can be taken back. */
export function useStrokes(path: string) {
  const mine = useRef<Stroke[]>([])
  const done = useRef<Change[]>([])
  const [strokes, setStrokes] = useState<Stroke[]>([])

  useEffect(() => {
    mine.current = keptInk(path)
    setStrokes(mine.current)
  }, [path])

  const change = (one: Change, remembered = true) => {
    mine.current = withChange(mine.current, one)
    setStrokes(mine.current)
    keepChange(path, one)
    if (remembered) done.current.push(one)
  }

  const add = (stroke: Stroke) => change({ added: [stroke], removed: [] })

  /** Erases what is touched, as part of a change that was begun before if there is one. */
  const erase = (touched: (stroke: Stroke) => boolean, begun?: Change) => {
    const removed = mine.current.filter(touched)
    if (!removed.length) return begun
    const erased = begun ?? { added: [], removed: [] }
    if (!begun) done.current.push(erased)
    erased.removed.push(...removed)
    change({ added: [], removed }, false)
    return erased
  }

  /** Brings back what was erased, as if it never was. */
  const restore = (erased: Change) => {
    done.current = done.current.filter((one) => one !== erased)
    change({ added: erased.removed, removed: [] }, false)
  }

  const undo = () => {
    const last = done.current.pop()
    if (last) change({ added: last.removed, removed: last.added }, false)
  }

  // What another tab has drawn here since goes too.
  const clear = () => {
    const known = new Set(mine.current.map(({ id }) => id))
    change({ added: [], removed: [...mine.current, ...keptInk(path).filter(({ id }) => !known.has(id))] })
  }

  return { strokes, undoable: done.current.length > 0, add, erase, restore, undo, clear }
}
