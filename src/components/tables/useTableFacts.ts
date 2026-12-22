// The rows, size and last change of the listed tables, read from each table's own metadata on the
// node that holds it. A value the metadata does not name stays null; an answer for another bucket,
// node or session is dropped.
import { ref, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import type { TableRef } from '@/composables/useTableExplorer'
import { loadTable, type IcebergMetadata } from '@/lib/api/tables'

export interface TableFacts {
  /** Exact decimal text, as the catalog writes it. */
  rows: string | null
  bytes: number | null
  changedMs: number | null
}

const READS = 6

export function factsOf(metadata: IcebergMetadata): TableFacts {
  const id = metadata['current-snapshot-id']
  const summary = metadata.snapshots?.find((snapshot) => snapshot['snapshot-id'] === id)?.summary ?? {}
  const count = (key: string) => (/^\d+$/.test(summary[key] ?? '') ? summary[key]! : null)
  const size = count('total-files-size')
  return { rows: count('total-records'), bytes: size === null ? null : Number(size), changedMs: metadata['last-updated-ms'] ?? null }
}

export function useTableFacts(bucket: Ref<string>, nodeId: Ref<string | null>, tables: Ref<TableRef[]>) {
  const facts = ref(new Map<string, TableFacts>())
  const keyOf = (table: TableRef) => `${table.namespace}.${table.table}`
  let run = 0

  watch([bucket, nodeId, sessionEpoch], () => (facts.value = new Map()))
  watch([bucket, nodeId, tables, sessionEpoch], async () => {
    const mine = ++run
    const [name, node, epoch, asked] = [bucket.value, nodeId.value, sessionEpoch.value, [...tables.value]]
    const current = () => mine === run && epoch === sessionEpoch.value
    if (!asked.length) return
    const client = await nodeClientReady(node, epoch).catch(() => null)
    for (let offset = 0; offset < asked.length && current(); offset += READS) {
      const found = await Promise.all(asked.slice(offset, offset + READS).map(async (table): Promise<[string, TableFacts]> => {
        const answer = client && await loadTable(name, table.namespace, table.table, client).then((loaded) => factsOf(loaded.metadata), () => null)
        return [keyOf(table), answer || { rows: null, bytes: null, changedMs: null }]
      }))
      if (current()) facts.value = new Map([...facts.value, ...found])
    }
  }, { immediate: true })

  /** Undefined until the node answered for the table. */
  return (table: TableRef) => facts.value.get(keyOf(table))
}
