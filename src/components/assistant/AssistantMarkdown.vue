<script setup lang="ts">
import { computed, defineAsyncComponent, ref, useId, watch } from 'vue'
import MarkdownIt from 'markdown-it'
import { citations, type MessageSource } from '@/lib/assistant/citations'
import { objectLinks } from '@/lib/assistant/objectLinks'
import { diagramUrl, drawDiagram } from '@/lib/assistant/diagram'
import { blockLanguage } from '@/lib/codeLanguage'
import { useTheme } from '@/composables/useTheme'
import { usePageContext } from '@/composables/usePageContext'
import { useAssistantObject } from '@/composables/useAssistantObject'
import { ChevronDown, ChevronUp } from '@lucide/vue'

// Only an answer with a diagram loads its card.
const DiagramCard = defineAsyncComponent(() => import('@/components/assistant/cards/DiagramCard.vue'))

const props = withDefaults(defineProps<{
  text: string
  imageSources?: Record<string, string>
  /** Set by a notebook, which draws its diagrams as plain figures; in the chat each one is a card. */
  mermaid?: boolean
  size?: 'compact' | 'full'
  /** True when the message already shows a card, so long prose folds away. */
  hasCard?: boolean
  /** The web pages the answer drew on, for the titles in its reference list. */
  sources?: MessageSource[]
}>(), { size: 'compact', hasCard: false, sources: undefined })

// Reference anchors are element ids, so every rendered message gets its own prefix.
const refId = `ref-${useId()}`
const { isDark } = useTheme()
const diagrams = ref<Record<string, { url?: string; error?: string }>>({})
// Highlighted code blocks by language and code; a block stays plain until its language loads.
const highlighted = ref<Record<string, string>>({})
const blockKey = (language: string, code: string) => `${language}\n${code}`

// Prose shorter than this stays open even beside a card.
const FOLD_ABOVE_CHARS = 400

// Keep provider output as a safe subset of Markdown. Raw HTML is escaped and
// markdown-it rejects unsafe link protocols by default.
const md = new MarkdownIt({ html: false, linkify: true, typographer: true })
objectLinks(md)
citations(md)

const renderLink = md.renderer.rules.link_open
  ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx]
  // A stored-object or bucket link stays inside the portal, so it is routed.
  if (token && token.attrIndex('data-object') < 0 && token.attrIndex('data-bucket') < 0) {
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
  }
  return renderLink(tokens, idx, options, env, self)
}

const renderImage = md.renderer.rules.image!
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx]!
  const source = props.imageSources?.[token.attrGet('src') ?? '']
  if (source && (md.validateLink(source) || source.startsWith('data:image/svg+xml;utf8,'))) {
    token.attrSet('src', source)
  }
  return renderImage(tokens, idx, options, env, self)
}

const renderFence = md.renderer.rules.fence
  ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx]!
  const diagram = props.mermaid && token.info.trim() === 'mermaid' ? diagrams.value[token.content] : undefined
  if (diagram?.url) return `<figure class="my-3"><img src="${diagram.url}" alt="Mermaid diagram" style="max-width:100%;height:auto" /></figure>`
  const error = diagram?.error ? `<p role="alert">${md.utils.escapeHtml(diagram.error)}</p>` : ''
  const language = blockLanguage(token.info)
  const code = highlighted.value[blockKey(language, token.content)]
  const block = code === undefined
    ? renderFence(tokens, idx, options, env, self)
    : `<pre><code class="language-${md.utils.escapeHtml(language)}">${code}</code></pre>\n`
  return error + `<div class="assistant-code">${block}`
    + '<button type="button" data-copy class="assistant-copy">Copy</button></div>'
}

const codeBlocks = computed(() => {
  const blocks = new Map<string, { language: string; code: string }>()
  for (const token of md.parse(props.text, {})) {
    const language = token.type === 'fence' ? blockLanguage(token.info) : ''
    if (language && language !== 'mermaid') blocks.set(blockKey(language, token.content), { language, code: token.content })
  }
  return [...blocks.values()]
})
watch(codeBlocks, async (blocks, _previous, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  if (!blocks.length) {
    highlighted.value = {}
    return
  }
  const { highlightHtml } = await import('@/lib/codeHighlight')
  const next: Record<string, string> = {}
  for (const block of blocks) {
    const html = await highlightHtml(block.code, block.language).catch(() => null)
    if (html !== null) next[blockKey(block.language, block.code)] = html
  }
  if (active) highlighted.value = next
}, { immediate: true })

