// The dataset editor lends the assistant a small API while it is open. Nothing
// else reaches into the view, and the chat panel offers the editor tools only
// while a bridge is registered.
import { onScopeDispose, shallowRef } from 'vue'
import type { EditorBridge } from '@/lib/assistant/editorTools'

/** Whether an assistant can be asked, for the menu of the editor. */
export { assistantAvailable } from '@/composables/assistantState'

const bridge = shallowRef<EditorBridge | null>(null)

/** Registers the open editor for the life of the calling scope. */
export function provideEditorBridge(next: EditorBridge): void {
  bridge.value = next
  onScopeDispose(() => {
    if (bridge.value === next) bridge.value = null
  })
}

/** Opens the assistant with a question the person can edit or send; the chat loads only then. */
export async function askAssistant(prompt: string, subject: string): Promise<void> {
  const { useAssistantChat } = await import('@/composables/useAssistantChat')
  useAssistantChat().openWith(prompt, subject)
}

export function useAssistantEditor() {
  return { bridge }
}
