interface Touch {
  pointerId: number
  pointerType: string
  clientY: number
}

/** The fingers on the page. From when there are two until all are lifted, they pan. */
export class Fingers {
  panning = false
  private heights = new Map<number, number>()

  /** Whether there are several now. */
  press({ pointerId, pointerType, clientY }: Touch) {
    if (pointerType === 'touch') this.heights.set(pointerId, clientY)
    if (this.heights.size > 1) this.panning = true
    return this.heights.size > 1
  }

  /** Whether it was a finger that pans. */
  move({ pointerId, clientY }: Touch) {
    if (!this.heights.has(pointerId)) return false
    const before = this.middle()
    this.heights.set(pointerId, clientY)
    if (this.panning && this.heights.size > 1) window.scrollBy({ top: before - this.middle(), behavior: 'instant' })
    return this.panning
  }

  lift({ pointerId }: Touch) {
    this.heights.delete(pointerId)
    if (!this.heights.size) this.panning = false
  }

  forget() {
    this.heights.clear()
    this.panning = false
  }

  private middle() {
    return [...this.heights.values()].reduce((sum, y) => sum + y, 0) / this.heights.size
  }
}
