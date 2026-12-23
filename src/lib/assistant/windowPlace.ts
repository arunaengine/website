// Where the assistant window stands: its distances from the lower right corner and its size, or its
// width while it is docked to the right side. Every answer fits the browser window it is asked for.

export interface View {
  width: number
  height: number
}

/** Measured from the right and the lower edge, so the window keeps its corner when the browser is sized. */
export interface Place {
  right: number
  bottom: number
  width: number
  height: number
}

export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** What a person chose, as it is stored; `place` is null until the window was moved or sized. */
export interface Frame {
  place: Place | null
  docked: boolean
  dock: number
}

/** The distance of the round button from both edges, `--corner` in main.css; the window opens there. */
export const CORNER = 20
export const START: Place = { right: CORNER, bottom: CORNER, width: 420, height: 640 }
export const DOCK = { start: 400, least: 340, most: 640 }
const LEAST = { width: 340, height: 360 }
/** The window never comes closer to an edge of the browser than this. */
const MARGIN = 8
/** The page beside a docked window keeps at least the width of a small laptop; its sidebar folds to icons there. */
const PAGE = 1024
/** Below this width the window fills the screen, as the portal shows its bottom bar there. */
const PHONE = 768
/** The room of the file transfers above the button: their width, and how high they reach. */
const TRANSFERS = { width: 320, height: 360 }
/** The width of a usual dialog of the page, `max-w-2xl` in DialogContent.vue, and the margin at its sides. */
const DIALOG = { width: 672, margin: 16 }

export const isPhone = (view: View): boolean => view.width < PHONE

export function fitPlace(place: Place, view: View): Place {
  const width = between(place.width, LEAST.width, view.width - 2 * MARGIN)
  const height = between(place.height, LEAST.height, view.height - 2 * MARGIN)
  return {
    width,
    height,
    right: between(place.right, MARGIN, view.width - MARGIN - width),
    bottom: between(place.bottom, MARGIN, view.height - MARGIN - height),
  }
}

export function movePlace(place: Place, dx: number, dy: number, view: View): Place {
  return fitPlace({ ...place, right: place.right - dx, bottom: place.bottom - dy }, view)
}

/** Pulls one edge or corner; the opposite side stays where it is. */
export function sizePlace(place: Place, edge: Edge, dx: number, dy: number, view: View): Place {
  const next = { ...place }
  if (edge.includes('w')) next.width = between(place.width - dx, LEAST.width, view.width - MARGIN - place.right)
  if (edge.includes('e')) {
    next.width = between(place.width + dx, LEAST.width, place.width + place.right - MARGIN)
    next.right = place.right + place.width - next.width
  }
  if (edge.includes('n')) next.height = between(place.height - dy, LEAST.height, view.height - MARGIN - place.bottom)
  if (edge.includes('s')) {
    next.height = between(place.height + dy, LEAST.height, place.height + place.bottom - MARGIN)
    next.bottom = place.bottom + place.height - next.height
  }
  return fitPlace(next, view)
}

/** The step of an arrow key, larger with Shift; null for any other key. */
export function arrowStep(key: string, shift: boolean): { dx: number; dy: number } | null {
  const step = shift ? 80 : 16
  if (key === 'ArrowLeft') return { dx: -step, dy: 0 }
  if (key === 'ArrowRight') return { dx: step, dy: 0 }
  if (key === 'ArrowUp') return { dx: 0, dy: -step }
  if (key === 'ArrowDown') return { dx: 0, dy: step }
  return null
}

/** Docking is offered only where the page beside the window keeps enough room. */
export const canDock = (view: View): boolean => view.width - PAGE >= DOCK.least

export function fitDock(width: number, view: View): number {
  return between(width, DOCK.least, Math.min(DOCK.most, view.width - PAGE))
}

/** How far the file transfers move left so the window does not cover them; 0 where it does not reach them. */
export function clearWidth(place: Place, view: View): number {
  const reached = place.right < CORNER + TRANSFERS.width && place.bottom < TRANSFERS.height
  const taken = place.right + place.width
  return reached && view.width - taken > TRANSFERS.width + 2 * CORNER ? taken : 0
}

/** How far a page dialog moves left of a window in the corner that would cover it; 0 where both fit or cannot. */
export function besideWidth(place: Place, view: View): number {
  const taken = place.right + place.width
  const covered = (view.width + DIALOG.width) / 2 > view.width - taken
  return covered && view.width - taken >= DIALOG.width + 2 * DIALOG.margin ? taken : 0
}

export function readFrame(text: string): Frame {
  const plain: Frame = { place: null, docked: false, dock: DOCK.start }
  try {
    const stored = JSON.parse(text) as Partial<Record<keyof Frame, unknown>> | null
    if (!stored || typeof stored !== 'object') return plain
    const place = stored.place as Partial<Place> | null | undefined
    const known = place && [place.right, place.bottom, place.width, place.height].every((value) => Number.isFinite(value))
    return {
      place: known ? { right: place.right!, bottom: place.bottom!, width: place.width!, height: place.height! } : null,
      docked: stored.docked === true,
      dock: typeof stored.dock === 'number' && Number.isFinite(stored.dock) ? stored.dock : DOCK.start,
    }
  } catch {
    return plain
  }
}

/** The larger bound gives way on a browser window too small for the least size. */
function between(value: number, least: number, most: number): number {
  return Math.round(Math.max(Math.min(least, most), Math.min(value, most)))
}
