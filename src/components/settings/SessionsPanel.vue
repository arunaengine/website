<script setup lang="ts">
// Every bearer this account holds, listed by the session it is bound to. A session lives on the
// node that made it, so each node lists and revokes its own. Revoking this browser's session ends the sign-in.
import { computed, ref, watch } from 'vue'
import { LogIn, RotateCw } from '@lucide/vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ListSkeleton from '@/components/ui/ListSkeleton.vue'
import Notice from '@/components/ui/Notice.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import { joinNames, useListNodes, useNodeLists, type ListNode } from '@/components/settings/nodeLists'
import { useAruna } from '@/composables/useAruna'
import { useAuth } from '@/composables/useAuth'
import { useUserSessions } from '@/composables/useUserSessions'
import { apiErrorMessage, listSessions, revokeSession, SESSION_KIND_LABELS, type UserSession } from '@/lib/api'
import { formatDateTime, relativeTime } from '@/lib/utils'

const props = defineProps<{ refreshRevision?: number }>()
const { currentUser, sessionEpoch } = useAruna()
const { signOut } = useAuth()
const { sessions, listed, loading, error, busyIds, load, revoke } = useUserSessions()
const listNodes = useListNodes()
const here = computed(() => listNodes.value.find((node) => node.local)!)
const remote = useNodeLists(listNodes, async (client) => (await listSessions(client)).sessions)

const confirming = ref('')
const remoteBusy = ref<string[]>([])
const remoteError = ref<string | null>(null)

// Each session epoch lists again: the `current` flags of another token's list are not ours.
watch([currentUser, sessionEpoch], ([user], before) => {
  if (user && (!before || !listed.value)) void load()
}, { immediate: true })

// The page header's refresh reads every list again.
watch(() => props.refreshRevision, () => {
  if (!currentUser.value) return
  void load()
  void remote.load()
})

interface Row {
  session: UserSession
  node: ListNode
}

// The names the portal gives its own sign-ins repeat the kind above them.
const OWN_LABELS = ['Portal sign-in', 'Portal chat']
const ownLabel = (session: UserSession) => (session.label && !OWN_LABELS.includes(session.label) ? session.label : '')

const rowKey = (row: Row) => `${row.node.nodeId}/${row.session.session_id}`

