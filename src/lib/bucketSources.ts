// How files got into a bucket, as far as the node tells: buckets that sync into it and storage
// folders registered in it. Files that no list covers are not claimed to come from anywhere.
import type { FileSource } from '@/lib/api'
import { arnLocationLabel, parseArunaArn, SYNC_MODE_LABELS } from '@/lib/sync'

export interface SourceRow {
  key: string
  label: string
  /** The folder in the storage, for one linked in place. */
  place?: string
  value: string
  question: 'elsewhere' | 'sync'
}

export function sourceRows(
  incoming: readonly FileSource[],
  nodeLabel: (nodeId: string) => string,
  storageOf: (backendId: string, prefix: string) => { name: string; place: string },
): SourceRow[] {
  return incoming.map((source): SourceRow => {
    if (source.kind === 'storage') {
      const { name, place } = storageOf(source.backend_id, source.backend_prefix.replace(/^\/+|\/+$/g, ''))
      return {
        key: `storage:${source.import_id}`,
        label: name,
        place,
        value: source.key_prefix ? `Linked folder ${source.key_prefix}` : 'Linked as the whole bucket',
        question: 'elsewhere',
      }
    }
    const node = parseArunaArn(source.source)?.nodeId
    return {
      key: `sync:${source.relationship_id}`,
      label: `${arnLocationLabel(source.source)}${node ? ` on ${nodeLabel(node)}` : ''}`,
      value: `Copied by a sync: ${SYNC_MODE_LABELS[source.mode].toLowerCase()}`,
      question: 'sync',
    }
  })
}