const diagramSources = computed(() => props.mermaid
  ? [...new Set(md.parse(props.text, {}).filter((token) => token.type === 'fence' && token.info.trim() === 'mermaid').map((token) => token.content))]
  : [])
watch([diagramSources, isDark], async ([sources, dark], _previous, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  diagrams.value = {}
  if (!sources.length) return
  for (const [index, source] of sources.entries()) {
    try {
      const { svg } = await drawDiagram(`${refId}-diagram-${index}`, source, dark)
      if (!active) return
      diagrams.value[source] = { url: diagramUrl(svg) }
    } catch {
      if (active) diagrams.value[source] = { error: 'Could not render this Mermaid diagram. Check its syntax below.' }
    }
  }
}, { immediate: true })

// The bucket the reader has open lets a bare file name in the answer link too.
const { currentPage } = usePageContext()
type Part = { html: string } | { diagram: string; open: boolean }
// The answer as stretches of prose with its diagrams between them, each of which is a card of its own.
const parts = computed<Part[]>(() => {
  const env = { bucket: currentPage()?.details.bucket ?? '', refId, sources: props.sources }
  const tokens = md.parse(props.text, env)
  const list: Part[] = []
  let from = 0
  const prose = (to: number) => { if (to > from) list.push({ html: md.renderer.render(tokens.slice(from, to), md.options, env) }) }
  tokens.forEach((token, index) => {
    if (props.mermaid || token.type !== 'fence' || token.level > 0 || token.info.trim() !== 'mermaid') return
    prose(index)
    from = index + 1
    // The closing line is missing while the diagram is still being written.
    const last = props.text.split('\n')[(token.map?.[1] ?? 1) - 1] ?? ''
    list.push({ diagram: token.content, open: !last.trim().startsWith(token.markup) || token.map![1] - token.map![0] < 2 })
  })
  prose(tokens.length)
  return list
})

const { follow } = useAssistantObject()
const expanded = ref(false)
const foldable = computed(() => props.hasCard && props.text.length > FOLD_ABOVE_CHARS && !parts.value.some((part) => 'diagram' in part))

// The copy control lives in rendered Markdown, so the block reads its code back
// out of the DOM instead of holding a second copy of it.
function copyCode(trigger: HTMLElement) {
  const code = trigger.parentElement?.querySelector('pre')?.textContent ?? ''
  const clipboard = navigator.clipboard
  if (!code || !clipboard) return
  void clipboard.writeText(code).then(() => {
    trigger.textContent = 'Copied'
    setTimeout(() => (trigger.textContent = 'Copy'), 1500)
  }).catch(() => undefined)
}

function onClick(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const trigger = target.closest('button[data-copy]')
  if (trigger instanceof HTMLElement) {
    copyCode(trigger)
    return
  }
  // A citation mark scrolls to its reference; the page address stays as it is.
  const cite = target.closest('a[data-cite]')
  if (cite instanceof HTMLElement) {
    event.preventDefault()
    const id = cite.getAttribute('href')?.slice(1) ?? ''
    document.getElementById(id)?.scrollIntoView({ block: 'nearest' })
    return
  }
  const link = target.closest('a[data-bucket]')
  const href = link?.getAttribute('href')
  if (!link || !href) return
  const bucket = link.getAttribute('data-bucket') ?? ''
  const key = link.getAttribute('data-object') ?? ''
  follow(event, href, key ? { bucket, key } : undefined)
}
</script>

<template>
  <div class="min-w-0" @click="onClick">
    <template v-for="(part, index) in parts" :key="index">
      <DiagramCard v-if="'diagram' in part" :source="part.diagram" :open="part.open" class="my-3" />
      <!-- eslint-disable-next-line vue/no-v-html -- markdown-it output, raw HTML disabled -->
      <div
        v-else
        class="assistant-markdown min-w-0 max-w-full break-words px-1 leading-relaxed text-foreground"
        :class="[size === 'full' ? 'text-sm' : 'text-xs', foldable && !expanded ? 'assistant-fold' : '']"
        v-html="part.html"
      />
    </template>
    <button
      v-if="foldable"
      type="button"
      class="mt-1 inline-flex items-center gap-1 px-1 text-xs font-medium text-primary hover:underline"
      @click="expanded = !expanded"
    >
      <ChevronUp v-if="expanded" class="size-3.5 shrink-0" aria-hidden="true" />
      <ChevronDown v-else class="size-3.5 shrink-0" aria-hidden="true" />
      {{ expanded ? 'Show less' : 'Show more' }}
    </button>
  </div>
</template>

<style scoped>
.assistant-markdown {
  overflow-wrap: anywhere;
}

