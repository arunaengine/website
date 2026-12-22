<script setup lang="ts">
// Every S3 access key of this account in one table: the long-lived keys and the temporary S3 sessions.
// Each node lists and revokes only the keys it made, so every node is asked; a node that does not list
// sessions yet (404/405) shows keys only.
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import CreateCredentialDialog from '@/components/data/CreateCredentialDialog.vue'
import { joinNames, useListNodes, useNodeLists, type ListNode } from '@/components/settings/nodeLists'
import { isUnsupportedEndpoint, useAruna } from '@/composables/useAruna'
import {
  apiErrorMessage,
  listS3Sessions,
  revokeS3Session,
  type ApiClientOptions,
  type S3CredentialSummary,
  type S3SessionSummary,
} from '@/lib/api'
import { listDeviceCredentials, revokeDeviceCredential } from '@/lib/deviceApi'
import { relativeTime, truncateMiddle } from '@/lib/utils'
import { keyNames } from '@/lib/keyNames'
import { RouterLink } from 'vue-router'
import { Ban, Eye, EyeOff, KeyRound, Plus, RotateCw } from '@lucide/vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'

/** `keys`: also list and create the long-lived keys (the desktop lists them elsewhere). */
const props = withDefaults(defineProps<{ keys?: boolean; refreshRevision?: number }>(), { keys: true, refreshRevision: 0 })

const { apiBaseUrl, authToken, currentUser, myGroups, discoverableGroups, credentials, revokeS3Credential } = useAruna()

