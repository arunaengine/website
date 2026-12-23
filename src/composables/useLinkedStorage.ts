// The storage folders linked in one bucket of this node, and where uploads outside them go.
// Only group admins may read the links; for everyone else, or on an older node, there are none.
import { ref, watch, type Ref } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { listBackendImports, type BackendImport } from '@/lib/api'
import { uploadPlace, type UploadPlace } from '@/lib/storage'
import { splitPath } from '@/lib/storageRules'

export interface LinkedStorage {
  link: BackendImport
  /** The name of the storage and the folder in it. */
  storage: string
  place: string
  /** The S3 buckets of a bucket linked as a whole; more than one once a limit was reached. */
  stores: number
}

export function useLinkedStorage(bucket: Ref<string>, groupId: Ref<string | null>) {
  const { apiBaseUrl, authToken, sessionEpoch, listGroupBackends, getBucketRouting, getGroupRouting } = useAruna()
  const { displayName, localNodeId } = useRealmNodes()

  const lines = ref<LinkedStorage[]>([])
  /** Null while it is not known, and for a bucket that is linked as a whole. */
  const rest = ref<UploadPlace | null>(null)
  let generation = 0

  async function load() {
    const id = ++generation
    lines.value = []
    rest.value = null
    const group = groupId.value
    if (!group) return
    try {
      const [links, listed] = await Promise.all([
        listBackendImports(group, { baseUrl: apiBaseUrl.value, token: authToken.value }),
        listGroupBackends(group),
      ])
      if (id !== generation) return
      const own = links.filter((link) => link.bucket === bucket.value)
      // The S3 buckets of one bucket are one line, named by the newest.
      const whole = own.filter((link) => !link.key_prefix)
      const newest = whole.reduce<BackendImport | null>((best, link) => (best && best.import_id > link.import_id ? best : link), null)
      lines.value = own.filter((link) => link.key_prefix || link === newest).map((link) => {
        const stores = link.key_prefix ? 1 : whole.length
        const backend = listed.backends.find((entry) => entry.backend_id === link.backend_id)
        if (!backend) return { link, storage: 'Your storage', place: link.backend_prefix, stores }
        const { bucket: store, folder } = splitPath(backend, link.backend_prefix)
        const path = folder.replace(/\/+$/, '')
        return { link, storage: backend.name, place: path ? `${store}/${path}` : store, stores }
      })
      if (!own.length || own.some((link) => !link.key_prefix)) return
      const [rules, fallback] = await Promise.all([
        getBucketRouting(bucket.value).then((answer) => answer.rules, () => null),
        getGroupRouting(group).then((answer) => answer.default_target ?? null, () => undefined),
      ])
      if (id === generation) rest.value = uploadPlace(rules, fallback, listed.backends, displayName(localNodeId.value))
    } catch {
      if (id === generation) lines.value = []
    }
  }

  watch(() => [bucket.value, groupId.value, sessionEpoch.value], load, { immediate: true })
  return { lines, rest }
}
