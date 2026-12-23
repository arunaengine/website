// The shortcuts of the portal take Command on a Mac and Ctrl elsewhere.
const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

/** How a tooltip or a field names the shortcut of a letter. */
export function shortcutName(letter: string): string {
  return mac ? `⌘${letter}` : `Ctrl ${letter}`
}

export function isShortcut(event: KeyboardEvent, letter: string): boolean {
  return event.key.toLowerCase() === letter.toLowerCase() && (mac ? event.metaKey : event.ctrlKey) && !event.altKey && !event.shiftKey
}
