// The Workflow Studio lends the assistant a small API while it is open. Nothing else reaches into
// the page, and the chat offers the Studio tools only while a bridge is registered.
import { onScopeDispose, shallowRef } from 'vue'
import type { StudioBridge } from '@/lib/assistant/studioTools'

const bridge = shallowRef<StudioBridge | null>(null)

/** Registers the open Studio for the life of the calling scope. */
export function provideStudioBridge(next: StudioBridge): void {
  bridge.value = next
  onScopeDispose(() => {
    if (bridge.value === next) bridge.value = null
  })
}

export function useAssistantStudio() {
  return { bridge }
}
