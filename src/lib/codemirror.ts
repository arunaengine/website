import type { Extension } from '@codemirror/state'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'

// One palette for both themes, from the portal's own tokens, which follow the theme by themselves.
// Shared by every editor, file preview and chat code block, so the same code looks the same.
export const codeStyle = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword, t.moduleKeyword], color: 'var(--code-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--code-string)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'hsl(var(--muted-foreground))', fontStyle: 'italic' },
  { tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom], color: 'var(--code-number)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.propertyName, t.attributeName], color: 'var(--code-name)' },
  { tag: [t.definition(t.variableName), t.typeName, t.className, t.namespace], color: 'var(--code-name)' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: 'hsl(var(--muted-foreground))' },
  { tag: t.invalid, color: 'hsl(var(--status-failed))' },
])

export const codeColors: Extension = syntaxHighlighting(codeStyle, { fallback: true })

// The app's font-mono stack (tailwind.config.js) for editor scrollers. Set on
// .cm-scroller so gutters and content share one typography; a proportional
// gutter font skews the line numbers against the code lines.
export const EDITOR_FONT = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace"