const sessions = ref<S3SessionSummary[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const unsupported = ref(false)
const busyIds = ref<string[]>([])
// The first steps link here with `create=key` to open the dialog at once.
const createOpen = ref(props.keys && useRoute()?.query.create === 'key')

function client() {
  return { baseUrl: apiBaseUrl.value, token: authToken.value }
}

// The keys and sessions of every other node; the connected node's come from the lists above.
const listNodes = useListNodes()
const here = computed(() => listNodes.value.find((node) => node.local)!)
interface NodeKeys {
  keys: S3CredentialSummary[]
  sessions: S3SessionSummary[]
}
async function readNode(target: ApiClientOptions): Promise<NodeKeys[]> {
  const sessionList = listS3Sessions(target).then((answer) => answer.sessions ?? [], (cause) => {
    if (isUnsupportedEndpoint(cause)) return []
    throw cause
  })
  const [keys, sessions] = await Promise.all([listDeviceCredentials({ baseUrl: target.baseUrl ?? '', token: target.token }), sessionList])
  return [{ keys: props.keys ? keys : [], sessions }]
}
const remote = useNodeLists(listNodes, readNode)

async function load() {
  if (!authToken.value) return
  loading.value = true
  error.value = null
  try {
    sessions.value = (await listS3Sessions(client())).sessions ?? []
  } catch (cause) {
    if (isUnsupportedEndpoint(cause)) unsupported.value = true
    else error.value = apiErrorMessage(cause)
  } finally {
    loading.value = false
  }
}

let loadedOnce = false
watch(currentUser, (user) => {
  if (!user || loadedOnce) return
  loadedOnce = true
  void load()
}, { immediate: true })

// The page header's refresh reads every list again; a key made in the dialog shows at once.
watch(() => props.refreshRevision, () => {
  if (!currentUser.value) return
  void load()
  void remote.load()
})

const groupNames = computed(() => {
  const names = new Map<string, string>()
  for (const group of [...myGroups.value, ...discoverableGroups.value]) names.set(group.id, group.name)
  return names
})
const groupName = (id: string) => groupNames.value.get(id) ?? id.slice(0, 8)

// Revoked and expired keys stay listed by the node; they show on request.
const showInactive = ref(false)
const keyList = computed(() => (props.keys ? credentials.value : []))
const inactiveCount = computed(() => keyList.value.filter((key) => key.status !== 'active').length + inactiveRemote.value)
const shownKeys = computed(() => (showInactive.value ? keyList.value : keyList.value.filter((key) => key.status === 'active')))

interface KeyRow {
  id: string
  group: string
  groupId: string
  kind: 'Key' | 'Temporary'
  expires: string | null
  status: string
  node: ListNode
}
const keyRow = (key: S3CredentialSummary, node: ListNode): KeyRow =>
  ({ id: key.access_key_id, group: groupName(key.group_id), groupId: key.group_id, kind: 'Key', expires: key.expires_at, status: key.status, node })
function sessionRow(session: S3SessionSummary, node: ListNode): KeyRow {
  const id = session.group_id ?? session.group?.id ?? ''
  const group = session.group_name ?? session.group?.name ?? groupName(id)
  return { id: session.access_key_id, group, groupId: id, kind: 'Temporary', expires: session.expires_at ?? null, status: 'active', node }
}
const remoteKeys = computed(() => remote.rows.value.flatMap(({ node, item }) => item.keys.map((key) => ({ key, node }))))
const inactiveRemote = computed(() => remoteKeys.value.filter(({ key }) => key.status !== 'active').length)
const allRows = computed<KeyRow[]>(() => [
  ...shownKeys.value.map((key) => keyRow(key, here.value)),
  ...sessions.value.map((session) => sessionRow(session, here.value)),
  ...remoteKeys.value.filter(({ key }) => showInactive.value || key.status === 'active').map(({ key, node }) => keyRow(key, node)),
  ...remote.rows.value.flatMap(({ node, item }) => item.sessions.map((session) => sessionRow(session, node))),
])
const page = ref(1)
const pageSize = ref(10)
const rows = computed(() => allRows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
// Names given to keys in this app; the node keeps none. Read again whenever the rows change.
const names = computed(() => {
  void allRows.value
  return keyNames()
})
watch(() => allRows.value.length, (count) => {
  if ((page.value - 1) * pageSize.value >= count) page.value = 1
})
const rowKey = (row: KeyRow) => `${row.node.nodeId}/${row.kind}/${row.id}`

const expired = (iso: string | null) => Boolean(iso) && new Date(iso!).getTime() <= Date.now()

// A long-lived key stops every tool that uses it, so its revoke asks first.
const confirming = ref<KeyRow | null>(null)
function askRevoke(row: KeyRow) {
  if (row.kind === 'Key') confirming.value = row
  else void revoke(row)
}
async function confirmRevoke() {
  const row = confirming.value
  if (!row) return
  await revoke(row)
  if (confirming.value === row && !error.value) confirming.value = null
}

// A key is revoked on the node that made it.
async function revoke(row: KeyRow) {
  const key = rowKey(row)
  busyIds.value = [...busyIds.value, key]
  error.value = null
  try {
    if (!row.node.local) {
      if (row.kind === 'Key') await revokeDeviceCredential(row.id, { baseUrl: row.node.client.baseUrl ?? '', token: row.node.client.token })
      else await revokeS3Session(row.id, row.node.client)
    } else if (row.kind === 'Key') await revokeS3Credential(row.id)
    else {
      await revokeS3Session(row.id, client())
      sessions.value = sessions.value.filter((entry) => entry.access_key_id !== row.id)
    }
  } catch (cause) {
    error.value = `${row.node.local ? '' : `${row.node.label}: `}${apiErrorMessage(cause)}`
  } finally {
    busyIds.value = busyIds.value.filter((entry) => entry !== key)
    if (!row.node.local) await remote.reload(row.node.nodeId)
  }
}
</script>

<template>
  <section v-if="keys || !unsupported" aria-labelledby="s3-keys-heading">
    <SectionHeading id="s3-keys-heading" :title="keys ? 'S3 access keys' : 'Temporary keys'" :icon="KeyRound" :level="3" :info="keys ? 'Keys for command-line tools. A secret is shown once.' : 'The portal makes these for itself while you work. They expire on their own.'">
      <template #actions>
        <Button v-if="inactiveCount" variant="outline" size="sm" @click="showInactive = !showInactive">
          <component :is="showInactive ? EyeOff : Eye" class="h-3.5 w-3.5" /> {{ showInactive ? 'Hide inactive' : `Show inactive (${inactiveCount})` }}
        </Button>
        <Button v-if="keys" variant="outline" size="sm" :disabled="!currentUser" @click="createOpen = true"><Plus class="h-3.5 w-3.5" /> Create key</Button>
      </template>
    </SectionHeading>
    <div class="surface overflow-hidden">

    <p v-if="!currentUser" class="px-5 py-6 text-xs text-muted-foreground">Sign in to see your keys.</p>
    <template v-else>
      <RefusalNote v-if="error" :message="error" class="mx-5 mt-4" />
      <Notice v-if="remote.failed.value.length" tone="warning" class="mx-5 mt-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>{{ joinNames(remote.failed.value.map((node) => node.label)) }} did not answer. Your keys there are unknown.</span>
          <Button variant="outline" size="sm" @click="remote.load()"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
        </div>
      </Notice>
      <div class="relative min-w-0 overflow-x-auto">
        <table class="data-table data-table-stack min-w-max">
          <thead>
            <tr>
              <th class="px-5 py-2 text-left font-semibold">Access key</th>
              <th class="px-5 py-2 text-left font-semibold">Group</th>
              <th class="px-5 py-2 text-left font-semibold">Node</th>
              <th class="px-5 py-2 text-left font-semibold">Kind</th>
              <th class="px-5 py-2 text-left font-semibold">Expires</th>
              <th class="px-5 py-2"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="rowKey(row)" class="border-t border-border-subtle">
              <td data-label="Access key" v-if="row.kind === 'Key' && names[row.id]" class="px-5 py-2.5 text-xs text-foreground" :title="row.id">
                {{ names[row.id] }}<span class="block font-mono text-muted-foreground">{{ truncateMiddle(row.id, 6, 4) }}</span>
              </td>
              <td data-label="Access key" v-else class="px-5 py-2.5 font-mono text-xs text-foreground">{{ row.id }}</td>
              <td data-label="Group" class="px-5 py-2.5 text-xs text-muted-foreground" :title="row.groupId">
                <RouterLink v-if="row.groupId" :to="{ name: 'group', params: { id: row.groupId } }" class="hover:text-foreground hover:underline">{{ row.group }}</RouterLink>
                <template v-else>{{ row.group }}</template>
              </td>
              <td data-label="Node" class="px-5 py-2.5 text-xs text-muted-foreground" :title="row.node.title">{{ row.node.label }}</td>
              <td data-label="Kind" class="px-5 py-2.5 text-xs text-muted-foreground">
                {{ row.kind }}
                <Badge state v-if="row.status !== 'active'" size="sm" :variant="row.status === 'revoked' ? 'destructive' : 'secondary'" class="ml-1.5">{{ row.status }}</Badge>
              </td>
              <td data-label="Expires" class="px-5 py-2.5 text-xs" :class="expired(row.expires) ? 'text-destructive' : 'text-muted-foreground'">
                {{ !row.expires ? '-' : expired(row.expires) ? `expired ${relativeTime(row.expires)}` : relativeTime(row.expires) }}
              </td>
              <td class="px-5 py-2.5 text-right">
                <Button
                  v-if="row.status === 'active'"
                  variant="ghost"
                  size="sm"
                  class="text-destructive hover:text-destructive"
                  :disabled="busyIds.includes(rowKey(row))"
                  @click="askRevoke(row)"
                ><Ban class="h-3.5 w-3.5" /> Revoke</Button>
              </td>
            </tr>
            <tr v-if="!rows.length">
              <td colspan="6" class="px-5 py-6 text-center text-xs text-muted-foreground">
                {{ loading || !remote.loaded.value ? 'Loading S3 access keys…' : remote.failed.value.length ? 'No keys listed by the nodes that answered.' : 'No keys yet' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <ListPager v-if="allRows.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="allRows.length" class="border-t border-border-subtle" />
    </template>
    </div>
    <CreateCredentialDialog v-if="keys" v-model:open="createOpen" />
    <ConfirmDialog
      :open="Boolean(confirming)"
      :title="`Revoke the key ${confirming ? truncateMiddle(confirming.id, 6, 4) : ''}`"
      description="Every tool that uses this key loses access at once. A revoked key cannot be used again."
      confirm-label="Revoke"
      :busy="Boolean(confirming && busyIds.includes(rowKey(confirming)))"
      :error="error"
      @update:open="(open: boolean) => { if (!open) confirming = null }"
      @confirm="confirmRevoke"
    />
  </section>
</template>
