// Names of the people, workflows and applets a start mentions, read once and shown as they arrive.
// A name that cannot be read falls back to a short ID in the words that use it.
import { computed, ref } from 'vue'
import { useHostedApplets } from '@/components/applets/hosted'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { getWorkflow } from '@/lib/api/workflows'
import type { Names } from '@/lib/automations/words'

export function useStartNames() {
  const users = useUserDirectory()
  const workflows = ref(new Map<string, string | null>())
  const seen = ref(0)
  // The applets of the group in the top bar, read from their host nodes once a name is first asked for.
  const appletsWanted = ref(false)
  const applets = useHostedApplets(computed(() => (appletsWanted.value ? activeGroupId.value ?? '' : '')))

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
    applet: (id) => {
      if (!appletsWanted.value) queueMicrotask(() => (appletsWanted.value = true))
      return applets.items.value.find((applet) => applet.applet_id === id)?.name
    },
  }

  return { names, want }
}
