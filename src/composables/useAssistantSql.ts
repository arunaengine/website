// The SQL query dialog lends the assistant a small API while it is open. Nothing else reaches into the
// dialog, and the chat offers the SQL tools only while a bridge is registered.
import { onScopeDispose, shallowRef } from 'vue'
import type { SqlTableBridge } from '@/lib/assistant/sqlTools'

const bridge = shallowRef<SqlTableBridge | null>(null)

/** Registers the open dialog for the life of the calling scope. */
export function provideSqlBridge(next: SqlTableBridge): void {
  bridge.value = next
  onScopeDispose(() => {
    if (bridge.value === next) bridge.value = null
  })
}

export function useAssistantSql() {
  return { bridge }
}
