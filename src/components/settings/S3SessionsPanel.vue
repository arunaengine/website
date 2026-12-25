<script setup lang="ts">
// Every S3 access key of this account in one table: the long-lived keys and the temporary S3 sessions.
// Each node lists and revokes only the keys it made, so every node is asked; a node that does not list
// sessions yet (404/405) shows keys only.
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListPager from '@/components/ui/ListPager.vue'
import KeyDetails from '@/components/settings/KeyDetails.vue'
import SectionRow from '@/components/settings/SectionRow.vue'
import ListSkeleton from '@/components/ui/ListSkeleton.vue'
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
import { Eye, EyeOff, KeyRound, Plus, RotateCw } from '@lucide/vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'

/** `keys`: also list and create the long-lived keys (the desktop lists them elsewhere). */
const props = withDefaults(defineProps<{ keys?: boolean; refreshRevision?: number }>(), { keys: true, refreshRevision: 0 })

const { apiBaseUrl, authToken, currentUser, myGroups, discoverableGroups, credentials, credentialsError, loadAuthenticated, revokeS3Credential } = useAruna()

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
const keysError = computed(() => (props.keys ? (credentialsError?.value ?? null) : null))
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
// On a phone the group and the node stand once above the keys that all share them.
const common = (of: (row: KeyRow) => string) => (new Set(allRows.value.map(of)).size === 1 ? of(allRows.value[0]!) : '')
const shared = computed(() => ({ group: common((row) => row.group), node: common((row) => row.node.label) }))
// Names given to keys in this app; the node keeps none. Read again whenever the rows change.
const names = computed(() => {
  void allRows.value
  return keyNames()
})
watch(() => allRows.value.length, (count) => {
  if ((page.value - 1) * pageSize.value >= count) page.value = 1
})
/** Every node answered and none has a key. */
const empty = computed(() => Boolean(currentUser.value) && (props.keys || !unsupported.value) && !error.value && !keysError.value && !loading.value && remote.loaded.value && !remote.failed.value.length && !allRows.value.length)
function retryKeys() {
  void loadAuthenticated().catch(() => undefined)
}
const keyName = (row: KeyRow) => (row.kind === 'Key' ? names.value[row.id] : undefined)
const rowKey = (row: KeyRow) => `${row.node.nodeId}/${row.kind}/${row.id}`

