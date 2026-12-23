// What a chart draws at a given width: every bar, line, dot and text in pixels, worked out without a
// page, so the same scene is drawn, tested and saved as a picture.

export type ChartKind = 'bar' | 'line' | 'area' | 'points' | 'pie'

export interface ChartSeries {
  name: string
  /** One value per label; null where there is none. */
  values: Array<number | null>
}

/** A chart as the assistant hands it over. A chart kept by an older portal has only the first four. */
export interface ChartData {
  title: string
  chart: ChartKind
  labels: string[]
  series: ChartSeries[]
  unit?: string
  stacked?: boolean
  /** The name of what the labels are, and of what the values are. */
  xLabel?: string
  yLabel?: string
}

export interface SceneText {
  x: number
  y: number
  text: string
  anchor: 'start' | 'middle' | 'end'
  look: 'tick' | 'label' | 'value' | 'total' | 'caption'
  /** The whole text where `text` is shortened. */
  full?: string
}

/** One place of the chart a reader points at: a label with the values of every series, or a point. */
export interface Slot {
  x: number
  y: number
  width: number
  height: number
  /** Where the values stand beside: the middle of the slot and its top. */
  tipX: number
  tipY: number
  /** Half the width of the marks there, which the values do not cover. */
  half?: number
  title: string
  rows: Array<{ name: string; text: string; tone: number | null }>
}

/** A mark of one series in one slot; `tone` is the place of its series, so a color never moves. */
interface Mark {
  tone: number
  slot: number
}

export interface Scene {
  width: number
  height: number
  grid: Array<{ x1: number; y1: number; x2: number; y2: number; base?: boolean }>
  texts: SceneText[]
  bars: Array<Mark & { path: string }>
  areas: Array<{ path: string; tone: number; solid?: boolean }>
  lines: Array<{ path: string; tone: number }>
  /** A quiet dot shows only while its slot is read. */
  dots: Array<Mark & { x: number; y: number; quiet?: boolean }>
  arcs: Array<Mark & { path: string }>
  slots: Slot[]
  /** How a pointer finds its slot: by its column, its row, the nearest point or the arc itself. */
  find: 'column' | 'row' | 'nearest' | 'arc'
}

export interface Frame {
  width: number
  height: number
  /** The large view: room for every label. */
  large: boolean
  /** The series, or the parts of a ring, that are switched off. */
  hidden: ReadonlySet<number>
}

/** An empty scene of this size, which each kind of chart fills. */
export function emptyScene(width: number, height: number, find: Scene['find']): Scene {
  return { width, height, grid: [], texts: [], bars: [], areas: [], lines: [], dots: [], arcs: [], slots: [], find }
}

/** The series that are switched on, each with its place among all of them. */
export function shownSeries(data: ChartData, hidden: ReadonlySet<number>): Array<ChartSeries & { tone: number }> {
  return data.series.map((entry, tone) => ({ ...entry, tone })).filter((entry) => !hidden.has(entry.tone))
}

export const valueAt = (series: ChartSeries, index: number): number | null => {
  const value = series.values[index]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** False when no series holds a value to draw, so the card says so instead of showing empty axes. */
export function hasValues(data: ChartData): boolean {
  const values = data.series.flatMap((entry) => data.labels.map((_, index) => valueAt(entry, index)))
  return data.chart === 'pie' ? values.some((value) => value !== null && value > 0) : values.some((value) => value !== null)
}
