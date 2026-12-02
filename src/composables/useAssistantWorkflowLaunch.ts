// The launch page of a workflow lends the assistant a small API while it is open. Nothing else reaches
// into the page, and the chat offers the launch tools only while a bridge is registered.
import { onScopeDispose, shallowRef } from 'vue'
import type { WorkflowLaunchBridge } from '@/lib/assistant/workflowLaunchTools'

const bridge = shallowRef<WorkflowLaunchBridge | null>(null)

/** Registers the open launch form for the life of the calling scope. */
export function provideWorkflowLaunchBridge(next: WorkflowLaunchBridge): void {
  bridge.value = next
  onScopeDispose(() => {
    if (bridge.value === next) bridge.value = null
  })
}

export function useAssistantWorkflowLaunch() {
  return { bridge }
}
