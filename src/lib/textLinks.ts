// Splits plain text into text and link parts: markdown links `[label](https://...)` and bare
// http(s) URLs become links, everything else stays text. A caller renders the parts as Vue text
// nodes and anchors, so no markup from the text ever reaches the page.
export interface TextPart {
  text: string
  href?: string
}

const LINKS = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"'`]+)/gi
const TRAILING = /[.,;:!?'")\]]+$/

function safeHref(candidate: string): string | null {
  try {
    const url = new URL(candidate)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

export function textLinks(text: string): TextPart[] {
  const parts: TextPart[] = []
  const push = (part: TextPart) => {
    if (!part.text) return
    const last = parts[parts.length - 1]
    if (!part.href && last && !last.href) last.text += part.text
    else parts.push(part)
  }
  let at = 0
  for (const match of text.matchAll(LINKS)) {
    const start = match.index ?? 0
    push({ text: text.slice(at, start) })
    if (match[1] !== undefined) {
      const href = safeHref(match[2])
      push(href ? { text: match[1], href } : { text: match[0] })
    } else {
      // Sentence punctuation after a bare URL, or the bracket around it, is not part of the URL.
      let url = match[3]
      let tail = url.match(TRAILING)?.[0] ?? ''
      if (tail.startsWith(')') && url.slice(0, -tail.length).includes('(')) tail = tail.slice(1)
      url = url.slice(0, url.length - tail.length)
      const href = safeHref(url)
      push(href ? { text: url, href } : { text: url })
      push({ text: tail })
    }
    at = start + match[0].length
  }
  push({ text: text.slice(at) })
  return parts
}