// This browser first, then the newest.
const sorted = computed<Row[]>(() =>
  [...sessions.value.map((session) => ({ session, node: here.value })), ...remote.rows.value.map((row) => ({ session: row.item, node: row.node }))].sort(
    (a, b) => Number(b.session.current) - Number(a.session.current) || b.session.created_at.localeCompare(a.session.created_at),
  ),
)
// Two sign-ins of the same app on the same node differ only in their time and ID, so both are shown.
const kindKey = (row: Row) => [row.session.kind, ownLabel(row.session), row.node.nodeId].join()
const alike = (row: Row) => !row.session.current && sorted.value.filter((other) => !other.session.current && kindKey(other) === kindKey(row)).length > 1
const page = ref(1)
const pageSize = ref(10)
const rows = computed(() => sorted.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
watch(() => sorted.value.length, (count) => {
  if ((page.value - 1) * pageSize.value >= count) page.value = 1
})

function expired(session: UserSession): boolean {
  return new Date(session.expires_at).getTime() <= Date.now()
}

const busy = (row: Row) => (row.node.local ? busyIds.value.includes(row.session.session_id) : remoteBusy.value.includes(rowKey(row)))

/** Revokes on the node that made the session; answers whether it was this browser's and whether it failed. */
async function revokeRow(row: Row): Promise<{ current: boolean; failed: string | null }> {
  if (row.node.local) {
    const current = await revoke(row.session.session_id)
    return { current, failed: error.value }
  }
  const key = rowKey(row)
  remoteBusy.value = [...remoteBusy.value, key]
  remoteError.value = null
  let failed: string | null = null
  try {
    await revokeSession(row.session.session_id, row.node.client)
  } catch (cause) {
    failed = `${row.node.label}: ${apiErrorMessage(cause)}`
    remoteError.value = failed
  } finally {
    remoteBusy.value = remoteBusy.value.filter((entry) => entry !== key)
    await remote.reload(row.node.nodeId)
  }
  return { current: false, failed }
}

// The other sign-ins that still work; "Sign out all others" revokes each of them on its node in turn.
const others = computed(() => sorted.value.filter((row) => !row.session.current && !row.session.revoked && !expired(row.session)))
const confirmingOthers = ref(false)
async function signOutOthers() {
  confirmingOthers.value = false
  const epoch = sessionEpoch.value
  const rows = others.value
  let done = 0
  let failed: string | null = null
  for (const row of rows) {
    if (epoch !== sessionEpoch.value || !listed.value) return
    const result = await revokeRow(row)
    if (result.failed) failed = result.failed
    else done++
  }
  // One sentence for a partial run, so a sign-in that did end is not read as unchanged.
  if (failed) remoteError.value = `Signed out ${done} of ${rows.length} other sign-ins. ${failed}`
}

async function confirmRevoke(row: Row) {
  confirming.value = ''
  const { current } = await revokeRow(row)
  if (current) await signOut()
}

function tryAgain() {
  remoteError.value = null
  void remote.load()
}
</script>

<template>
  <section aria-labelledby="sign-ins-heading">
    <SectionHeading id="sign-ins-heading" title="Sign-ins" :icon="LogIn" :level="3">
      <template #actions>
        <template v-if="others.length">
          <template v-if="confirmingOthers">
            <span class="text-xs text-muted-foreground">Sign out {{ others.length }} other {{ others.length === 1 ? 'sign-in' : 'sign-ins' }}?</span>
            <Button variant="outline" size="sm" class="text-destructive hover:text-destructive" :disabled="!listed || loading" @click="signOutOthers">Sign out</Button>
            <Button variant="ghost" size="sm" @click="confirmingOthers = false">Cancel</Button>
          </template>
          <Button v-else variant="outline" size="sm" :disabled="!listed || loading" @click="confirmingOthers = true">Sign out all others</Button>
        </template>
      </template>
    </SectionHeading>
    <div class="surface overflow-hidden">

    <p v-if="!currentUser" class="px-5 py-6 text-xs text-muted-foreground">Sign in to view sessions</p>
    <template v-else>
      <RefusalNote v-if="error || remoteError" :message="(error || remoteError)!" class="mx-5 mt-4" />
      <Notice v-if="remote.failed.value.length" tone="warning" class="mx-5 mt-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>{{ joinNames(remote.failed.value.map((node) => node.label)) }} did not answer. Your sign-ins there are unknown.</span>
          <Button variant="outline" size="sm" @click="tryAgain"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
        </div>
      </Notice>
      <ListSkeleton v-if="!rows.length && (loading || !remote.loaded.value)" bare :rows="2" label="Loading sign-ins" />
      <EmptyState v-else-if="!rows.length" compact bare :icon="LogIn" :title="remote.failed.value.length ? 'No sign-ins on the nodes that answered' : 'No sign-ins'" />
      <div v-else class="relative min-w-0 overflow-x-auto">
        <table class="data-table sm:min-w-max">
          <thead class="max-sm:hidden">
            <tr>
              <th class="px-5!">App</th>
              <th class="px-5!">Node</th>
              <th class="px-5!">Signed in</th>
              <th class="px-5!">Expires</th>
              <th class="px-5!"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="rowKey(row)">
              <td class="px-5! text-sm text-foreground" :title="[row.session.label, row.session.session_id].filter(Boolean).join(', ')">
                <span class="flex items-center gap-3">
                  <IconTile :icon="LogIn" size="sm" />
                  <span class="min-w-0">
                    <span class="font-medium">{{ SESSION_KIND_LABELS[row.session.kind] }}</span>
                    <span v-if="row.session.current" class="ml-1.5 text-muted-foreground">(this browser)</span>
                    <span v-if="ownLabel(row.session)" class="block text-[13px] text-muted-foreground">{{ ownLabel(row.session) }}</span>
                    <span v-if="alike(row)" class="block font-mono text-xs text-muted-foreground">ID ending {{ row.session.session_id.slice(-6) }}</span>
                    <span class="flex flex-col type-secondary sm:hidden"><span>Node: {{ row.node.label }}</span><span :class="row.session.revoked || expired(row.session) ? 'text-destructive' : ''">{{ row.session.revoked ? 'Revoked' : `${expired(row.session) ? 'Expired' : 'Expires'} ${relativeTime(row.session.expires_at)}` }}</span><span>Signed in {{ formatDateTime(row.session.created_at) }}</span></span>
                  </span>
                </span>
              </td>
              <td class="max-sm:hidden px-5! text-[13px] text-muted-foreground" :title="row.node.title">{{ row.node.label }}</td>
              <td class="max-sm:hidden px-5! text-[13px] text-muted-foreground" :title="relativeTime(row.session.created_at)">
                {{ formatDateTime(row.session.created_at) }}
              </td>
              <td
                class="px-5! text-[13px] max-sm:hidden"
                :class="row.session.revoked || expired(row.session) ? 'text-destructive' : 'text-muted-foreground'"
                :title="formatDateTime(row.session.expires_at)"
              >
                {{ row.session.revoked ? 'Revoked' : expired(row.session) ? `Expired ${relativeTime(row.session.expires_at)}` : relativeTime(row.session.expires_at) }}
              </td>
              <td class="px-5! text-right">
                <!-- This browser signs out from the account menu, not by revoking its own row. -->
                <template v-if="!row.session.revoked && !row.session.current">
                  <div v-if="confirming === rowKey(row)" class="flex items-center justify-end gap-2">
                    <span class="text-xs text-muted-foreground">Revoke sign-in</span>
                    <Button
                      variant="destructive"
                      size="sm"
                      :disabled="busy(row)"
                      @click="confirmRevoke(row)"
                    >Revoke</Button>
                    <Button variant="ghost" size="sm" @click="confirming = ''">Cancel</Button>
                  </div>
                  <Button v-else variant="outline" size="sm" @click="confirming = rowKey(row)">Revoke</Button>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <ListPager v-if="sorted.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="sorted.length" class="border-t border-border-subtle" />
    </template>
    </div>
  </section>
</template>
