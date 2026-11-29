// What a File view window keeps and how it checks its file before the preview shows it: on the node
// that holds the bucket, bound to the session, the group and the file it was asked for.
import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { sessionEpoch } from '@/composables/aruna/state'
import { headObject, type ObjectHead } from '@/composables/s3/objects'
import { s3ErrorMessage } from '@/composables/s3/errors'
import { referenceForNode } from '@/composables/s3/session'
import type { FileRef } from '../types'
import { readFailure, type ReadFailure } from './reading'

/** The settings of a File view window for one file of a group; Add to Desk passes them on. */
export function fileViewSettings(file: FileRef, groupId: string): Record<string, unknown> {
  return { file: { nodeId: file.nodeId, bucket: file.bucket, key: file.key }, group: groupId }
}

/** The file a window's settings name, or null when they name none or no node. */
export function fileOf(settings: Record<string, unknown>): (FileRef & { nodeId: string }) | null {
  const file = settings.file as Partial<FileRef> | undefined
  if (!file || typeof file.nodeId !== 'string' || typeof file.bucket !== 'string' || typeof file.key !== 'string' || file.key.endsWith('/')) return null
  return { nodeId: file.nodeId, bucket: file.bucket, key: file.key }
}

export const nameOf = (key: string) => key.split('/').pop() ?? key
/** Where a file is stored, as its window's line shows it: the bucket and the folder. */
export const placeOf = (file: FileRef) => [file.bucket, ...file.key.split('/').slice(0, -1)].join('/')

export type FileCheck =
  | { state: 'checking' }
  | { state: 'there'; head: ObjectHead }
  | { state: 'failed'; failure: ReadFailure; message: string }

type Head = (file: FileRef & { nodeId: string }, groupId: string) => Promise<ObjectHead>

const headOf: Head = async (file, groupId) => headObject(file.bucket, file.key, file.nodeId, undefined, await referenceForNode(file.nodeId, groupId))

/** Asks the node that holds the bucket whether the file is there; an older answer is dropped. */
export function useFileCheck(file: Readonly<Ref<(FileRef & { nodeId: string }) | null>>, groupId: Readonly<Ref<string | null>>, head: Head = headOf) {
  const check = shallowRef<FileCheck>({ state: 'checking' })
  const asked = ref(0)
  let generation = 0

  async function run() {
    const id = ++generation
    const target = file.value
    const group = groupId.value
    check.value = { state: 'checking' }
    if (!target || !group) return
    try {
      const found = await head(target, group)
      if (id === generation) check.value = { state: 'there', head: found }
    } catch (error) {
      if (id === generation) check.value = { state: 'failed', failure: readFailure(error), message: s3ErrorMessage(error, target.bucket) }
    }
  }

  watch([() => (file.value ? `${file.value.nodeId}/${file.value.bucket}/${file.value.key}` : ''), groupId, sessionEpoch, asked], () => void run(), { immediate: true })
  onScopeDispose(() => generation++)

  return { check, again: () => asked.value++ }
}
