// A chart or a diagram as a picture of its own: the drawing with its title and its legend, in the
// colors of the theme it is read in, as SVG text or as PNG.
import { textWidth } from './words'

export interface PictureEntry {
  name: string
  color: string
  value?: string
  /** Set for a line, with its dash or empty for a whole one. */
  dash?: string
  striped?: boolean
}

export interface PictureColors {
  ground: string
  ink: string
}

const PAD = 24
const TITLE = 34
const LINE = 24
const FONT = 'Inter, ui-sans-serif, system-ui, sans-serif'
/** The computed properties a drawing keeps once its classes are gone. */
const KEPT = ['fill', 'stroke', 'font-size', 'font-weight', 'font-family', 'font-variant-numeric']

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The drawing on its own ground, with the title above and the legend below it, or beside a ring. */
export function framePicture(inner: string, size: { width: number; height: number }, head: { title: string; legend: PictureEntry[]; beside?: boolean }, colors: PictureColors): string {
  const label = (entry: PictureEntry) => (entry.value ? `${entry.name}  ${entry.value}` : entry.name)
  const mark = (entry: PictureEntry, x: number, y: number) => (entry.dash === undefined
    ? `<rect x="${x + 0.75}" y="${y - 8.25}" width="8.5" height="8.5" rx="2" stroke-width="1.5" stroke="${escaped(entry.color)}" fill="${escaped(entry.color)}"${entry.striped ? ' fill-opacity="0.35"' : ''}/>`
    : `<line x1="${x - 4}" x2="${x + 12}" y1="${y - 4}" y2="${y - 4}" stroke-width="2.5" stroke-linecap="round" stroke="${escaped(entry.color)}"${entry.dash ? ` stroke-dasharray="${entry.dash}"` : ''}/>`)
  const key = (entry: PictureEntry, x: number, y: number) => `${mark(entry, x, y)}<text x="${x + 18}" y="${y}" fill="${colors.ink}">${escaped(label(entry))}</text>`
  const longest = Math.max(0, ...head.legend.map((entry) => textWidth(label(entry)) + 18))
  const wide = Math.max(size.width + (head.beside && head.legend.length ? longest + 32 : 0), longest, textWidth(head.title, 15, true))
  let keys = ''
  let below = 0
  if (head.beside) {
    const top = PAD + TITLE + Math.max(0, (size.height - head.legend.length * LINE) / 2) + 16
    keys = head.legend.map((entry, index) => key(entry, PAD + size.width + 32, top + index * LINE)).join('')
  } else if (head.legend.length) {
    let x = 0
    let line = 0
    for (const entry of head.legend) {
      const room = textWidth(label(entry)) + 40
      if (x > 0 && x + room > wide) {
        x = 0
        line++
      }
      keys += key(entry, PAD + x, PAD + TITLE + size.height + 22 + line * LINE)
      x += room
    }
    below = (line + 1) * LINE + 8
  }
  const [width, height] = [Math.ceil(wide + 2 * PAD), Math.ceil(TITLE + Math.max(size.height, head.beside ? head.legend.length * LINE : 0) + below + 2 * PAD)]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}" font-size="12">`
    + `<rect width="${width}" height="${height}" fill="${colors.ground}"/>`
    + `<text x="${PAD}" y="${PAD + 14}" font-size="15" font-weight="600" fill="${colors.ink}">${escaped(head.title)}</text>`
    + `<svg x="${PAD}" y="${PAD + TITLE}" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">${inner}</svg>${keys}</svg>`
}

/** A color of the theme as it is drawn now, such as `var(--mark-royal)`. */
export function drawnColor(value: string): string {
  const probe = document.createElement('span')
  probe.style.color = value
  document.body.append(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  return color
}

/** The chart on the page as SVG text that needs no style sheet; what follows the pointer stays out. */
export function chartPicture(svg: SVGSVGElement, head: { title: string; legend: PictureEntry[]; beside?: boolean }): string {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const drawn = [...svg.querySelectorAll<SVGElement>('*')]
  const plain = [...copy.querySelectorAll<SVGElement>('*')]
  drawn.forEach((element, index) => {
    const target = plain[index]!
    const style = getComputedStyle(element)
    for (const name of element.tagName === 'text' ? KEPT : KEPT.slice(0, 2)) {
      const value = style.getPropertyValue(name)
      // A pattern keeps its own reference; everything else becomes the color it has now.
      if (value && !value.includes('url(')) target.setAttribute(name, value)
    }
    for (const attribute of [...target.attributes]) if (attribute.name === 'class' || attribute.name.startsWith('data-') && attribute.name !== 'data-live') target.removeAttribute(attribute.name)
  })
  for (const live of copy.querySelectorAll('[data-live]')) live.remove()
  const inner = new XMLSerializer().serializeToString(copy).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
  return framePicture(inner, { width: svg.width.baseVal.value, height: svg.height.baseVal.value }, { ...head, legend: head.legend.map((entry) => ({ ...entry, color: drawnColor(entry.color) })) }, pictureColors())
}

/** The ground and the inks of a picture in the theme that is open. */
export function pictureColors(): PictureColors {
  return { ground: drawnColor('hsl(var(--card))'), ink: drawnColor('hsl(var(--foreground))') }
}

const SHARP = 2

/** The picture as PNG, twice as dense as the page so it stays sharp in a slide. */
export async function pngOf(svg: string): Promise<Blob> {
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth * SHARP
  canvas.height = image.naturalHeight * SHARP
  const pen = canvas.getContext('2d')
  if (!pen) throw new Error('This browser cannot draw the picture.')
  pen.scale(SHARP, SHARP)
  pen.drawImage(image, 0, 0)
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/png'))
}

/** A title as a file name: "Files per month" is "files-per-month". */
export function fileStem(title: string): string {
  return title.normalize('NFKD').replace(/[^\w\s.-]/g, '').trim().toLowerCase().replace(/[\s_]+/g, '-').slice(0, 60) || 'chart'
}