/* Folded prose keeps the card above it in view; the fade marks the cut. */
.assistant-fold {
  max-height: 6rem;
  overflow: hidden;
  -webkit-mask-image: linear-gradient(to bottom, black 60%, transparent);
  mask-image: linear-gradient(to bottom, black 60%, transparent);
}

.assistant-markdown :deep(p),
.assistant-markdown :deep(ul),
.assistant-markdown :deep(ol),
.assistant-markdown :deep(blockquote),
.assistant-markdown :deep(pre),
.assistant-markdown :deep(table),
.assistant-markdown :deep(.assistant-code) {
  margin: 0.55em 0;
}

.assistant-markdown :deep(p:first-child),
.assistant-markdown :deep(h1:first-child),
.assistant-markdown :deep(h2:first-child),
.assistant-markdown :deep(h3:first-child) {
  margin-top: 0;
}

.assistant-markdown :deep(p:last-child),
.assistant-markdown :deep(ul:last-child),
.assistant-markdown :deep(ol:last-child),
.assistant-markdown :deep(pre:last-child),
.assistant-markdown :deep(table:last-child) {
  margin-bottom: 0;
}

.assistant-markdown :deep(h1),
.assistant-markdown :deep(h2),
.assistant-markdown :deep(h3) {
  margin: 0.9em 0 0.35em;
  font-weight: 600;
  line-height: 1.3;
}

.assistant-markdown :deep(h1) { font-size: 1.35em; }
.assistant-markdown :deep(h2) { font-size: 1.2em; }
.assistant-markdown :deep(h3) { font-size: 1.1em; }

.assistant-markdown :deep(ul),
.assistant-markdown :deep(ol) {
  padding-left: 1.35em;
}

.assistant-markdown :deep(ul) { list-style: disc; }
.assistant-markdown :deep(ol) { list-style: decimal; }

.assistant-markdown :deep(li + li) {
  margin-top: 0.2em;
}

.assistant-markdown :deep(a) {
  color: hsl(var(--primary));
  text-decoration: underline;
  text-underline-offset: 2px;
}

.assistant-markdown :deep(.assistant-cite) {
  margin-left: 0.1em;
  font-size: 0.75em;
  line-height: 1;
}

.assistant-markdown :deep(.assistant-cite a) {
  text-decoration: none;
}

.assistant-markdown :deep(.assistant-references) {
  margin-top: 0.9em;
  border-top: 1px solid hsl(var(--border));
  padding-top: 0.5em;
  font-size: 0.85em;
  color: hsl(var(--muted-foreground));
}

.assistant-markdown :deep(.assistant-references p) {
  margin: 0 0 0.25em;
  font-weight: 600;
}

.assistant-markdown :deep(.assistant-references ol) {
  margin: 0;
  list-style: none;
  padding-left: 0;
}

.assistant-markdown :deep(.assistant-references li + li) {
  margin-top: 0.15em;
}

.assistant-markdown :deep(code) {
  border-radius: 0.25rem;
  background: hsl(var(--muted));
  padding: 0.1em 0.3em;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.9em;
}

.assistant-markdown :deep(.assistant-code) {
  position: relative;
}

.assistant-markdown :deep(.assistant-code pre) {
  margin: 0;
}

.assistant-markdown :deep(.assistant-copy) {
  position: absolute;
  top: 0.4em;
  right: 0.4em;
  border-radius: 0.25rem;
  border: 1px solid hsl(var(--border));
  background: hsl(var(--background));
  padding: 0.1em 0.45em;
  font-size: 0.75em;
  color: hsl(var(--muted-foreground));
}

.assistant-markdown :deep(pre) {
  max-width: 100%;
  overflow-x: auto;
  border-radius: 0.375rem;
  background: hsl(var(--muted) / 0.65);
  padding: 0.7em 0.8em;
  white-space: pre;
}

.assistant-markdown :deep(pre code) {
  background: transparent;
  padding: 0;
  font-size: 0.9em;
}

.assistant-markdown :deep(blockquote) {
  border-left: 3px solid hsl(var(--border));
  padding-left: 0.8em;
  color: hsl(var(--muted-foreground));
}

.assistant-markdown :deep(table) {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  border-collapse: collapse;
}

.assistant-markdown :deep(th),
.assistant-markdown :deep(td) {
  border: 1px solid hsl(var(--border));
  padding: 0.3em 0.55em;
  text-align: left;
  white-space: nowrap;
}

.assistant-markdown :deep(th) {
  font-weight: 600;
}

.assistant-markdown :deep(hr) {
  margin: 0.9em 0;
  border: 0;
  border-top: 1px solid hsl(var(--border));
}
</style>
