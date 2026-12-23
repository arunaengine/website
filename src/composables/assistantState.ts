import { ref } from 'vue'

// Lightweight shell state: loading the portal chrome must not pull in chat
// history, provider storage and the assistant tool runtime.
export const assistantOpen = ref(false)
export const assistantAvailable = ref(false)
// True while the assistant page shows the active chat, so no update there is unread.
export const assistantPageOpen = ref(false)
// Answers and background updates waiting in chats the user has not opened since.
export const assistantUnread = ref(0)
// True while a turn writes an answer, in whichever chat; not while it waits for the person.
export const assistantAnswering = ref(false)
// The call an open approval is about, and the one of an open question; empty while none waits.
export const assistantApproval = ref('')
export const assistantQuestion = ref('')
// The width a docked window takes beside the page, in px; 0 while none is docked.
export const assistantDock = ref(0)
// Why the assistant cannot answer right now, shown by the top bar; empty when it can.
export const assistantWarning = ref('')
// The provider being removed, announced before the list changes so the chat
// can drop a selection that named it.
export const assistantRemovedProvider = ref<{ id: string; label: string } | null>(null)

const DOCKED_KEY = 'aruna.assistant.docked'

/** A docked window belongs to the page beside it, so a reload of this tab opens it again. */
export function dockedOpen(): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(DOCKED_KEY) === 'open'
  } catch {
    return false
  }
}

export function noteDocked(on: boolean): void {
  if (typeof window === 'undefined') return
  try {
    if (on) window.sessionStorage.setItem(DOCKED_KEY, 'open')
    else window.sessionStorage.removeItem(DOCKED_KEY)
  } catch {
    // Without storage the window opens closed after a reload.
  }
}