// On a phone the row names the key and its end; a tap on the key opens the rest.
const detailsOf = ref<KeyRow | null>(null)
const expired = (iso: string | null) => Boolean(iso) && new Date(iso!).getTime() <= Date.now()
function endOf(row: KeyRow): string {
  if (row.status === 'revoked') return 'Revoked'
  if (!row.expires) return 'Never expires'
  return `${expired(row.expires) ? 'Expired' : 'Expires'} ${relativeTime(row.expires)}`
}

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
  <!-- Without a key the section is one row; a node that did not answer keeps the card that says so. -->
  <SectionRow v-if="empty" id="s3-keys-heading" :title="keys ? 'S3 access keys' : 'Temporary keys'" :icon="KeyRound" :info="keys ? 'Keys for command-line tools. A secret is shown once.' : 'The portal creates temporary keys automatically.'">
    <template #actions>
      <Button v-if="inactiveCount" variant="outline" size="sm" @click="showInactive = !showInactive"><Eye class="h-3.5 w-3.5" /> Show inactive ({{ inactiveCount }})</Button>
      <Button v-if="keys" size="sm" @click="createOpen = true"><Plus class="h-3.5 w-3.5" /> New key</Button>
    </template>
  </SectionRow>
  <section v-else-if="keys || !unsupported" aria-labelledby="s3-keys-heading">
    <SectionHeading id="s3-keys-heading" :title="keys ? 'S3 access keys' : 'Temporary keys'" :icon="KeyRound" :level="3" :info="keys ? 'Keys for command-line tools. A secret is shown once.' : 'The portal creates temporary keys automatically.'">
      <template #actions>
        <Button v-if="inactiveCount" variant="outline" size="sm" @click="showInactive = !showInactive">
          <component :is="showInactive ? EyeOff : Eye" class="h-3.5 w-3.5" /> {{ showInactive ? 'Hide inactive' : `Show inactive (${inactiveCount})` }}
        </Button>
        <Button v-if="keys" size="sm" :disabled="!currentUser" @click="createOpen = true"><Plus class="h-3.5 w-3.5" /> New key</Button>
      </template>
    </SectionHeading>
    <div class="surface overflow-hidden">

    <p v-if="!currentUser" class="px-5 py-6 text-xs text-muted-foreground">Sign in to view keys</p>
    <template v-else>
      <RefusalNote v-if="error" :message="error" class="mx-5 mt-4" />
      <Notice v-if="keysError" tone="error" class="mx-5 mt-4" :class="rows.length || remote.failed.value.length ? '' : 'mb-4'">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>{{ here.label }}: {{ keysError }}</span>
          <Button variant="outline" size="sm" @click="retryKeys"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
        </div>
      </Notice>
      <Notice v-if="remote.failed.value.length" tone="warning" class="mx-5 mt-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>{{ joinNames(remote.failed.value.map((node) => node.label)) }} did not answer. Your keys there are unknown.</span>
          <Button variant="outline" size="sm" @click="remote.load()"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
        </div>
      </Notice>
      <ListSkeleton v-if="!rows.length && (loading || !remote.loaded.value)" bare :rows="2" label="Loading keys" />
      <EmptyState v-else-if="!rows.length && !keysError" compact bare :icon="KeyRound" :title="remote.failed.value.length ? 'No keys on the nodes that answered' : 'No keys'" />
      <div v-else-if="rows.length" class="relative min-w-0 overflow-x-auto">
        <p v-if="shared.group || shared.node" class="flex flex-wrap gap-x-3 border-b border-border-subtle px-5 py-2 type-secondary sm:hidden" data-shared-place>
          <span v-if="shared.group">Group: {{ shared.group }}</span><span v-if="shared.node">Node: {{ shared.node }}</span>
        </p>
        <table class="data-table sm:min-w-max">
          <thead class="max-sm:hidden">
            <tr>
              <th class="px-5!">Access key</th>
              <th class="px-5!">Group</th>
              <th class="px-5!">Node</th>
              <th class="px-5!">Kind</th>
              <th class="px-5!">Expires</th>
              <th class="px-5!"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="rowKey(row)">
              <td class="px-5! text-[13px] text-foreground" :title="row.id">
                <span class="flex items-center gap-3">
                  <IconTile :icon="KeyRound" size="sm" />
                  <span class="min-w-0">
                    <span class="max-sm:hidden">
                      <template v-if="row.kind === 'Key' && names[row.id]">{{ names[row.id] }}<span class="block font-mono text-muted-foreground">{{ truncateMiddle(row.id, 6, 4) }}</span></template>
                      <span v-else class="break-all font-mono">{{ row.id }}</span>
                    </span>
                    <button type="button" class="block max-w-full break-all text-left font-medium text-foreground hover:underline sm:hidden" :class="keyName(row) ? '' : 'font-mono text-xs leading-5'" :aria-label="`Details of ${keyName(row) ?? row.id}`" @click="detailsOf = row">{{ keyName(row) ?? row.id }}</button>
                    <span class="flex flex-wrap gap-x-3 type-secondary sm:hidden"><span>{{ row.kind }}</span><span :class="expired(row.expires) ? 'text-destructive' : ''">{{ endOf(row) }}</span></span>
                    <span class="flex flex-wrap gap-x-3 type-secondary empty:hidden sm:hidden"><span v-if="!shared.group">Group: {{ row.group }}</span><span v-if="!shared.node">Node: {{ row.node.label }}</span></span>
                  </span>
                </span>
              </td>
              <td class="max-sm:hidden px-5! text-[13px] text-muted-foreground" :title="row.groupId">
                <RouterLink v-if="row.groupId" :to="{ name: 'group', params: { id: row.groupId } }" class="hover:text-foreground hover:underline">{{ row.group }}</RouterLink>
                <template v-else>{{ row.group }}</template>
              </td>
              <td class="max-sm:hidden px-5! text-[13px] text-muted-foreground" :title="row.node.title">{{ row.node.label }}</td>
              <td class="max-sm:hidden px-5! text-[13px] text-muted-foreground">
                {{ row.kind }}
                <Badge state v-if="row.status !== 'active'" size="sm" :variant="row.status === 'revoked' ? 'destructive' : 'secondary'" class="ml-1.5">{{ row.status }}</Badge>
              </td>
              <td class="max-sm:hidden px-5! text-[13px]" :class="expired(row.expires) ? 'text-destructive' : 'text-muted-foreground'">
                {{ !row.expires ? 'Never' : expired(row.expires) ? `Expired ${relativeTime(row.expires)}` : relativeTime(row.expires) }}
              </td>
              <td class="px-5! text-right">
                <Button
                  v-if="row.status === 'active'"
                  variant="outline"
                  size="sm"
                  :disabled="busyIds.includes(rowKey(row))"
                  @click="askRevoke(row)"
                >Revoke</Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <ListPager v-if="allRows.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="allRows.length" class="border-t border-border-subtle" />
    </template>
    </div>
  </section>
  <!-- Outside both forms, so the secret of the first key stays on screen when the list appears. -->
  <CreateCredentialDialog v-if="keys" v-model:open="createOpen" />
  <KeyDetails v-if="detailsOf" open :entry="{ ...detailsOf, name: keyName(detailsOf), node: detailsOf.node.label }" @update:open="detailsOf = null" />
  <ConfirmDialog
    :open="Boolean(confirming)"
    :title="`Revoke the key ${confirming ? truncateMiddle(confirming.id, 6, 4) : ''}`"
    description="All tools using this key lose access immediately and permanently."
    confirm-label="Revoke"
    :busy="Boolean(confirming && busyIds.includes(rowKey(confirming)))"
    :error="error"
    @update:open="(open: boolean) => { if (!open) confirming = null }"
    @confirm="confirmRevoke"
  />
</template>
