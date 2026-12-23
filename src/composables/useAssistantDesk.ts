// The Desk lends the assistant a small API while it shows, and the Assistant window says that it shows
// the chat, so the floating panel stays closed meanwhile. Kept light: the app shell reads it.
import { onScopeDispose, shallowRef } from 'vue'
import type { DeskBridge } from '@/lib/assistant/deskTools'

const bridge = shallowRef<DeskBridge | null>(null)

/** The Assistant window on screen; `reveal` brings it into view in place of the floating panel. */
const chatWindow = shallowRef<{ reveal: () => void } | null>(null)

/** The element a person put into the chat with its assistant button; it goes with the next message. */
const attached = shallowRef<{ layout: string; window: string; name: string; label: string } | null>(null)

/** Registers the Desk for the life of the calling scope. */
export function provideDeskBridge(next: DeskBridge): void {
  bridge.value = next
  onScopeDispose(() => {
    if (bridge.value === next) bridge.value = null
  })
}

/** Registers the Assistant window on screen for the life of the calling scope. */
export function provideDeskChat(next: { reveal: () => void }): void {
  chatWindow.value = next
  onScopeDispose(() => {
    if (chatWindow.value === next) chatWindow.value = null
  })
}

export function useAssistantDesk() {
  return { bridge, chatWindow, attached }
}
