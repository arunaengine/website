// The words of an answer with their marks, drawn as elements from the tokens of the Markdown reader,
// so no text of a model is ever read as HTML.
import { h, inject, type FunctionalComponent, type InjectionKey, type VNodeChild } from 'vue'
import type { Token } from 'markdown-it'
import AnswerLink from '@/components/assistant/answer/AnswerLink.vue'
import { attribute, closeOf, portalLink, safeAddress, wordsOf, type Inline } from '@/lib/assistant/answer'
import { domain, type Reference } from '@/lib/assistant/citations'
import { formatDateTime } from '@/lib/utils'

export interface AnswerPictures {
  /** The pictures a notebook cell carries, by the address its Markdown names. */
  sources: Record<string, string>
  /** Only a notebook shows a picture from elsewhere; in an answer it could pose as the portal. */
  outside: boolean
}
export const PICTURES: InjectionKey<() => AnswerPictures> = Symbol('pictures of the Markdown')

const INSTANT = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})/g

const InlineText: FunctionalComponent<{ tokens: Inline }> = ({ tokens }) => {
  const pictures = inject(PICTURES, () => ({ sources: {}, outside: false }), false)()
  return draw(tokens, pictures)
}
InlineText.props = { tokens: { type: Array, required: true } }

export default InlineText

function draw(tokens: Inline, pictures: AnswerPictures): VNodeChild[] {
  const nodes: VNodeChild[] = []
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at]!
    if (token.nesting !== 1) {
      nodes.push(leaf(token, pictures))
      continue
    }
    const end = closeOf(tokens, at)
    const words = tokens.slice(at + 1, end)
    const inside = () => draw(words, pictures)
    const link = portalLink(token)
    if (link) nodes.push(h(AnswerLink, { link }, { default: inside }))
    else if (token.type === 'link_open') nodes.push(h('a', { href: attribute(token, 'href'), title: attribute(token, 'title') || undefined, target: '_blank', rel: 'noopener noreferrer', class: 'text-primary underline underline-offset-2' }, inside()))
    else nodes.push(h(token.tag, inside()))
    at = end
  }
  return nodes
}

function leaf(token: Token, pictures: AnswerPictures): VNodeChild {
  switch (token.type) {
    case 'text': return timed(token.content)
    case 'code_inline': return h('code', token.content)
    case 'softbreak': return '\n'
    case 'hardbreak': return h('br')
    case 'citation': {
      const { id, number, title } = token.meta as unknown as Reference
      return h('sup', { class: 'answer-cite' }, h('a', { href: `#${id}`, title, 'data-cite': '', onClick: showReference }, `[${number}]`))
    }
    case 'image': return picture(token, pictures)
    default: return token.content
  }
}

/** A time as a machine writes it, in the format of the portal; the exact one stays in the tooltip. */
function timed(text: string): VNodeChild {
  const times = (text.match(INSTANT) ?? []).filter((time) => formatDateTime(time))
  if (!times.length) return text
  const nodes: VNodeChild[] = []
  let from = 0
  for (const time of times) {
    const at = text.indexOf(time, from)
    nodes.push(text.slice(from, at), h('time', { datetime: time, title: time, class: 'whitespace-nowrap' }, formatDateTime(time)))
    from = at + time.length
  }
  return [...nodes, text.slice(from)]
}

function picture(token: Token, { sources, outside }: AnswerPictures): VNodeChild {
  const address = attribute(token, 'src')
  const own = sources[address]
  const words = wordsOf([token])
  const src = own && (safeAddress(own) || own.startsWith('data:image/svg+xml;utf8,')) ? own : address
  if (outside || /^data:image\//.test(src)) return h('img', { src, alt: words })
  // The link names the site it leads to, as every reference does.
  return h('a', { href: src, target: '_blank', rel: 'noopener noreferrer', class: 'text-primary underline underline-offset-2' }, `${words || 'Picture'} (${domain(src)})`)
}

/** Scrolls to the entry of a mark; the address of the page stays as it is. */
function showReference(event: MouseEvent) {
  event.preventDefault()
  const id = (event.currentTarget as HTMLElement).getAttribute('href')?.slice(1) ?? ''
  document.getElementById(id)?.scrollIntoView({ block: 'nearest' })
}
