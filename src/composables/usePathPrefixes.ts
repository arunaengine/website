// The prefixes a new dataset may be stored under in one group: the caller's
// own grants come from the signed-in user info, the folders in use from the
// group's documents, one page at a time while a page comes back full.
import { computed, ref, watch, type Ref } from 'vue'
import { pathPrefixOptions, writablePrefixes } from '@/lib/crate/paths'
import { useAruna } from './useAruna'

const DOCUMENT_PAGE = 100

export function usePathPrefixes(groupId: Ref<string | undefined>) {
  const { userInfo, realm, listGroupMetadata } = useAruna()
  const paths = ref<string[]>([])
  const loading = ref(false)
  const more = ref(false)
  const loadingMore = ref(false)
  let generation = 0

  async function read(id: string, offset: number, current: number) {
    const page = await listGroupMetadata(id, { limit: DOCUMENT_PAGE, offset })
    if (current !== generation) return
    paths.value = [...paths.value, ...page.documents.map((doc) => doc.document_path)]
    more.value = page.documents.length >= DOCUMENT_PAGE
  }

  watch(groupId, async (id) => {
    const current = ++generation
    paths.value = []
    more.value = false
    loadingMore.value = false
    if (!id) return
    loading.value = true
    try {
      await read(id, 0, current)
    } catch {
      // Without the listing the grants alone still offer a prefix.
    } finally {
      if (current === generation) loading.value = false
    }
  }, { immediate: true })

  /** Reads the next page of documents for the folders they are in. */
  async function loadMore() {
    const id = groupId.value
    if (!id || !more.value || loadingMore.value) return
    const current = generation
    loadingMore.value = true
    try {
      await read(id, paths.value.length, current)
    } catch {
      // The folders read so far stay; the next try reads the same page.
    } finally {
      if (current === generation) loadingMore.value = false
    }
  }

  const roles = computed(() =>
    userInfo.value?.groups.find((group) => group.group_id === groupId.value)?.roles ?? [])
  const grants = computed(() => writablePrefixes(roles.value, realm.value.id, groupId.value ?? ''))
  const prefixes = computed(() => pathPrefixOptions({
    roles: roles.value,
    realmId: realm.value.id,
    groupId: groupId.value ?? '',
    documentPaths: paths.value,
  }))

  return {
    options: computed(() => prefixes.value.options),
    preselected: computed(() => prefixes.value.preselected),
    documentPaths: computed(() => paths.value),
    grants,
    loading,
    more,
    loadingMore,
    loadMore,
  }
}
