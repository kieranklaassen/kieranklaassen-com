import { useEffect, useState, type RefObject } from 'react'
import { blocksOf, place } from './anchor'
import type { Point, Stroke } from './ink'

/** Where each stroke is on the page now. The page is laid out anew now and then, and the ink goes with what it is on. */
export function usePlaces(strokes: Stroke[], layer: RefObject<HTMLElement | null>) {
  const [places, setPlaces] = useState(new Map<string, Point[][]>())

  useEffect(() => {
    const shell = layer.current?.parentElement
    if (!shell || !strokes.length) return
    const lay = () => {
      const blocks = blocksOf(shell)
      setPlaces(new Map(strokes.map((stroke) => [stroke.id, place(stroke, blocks, shell) ?? []])))
    }
    lay()
    let left = false
    const observer = new ResizeObserver(lay)
    observer.observe(shell)
    shell.addEventListener('wc:laid', lay)
    void document.fonts?.ready.then(() => left || lay())
    return () => {
      left = true
      observer.disconnect()
      shell.removeEventListener('wc:laid', lay)
    }
  }, [layer, strokes])

  return places
}
