// Mermaid diagrams in the colors of the portal: the pale blue boxes, slate lines and quiet groups of
// its own graphs, read from the theme that is open.
import { drawnColor } from '@/lib/charts/picture'

export interface Diagram {
  svg: string
  width: number
  height: number
}

/** The first word of a source and what the card calls the diagram. */
const NAMES: Array<[RegExp, string]> = [
  [/^(flowchart|graph)\b/, 'Flowchart'], [/^sequenceDiagram\b/, 'Sequence'], [/^classDiagram/, 'Classes'], [/^stateDiagram/, 'States'], [/^erDiagram\b/, 'Relations'],
  [/^gantt\b/, 'Schedule'], [/^pie\b/, 'Shares'], [/^mindmap\b/, 'Mind map'], [/^timeline\b/, 'Timeline'], [/^gitGraph\b/, 'Branches'], [/^journey\b/, 'Journey'],
]

/** The lines that say something: without comments, settings and the block between --- lines. */
function said(source: string): string {
  return source.replace(/^\s*---\n[\s\S]*?\n---\s*\n/, '').replace(/^\s*%%.*$/gm, '').trim()
}

export function diagramName(source: string): string {
  const text = said(source)
  return NAMES.find(([start]) => start.test(text))?.[1] ?? 'Diagram'
}

const SIDEWAYS = /^(\s*(?:flowchart|graph)[ \t]+)(LR|RL)\b/m

/** The same flowchart from top to bottom, for a narrow card; null when it has no other way to stand. */
export function uprightSource(source: string): string | null {
  return SIDEWAYS.test(source) ? source.replace(SIDEWAYS, (_, head: string, way: string) => `${head}${way === 'RL' ? 'BT' : 'TB'}`) : null
}

/** "rgb(51, 93, 198)" as "#335dc6", which is the form Mermaid calculates with. */
export function hexOf(color: string): string {
  const parts = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color)
  return parts ? `#${parts.slice(1, 4).map((part) => Math.round(Number(part)).toString(16).padStart(2, '0')).join('')}` : color
}

function themeColors(dark: boolean) {
  const color = (value: string) => hexOf(drawnColor(value))
  const [ink, quiet, line, card] = [color('hsl(var(--foreground))'), color('hsl(var(--muted-foreground))'), color('var(--graph-line)'), color('hsl(var(--card))')]
  const [box, edge, group, groupEdge] = [color('var(--tone-neutral-ground)'), color('var(--tone-neutral-edge)'), color('var(--tone-quiet-ground)'), color('var(--tone-quiet-edge)')]
  const [note, noteEdge] = [color('var(--guide)'), color('var(--guide-edge)')]
  const marks = ['--mark-royal', '--mark-aqua', '--tone-quiet', '--mark-idle', '--mark-indigo', '--mark-navy'].map((name) => color(`var(${name})`))
  return {
    darkMode: dark, background: card, fontSize: '14px', dropShadow: 'none', useGradient: false,
    primaryColor: box, primaryBorderColor: edge, primaryTextColor: ink, secondaryColor: group, secondaryBorderColor: groupEdge, secondaryTextColor: ink, tertiaryColor: card, tertiaryBorderColor: groupEdge, tertiaryTextColor: ink,
    mainBkg: box, nodeBorder: edge, nodeTextColor: ink, textColor: ink, titleColor: ink, lineColor: line, defaultLinkColor: line, clusterBkg: group, clusterBorder: groupEdge, edgeLabelBackground: card,
    actorBkg: box, actorBorder: edge, actorTextColor: ink, actorLineColor: line, signalColor: line, signalTextColor: ink, labelBoxBkgColor: group, labelBoxBorderColor: groupEdge, labelTextColor: ink, loopTextColor: ink, activationBkgColor: group, activationBorderColor: line,
    noteBkgColor: note, noteBorderColor: noteEdge, noteTextColor: ink, sectionBkgColor: group, altSectionBkgColor: card, taskBkgColor: marks[0], taskTextColor: card, taskTextOutsideColor: ink, gridColor: groupEdge, todayLineColor: quiet,
    pieStrokeColor: card, pieOuterStrokeColor: card, pieSectionTextColor: card, pieTitleTextColor: ink, pieLegendTextColor: ink, pieOpacity: '1',
    ...Object.fromEntries(marks.map((mark, index) => [`pie${index + 1}`, mark])),
  }
}

// Boxes with the soft corners of the portal's own graphs.
const ROUND = '.node rect, .cluster rect, rect.actor, .note rect { rx: 8px; ry: 8px; }'

let turn: Promise<unknown> = Promise.resolve()

/** Draws one diagram after the other, as Mermaid keeps one theme for all of them. */
export function drawDiagram(id: string, source: string, dark: boolean): Promise<Diagram> {
  const next = turn.then(async () => {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: 'base', look: 'classic', themeVariables: themeColors(dark), themeCSS: ROUND, fontFamily: 'system-ui, sans-serif', flowchart: { htmlLabels: false }, gantt: { useWidth: 560 } })
    const { svg } = await mermaid.render(id, source)
    return sized(svg)
  })
  turn = next.catch(() => undefined)
  return next
}

/** The drawing with its own width and height, as an image has no page to take them from. */
export function sized(svg: string): Diagram {
  const box = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg)
  const [width, height] = box ? [Math.ceil(Number(box[1])), Math.ceil(Number(box[2]))] : [600, 400]
  const tag = /^<svg[^>]*>/.exec(svg)?.[0] ?? ''
  const plain = tag.replace(/\s(?:width|height)="[^"]*"/g, '').replace(/max-width:[^;"]*;?/, '')
  return { svg: tag ? svg.replace(tag, plain.replace(/^<svg/, `<svg width="${width}" height="${height}"`)) : svg, width, height }
}

/** The drawing as the address of an image, which runs no script and loads nothing. */
export const diagramUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
