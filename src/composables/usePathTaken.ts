// Whether a group already stores a dataset at one path. The group's loaded
// paths answer at once; anything else asks the node after a short pause.
import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { listMetadataPage } from './aruna/catalog'

const CHECK_DEBOUNCE_MS = 300
const CHECK_LIMIT = 100

export function usePathTaken(
  groupId: Ref<string | undefined>,
  path: Ref<string>,
  documentPaths: Ref<string[]>,
) {
  const taken = ref(false)
  const checking = ref(false)
  // Fences stale answers: only the newest check may write the refs.
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function clearTimer() {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
  }

  // Answers false when the node said nothing about the newest check.
  async function ask(id: string, value: string, current: number): Promise<boolean> {
    try {
      // The prefix filter matches the path itself and what sits below it. Only the
      // recent order also lists a dataset the node is still making.
      let page
      let offset = 0
      do {
        page = await listMetadataPage({ group_id: id, path_prefix: value, order: 'recent', limit: CHECK_LIMIT, offset })
        if (current !== generation) return false
        taken.value = page.documents.some((document) => document.document_path === value)
        offset += page.total_returned
      } while (!taken.value && page.total_returned && page.total_returned >= page.limit)
      return true
    } catch {
      // The save asks again, so a failed listing says nothing here.
      return false
    } finally {
      if (current === generation) checking.value = false
    }
  }

  watch([groupId, path, documentPaths], ([id, value, known]) => {
    const current = ++generation
    clearTimer()
    taken.value = false
    checking.value = false
    if (!id || !value) return
    if (known.includes(value)) {
      taken.value = true
      return
    }
    checking.value = true
    timer = setTimeout(() => {
      timer = undefined
      void ask(id, value, current)
    }, CHECK_DEBOUNCE_MS)
  }, { immediate: true })

  /** Asks the node again right away; false when it gave no answer. */
  function recheck(): Promise<boolean> {
    clearTimer()
    checking.value = true
    return ask(groupId.value ?? '', path.value, ++generation)
  }

  onScopeDispose(() => {
    generation += 1
    clearTimer()
  })

  return { taken, checking, recheck }
}
