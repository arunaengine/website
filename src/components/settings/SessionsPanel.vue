<script setup lang="ts">
// Every bearer this account holds, listed by the session it is bound to. A session lives on the
// node that made it, so each node lists and revokes its own. Revoking this browser's session ends the sign-in.
import { computed, ref, watch } from 'vue'
import { Ban, LogIn, RotateCw } from '@lucide/vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Button from '@/components/ui/Button.vue'
import ListPager from '@/components/ui/ListPager.vue'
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

const rowKey = (row: Row) => `${row.node.nodeId}/${row.session.session_id}`

// This browser first, then the newest.
const sorted = computed<Row[]>(() =>
  [...sessions.value.map((session) => ({ session, node: here.value })), ...remote.rows.value.map((row) => ({ session: row.item, node: row.node }))].sort(
    (a, b) => Number(b.session.current) - Number(a.session.current) || b.session.created_at.localeCompare(a.session.created_at),
  ),
)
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
    <SectionHeading id="sign-ins-heading" title="Sign-ins" :icon="LogIn" :level="3" info="Where your account is signed in. Revoke one to sign it out everywhere.">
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

    <p v-if="!currentUser" class="px-5 py-6 text-xs text-muted-foreground">Sign in to see where you are signed in.</p>
    <template v-else>
      <RefusalNote v-if="error || remoteError" :message="(error || remoteError)!" class="mx-5 mt-4" />
      <Notice v-if="remote.failed.value.length" tone="warning" class="mx-5 mt-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>{{ joinNames(remote.failed.value.map((node) => node.label)) }} did not answer. Your sign-ins there are unknown.</span>
          <Button variant="outline" size="sm" @click="tryAgain"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
        </div>
      </Notice>
      <div class="relative min-w-0 overflow-x-auto">
        <table class="data-table data-table-stack min-w-max">
          <thead>
            <tr>
              <th class="px-5 py-2 text-left font-semibold">Where</th>
              <th class="px-5 py-2 text-left font-semibold">Node</th>
              <th class="px-5 py-2 text-left font-semibold">Signed in</th>
              <th class="px-5 py-2 text-left font-semibold">Expires</th>
              <th class="px-5 py-2"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="rowKey(row)" class="border-t border-border-subtle">
              <td data-label="Where" class="px-5 py-2.5 text-[12px] text-foreground" :title="[row.session.label, row.session.session_id].filter(Boolean).join(', ')">
                {{ SESSION_KIND_LABELS[row.session.kind] }}
                <span v-if="row.session.current" class="ml-1.5 text-muted-foreground">(this browser)</span>
                <span v-if="row.session.label" class="block text-xs text-muted-foreground">{{ row.session.label }}</span>
              </td>
              <td data-label="Node" class="px-5 py-2.5 text-xs text-muted-foreground" :title="row.node.title">{{ row.node.label }}</td>
              <td data-label="Signed in" class="px-5 py-2.5 text-xs text-muted-foreground" :title="formatDateTime(row.session.created_at)">
                {{ relativeTime(row.session.created_at) }}
              </td>
              <td data-label="Expires"
                class="px-5 py-2.5 text-xs"
                :class="row.session.revoked || expired(row.session) ? 'text-destructive' : 'text-muted-foreground'"
                :title="formatDateTime(row.session.expires_at)"
              >
                {{ row.session.revoked ? 'revoked' : expired(row.session) ? `expired ${relativeTime(row.session.expires_at)}` : relativeTime(row.session.expires_at) }}
              </td>
              <td class="px-5 py-2.5 text-right">
                <!-- This browser signs out from the account menu, not by revoking its own row. -->
                <template v-if="!row.session.revoked && !row.session.current">
                  <div v-if="confirming === rowKey(row)" class="flex items-center justify-end gap-2">
                    <span class="text-xs text-muted-foreground">Revoke this sign-in?</span>
                    <Button
                      variant="outline"
                      size="sm"
                      class="text-destructive hover:text-destructive"
                      :disabled="busy(row)"
                      @click="confirmRevoke(row)"
                    ><Ban class="h-3.5 w-3.5" /> Revoke</Button>
                    <Button variant="ghost" size="sm" @click="confirming = ''">Cancel</Button>
                  </div>
                  <Button
                    v-else
                    variant="outline"
                    size="sm"
                    class="text-destructive hover:text-destructive"
                    @click="confirming = rowKey(row)"
                  ><Ban class="h-3.5 w-3.5" /> Revoke</Button>
                </template>
              </td>
            </tr>
            <tr v-if="!rows.length">
              <td colspan="5" class="px-5 py-6 text-center text-xs text-muted-foreground">
                {{ loading || !remote.loaded.value ? 'Loading sign-ins…' : remote.failed.value.length ? 'No sign-ins listed by the nodes that answered.' : 'No sign-ins listed.' }}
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
