// Whether the source bucket of a copy holds encrypted versions, asked of the node
// that hosts it. Null while loading, refused or not reported; an answer for an
// older bucket, node or session is dropped.
import { ref, watch, type Ref } from 'vue'
import { getBucketEncryption, type BucketEncryptionResponse } from '@/lib/api'
import { holdsEncrypted } from '@/lib/bucketEncryption'
import { authToken, sessionEpoch } from './aruna/state'

/** Whether new writes to a bucket are encrypted; one that only keeps old keys takes them plain. */
export const encryptsWrites = (status: BucketEncryptionResponse) => status.mode !== 'off'

export function useEncryptedSource(bucket: Ref<string>, apiBase: Ref<string | null>, active: Ref<boolean>, test = holdsEncrypted, pending = ref(false), answer = ref<BucketEncryptionResponse | null>(null)) {
  const encrypted = ref<boolean | null>(null)
  let run = 0

  watch(
    [bucket, apiBase, active, sessionEpoch],
    async ([name, base, on]) => {
      const current = ++run
      encrypted.value = null
      answer.value = null
      pending.value = Boolean(on && name && base)
      if (!on || !name || !base) return
      try {
        const status = await getBucketEncryption(name, { baseUrl: base, token: authToken.value })
        if (current === run) {
          answer.value = status
          encrypted.value = test(status)
        }
      } catch {
        // Unknown stays null, so the choice to store a copy unencrypted stays hidden.
      }
      if (current === run) pending.value = false
    },
    { immediate: true },
  )

  return encrypted
}
