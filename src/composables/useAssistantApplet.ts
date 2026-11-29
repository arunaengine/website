// The applet builder lends the assistant a small API while it is open. Nothing else reaches into the
// page, and the chat offers the builder's tools only while a bridge is registered.
import { onScopeDispose, shallowRef } from 'vue'
import type { AppletBridge } from '@/lib/assistant/appletTools'

const bridge = shallowRef<AppletBridge | null>(null)

/** Registers the open builder for the life of the calling scope. */
export function provideAppletBridge(next: AppletBridge): void {
  bridge.value = next
  onScopeDispose(() => {
    if (bridge.value === next) bridge.value = null
  })
}

export function useAssistantApplet() {
  return { bridge }
}
