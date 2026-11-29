// Names of the people and workflows a start mentions, read once and shown as they arrive. A name
// that cannot be read falls back to a short ID in the words that use it.
import { ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { getWorkflow } from '@/lib/api/workflows'
import type { Names } from '@/lib/automations/words'

export function useStartNames() {
  const users = useUserDirectory()
  const workflows = ref(new Map<string, string | null>())
  const seen = ref(0)

  async function want(people: Array<string | null | undefined>, workflowIds: Array<string | null | undefined>) {
    const epoch = sessionEpoch.value
    const ids = people.filter((id): id is string => Boolean(id))
    const missing = [...new Set(workflowIds.filter((id): id is string => Boolean(id) && !workflows.value.has(id!)))]
    for (const id of missing) workflows.value.set(id, null)
    await Promise.all([
      ids.length ? users.resolveUsers(ids) : null,
      ...missing.map(async (id) => {
        try {
          const found = await getWorkflow(id, await nodeClientReady(null, epoch))
          if (epoch === sessionEpoch.value) workflows.value.set(id, found.name)
        } catch {
          // The fallback words name it by a short ID.
        }
      }),
    ])
    if (epoch === sessionEpoch.value) seen.value++
  }

  const names: Names = {
    person: (id) => (seen.value >= 0 ? users.cachedUser(id)?.name : null),
    workflow: (id) => (seen.value >= 0 ? workflows.value.get(id) : null),
  }

  return { names, want }
}
