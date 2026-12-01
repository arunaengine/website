// One Iceberg table, or one of its snapshots or releases, saved as a file the node writes. The
// download is bound to the bucket, node and session that asked; another one drops its answer.
import { ref, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { saveBlob } from '@/composables/useKeyedRead'
import { guard, type TableRef } from '@/composables/useTableExplorer'
import { ApiError, failureText } from '@/lib/api/client'
import { exportTableFile, type ExportFormat } from '@/lib/api/tables'

export const EXPORT_CHOICES: { format: ExportFormat; label: string }[] = [
  { format: 'csv', label: 'CSV (.csv)' },
  { format: 'tsv', label: 'TSV (.tsv)' },
  { format: 'xlsx', label: 'Excel (.xlsx)' },
  { format: 'parquet', label: 'Parquet (.parquet)' },
  { format: 'arrow_ipc', label: 'Arrow IPC (.arrows)' },
]

const TOO_LARGE = 'The table is larger than 32 MiB as one file. Query it and store the result as a file in a bucket instead.'

export function useTableDownload(bucket: Ref<string>, nodeId: Ref<string | null>) {
  /** The table whose file is on its way, as `namespace.table`. */
  const downloading = ref<string | null>(null)
  const error = ref<string | null>(null)
  const start = guard(() => `${bucket.value}|${nodeId.value ?? ''}`)

  async function download(table: TableRef, format: ExportFormat, pick: { snapshotId?: string | null; release?: string | null } = {}) {
    const current = start()
    const [name, node] = [bucket.value, nodeId.value]
    downloading.value = `${table.namespace}.${table.table}`
    error.value = null
    try {
      const client = await nodeClientReady(node)
      if (!current()) return
      const file = await exportTableFile(name, table.namespace, table.table, { format, ...pick }, client)
      if (current()) saveBlob(file.blob, file.filename)
    } catch (cause) {
      if (current()) error.value = cause instanceof ApiError && cause.status === 413 ? TOO_LARGE : failureText(cause)
    } finally {
      if (current()) downloading.value = null
    }
  }

  function reset() {
    start()
    downloading.value = null
    error.value = null
  }

  watch([bucket, nodeId, sessionEpoch], reset)

  return { downloading, error, download, reset }
}
