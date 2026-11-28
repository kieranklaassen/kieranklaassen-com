import type { CSSProperties } from 'react'
import type { Colours } from './kept'
import { PenPicture } from './pen_pictures'
import { PEN_NAMES, PENS, type PenName, type Tool } from './pens'

const TOOLS: Tool[] = [...PEN_NAMES, 'eraser']

const titleOf = (tool: Tool) => (tool === 'eraser' ? 'Eraser' : PENS[tool].title)

interface Props {
  open: boolean
  held?: Tool
  chosen: Colours
  undoable: boolean
  clearable: boolean
  onUnfold: () => void
  onTake: (tool: Tool) => void
  onDip: (pen: PenName, colour: string) => void
  onUndo: () => void
  onClear: () => void
  onPutDown: () => void
}

/** The pens as they stand in their corner of the window, and the buttons that go with them. */
export function Tray({ open, held, chosen, undoable, clearable, onUnfold, onTake, onDip, onUndo, onClear, onPutDown }: Props) {
  const pen = held === 'eraser' ? undefined : held
  const colourOf = (tool: Tool) => (tool === 'eraser' ? '' : chosen[tool])

  return (
    <div className="wc-pens" role="group" aria-label="Pens">
      {open && (
        <div className="wc-tray">
          <div className="wc-stand">
            {TOOLS.map((tool) => (
              <button key={tool} type="button" className="wc-pen" aria-pressed={held === tool} aria-label={titleOf(tool)} title={titleOf(tool)} onClick={() => onTake(tool)}>
                <PenPicture tool={tool} colour={colourOf(tool)} />
              </button>
            ))}
          </div>
          <div className="wc-inks">
            {pen &&
              PENS[pen].colours.map(([name, colour]) => (
                <button key={colour} type="button" className="wc-dip" aria-pressed={chosen[pen] === colour} aria-label={`${name} ink`} title={name} style={{ '--dip': colour } as CSSProperties} onClick={() => onDip(pen, colour)} />
              ))}
            <span className="wc-back-out">
              <button type="button" disabled={!undoable} onClick={onUndo}>
                Undo
              </button>
              <button type="button" disabled={!clearable} onClick={onClear}>
                Clear page
              </button>
            </span>
          </div>
        </div>
      )}
      <div className="wc-row">
        <button type="button" className="wc-hold" aria-expanded={open} aria-label={held ? `Pens, holding the ${titleOf(held).toLowerCase()}` : 'Pens'} onClick={onUnfold}>
          <PenPicture tool={held ?? 'pencil'} colour={colourOf(held ?? 'pencil')} />
          <span>{held ? titleOf(held) : 'Pens'}</span>
        </button>
        {held && (
          <button type="button" className="wc-down" onClick={onPutDown}>
            Put down
          </button>
        )}
      </div>
    </div>
  )
}
