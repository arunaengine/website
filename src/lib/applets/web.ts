// The files of a web app: its own pages, styles and scripts, served as they are. It begins as a small
// starter app or as a folder with an index.html. Every content is base64 by path, as a commit takes it.
import { formatBinary } from '@/lib/utils'
import { encodeText, pathProblem } from './source'

/** Base64 contents by path, relative to the folder the applet serves. */
export type WebFiles = Record<string, string>

export const FIRST_PAGE = 'index.html'

/** One file of a folder a person chose, read only once the whole folder is known to fit. */
export interface FolderFile {
  path: string
  size: number
  read: () => Promise<ArrayBuffer>
}

const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)

/** Two pages, one input and one result. The node serves no inline script, so app.js is a file. */
export function starterFiles(name: string): WebFiles {
  const title = escapeHtml(name.trim() || 'New applet')
  const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="style.css">
  <script src="app.js" defer></script>
</head>
<body>
  <header>
    <strong>${title}</strong>
    <nav><a href="#count" aria-current="page">Count</a><a href="#about">About</a></nav>
  </header>
  <main>
    <section id="count">
      <h1>Count a sequence</h1>
      <form>
        <label for="sequence">DNA sequence</label>
        <textarea id="sequence" rows="3" spellcheck="false">ATGCGTACGTTAGC</textarea>
        <button>Count</button>
      </form>
      <dl>
        <div><dt>Length</dt><dd id="length">14</dd></div>
        <div><dt>GC content</dt><dd id="gc">50.0%</dd></div>
      </dl>
    </section>
    <section id="about" hidden>
      <h1>About</h1>
      <p>Edit index.html, style.css and app.js to make this app yours.</p>
    </section>
  </main>
</body>
</html>
`
  return { [FIRST_PAGE]: encodeText(page), 'style.css': encodeText(STARTER_STYLE), 'app.js': encodeText(STARTER_SCRIPT) }
}

const STARTER_STYLE = `body { margin: 0; font: 15px/1.5 system-ui, sans-serif; color: #1f2937; background: #f5f7fb; }
header { display: flex; align-items: center; gap: 24px; padding: 14px 24px; background: #fff; border-bottom: 1px solid #e2e8f0; }
nav { display: flex; gap: 16px; }
nav a { color: #475569; text-decoration: none; }
nav a[aria-current] { color: #335dc6; font-weight: 600; }
main { max-width: 640px; margin: 0 auto; padding: 24px; }
h1 { margin: 0 0 16px; font-size: 22px; font-weight: 500; color: #08216c; }
label { display: block; margin-bottom: 6px; font-weight: 500; }
textarea { box-sizing: border-box; width: 100%; padding: 10px; border: 1px solid #cbd5e1; border-radius: 8px; font: 14px/1.5 ui-monospace, monospace; }
button { margin-top: 12px; padding: 8px 16px; border: 0; border-radius: 8px; background: #335dc6; color: #fff; font: inherit; cursor: pointer; }
dl { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 24px 0 0; }
dl div { padding: 14px 16px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
dt { color: #64748b; font-size: 13px; }
dd { margin: 0; font-size: 24px; color: #08216c; }
`

const STARTER_SCRIPT = `// Shows the page the address names, and counts a sequence without sending it anywhere.
const pages = [...document.querySelectorAll('main > section')]
function show() {
  const open = pages.find((page) => '#' + page.id === location.hash) ?? pages[0]
  for (const page of pages) page.hidden = page !== open
  for (const link of document.querySelectorAll('nav a')) link.toggleAttribute('aria-current', link.hash === '#' + open.id)
}
addEventListener('hashchange', show)
show()

document.querySelector('form').addEventListener('submit', (event) => {
  event.preventDefault()
  const bases = document.querySelector('#sequence').value.toUpperCase().replace(/[^ACGTUN]/g, '')
  const gc = bases.replace(/[^GC]/g, '').length
  document.querySelector('#length').textContent = bases.length.toLocaleString('en-US')
  document.querySelector('#gc').textContent = bases.length ? (100 * gc / bases.length).toFixed(1) + '%' : '0%'
})
`

/** The bytes a base64 content holds. */
export function contentBytes(content: string): number {
  return Math.floor((content.length * 3) / 4) - (content.match(/=+$/)?.[0].length ?? 0)
}

/** A content as text; null when it is no UTF-8 text. */
export function contentText(content: string): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(content), (char) => char.charCodeAt(0)))
  } catch {
    return null
  }
}

// Left out of a chosen folder: hidden files, installed packages and the leftovers of a system.
const LEFT_OUT = /(^|\/)(\.[^/]*|node_modules|Thumbs\.db)(\/|$)/

/** The files of a chosen folder without its own name, or why it cannot be an applet. */
export async function folderFiles(chosen: FolderFile[], limit: number): Promise<WebFiles | string> {
  const inside = chosen.map((file) => ({ ...file, path: file.path.replace(/^\/+/, '').split('/').slice(1).join('/') || file.path }))
  const kept = inside.filter((file) => !LEFT_OUT.test(file.path))
  const paths = new Set(kept.map((file) => file.path))
  if (paths.has('package.json')) return 'This folder holds source that needs a build. Choose the folder the build made, such as dist.'
  if (!paths.has(FIRST_PAGE)) return `Choose a folder with an ${FIRST_PAGE} at its top.`
  for (const path of paths) {
    const problem = pathProblem(path, () => false)
    if (problem) return `${path}: ${problem}`
  }
  const bytes = kept.reduce((sum, file) => sum + file.size, 0)
  if ((bytes * 4) / 3 > limit) return `The folder holds ${formatBinary(bytes)}, more than one save takes. Save the starter app, then push these files with Git.`
  const read = await Promise.all(kept.map(async (file) => [file.path, encodeBytes(new Uint8Array(await file.read()))] as const))
  return Object.fromEntries(read)
}

function encodeBytes(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return btoa(binary)
}

/** An edit of the files: texts to write and paths to remove. */
export interface WebEdit {
  set?: Array<{ path: string; content: string }>
  remove?: string[]
}

/** The files after an edit, or why it cannot be made. */
export function editedFiles(files: WebFiles, edit: WebEdit): WebFiles | string {
  const next = { ...files }
  for (const path of edit.remove ?? []) {
    if (!(path in next)) return `${path} is no file of this app.`
    delete next[path]
  }
  for (const { path, content } of edit.set ?? []) {
    const problem = pathProblem(path, () => false)
    if (problem) return `${path}: ${problem}`
    next[path] = encodeText(content)
  }
  return FIRST_PAGE in next ? next : `The app needs an ${FIRST_PAGE} at its top.`
}

/** One line per file that differs, for the person who approves a change. */
export function fileLines(before: WebFiles, after: WebFiles): string[] {
  const size = (content: string) => formatBinary(contentBytes(content))
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((path) => {
    const was = before[path]
    const now = after[path]
    if (was === now) return []
    if (now === undefined) return [`${path}: removed`]
    return [was === undefined ? `${path}: new, ${size(now)}` : `${path}: changed, ${size(now)}, was ${size(was)}`]
  })
}

const IMAGES: Record<string, string> = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', svg: 'svg+xml' }

/**
 * The first page with its own styles and images inside, for a frame that runs no script; null when
 * the page draws itself with scripts and so has nothing to show there.
 */
export function webPreview(files: WebFiles): string | null {
  const page = files[FIRST_PAGE] === undefined ? null : contentText(files[FIRST_PAGE])
  if (page === null) return null
  const local = (address: string) => files[address.replace(/^\.?\//, '').replace(/[?#].*$/, '')]
  const attribute = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*["']?([^"'\\s>]+)`, 'i').exec(tag)?.[1] ?? ''
  const drawn = page
    .replace(/<link\b[^>]*>/gi, (tag) => {
      const sheet = attribute(tag, 'rel').toLowerCase() === 'stylesheet' ? local(attribute(tag, 'href')) : undefined
      return sheet === undefined ? '' : `<style>${(contentText(sheet) ?? '').replace(/<\/style/gi, '')}</style>`
    })
    .replace(/<img\b[^>]*>/gi, (tag) => {
      const address = attribute(tag, 'src')
      const image = local(address)
      const type = IMAGES[address.replace(/[?#].*$/, '').split('.').pop()!.toLowerCase()]
      return image !== undefined && type ? tag.replace(address, () => `data:image/${type};base64,${image}`) : tag
    })
  const body = drawn.replace(/<(script|style|head|noscript|title)\b[\s\S]*?<\/\1\s*>/gi, '')
  return /<(img|svg)\b/i.test(body) || body.replace(/<[^>]*>/g, '').trim() ? drawn : null
}
