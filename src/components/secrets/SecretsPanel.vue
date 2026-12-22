<script setup lang="ts">
// The named secrets of one scope: search, page, create, edit, rotate and delete. A readable user
// secret can be shown for 30 seconds; the shown values are wiped then, on hide, on unmount, on
// sign-out and when `wipeKey` changes.
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { Ellipsis, Key, Plus } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionBar from '@/components/settings/SectionBar.vue'
import SectionRow from '@/components/settings/SectionRow.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import SecretDialog from './SecretDialog.vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { emitPortalEvent, onPortalEvent } from '@/composables/usePortalEvents'
import { ApiError, apiErrorMessage } from '@/lib/api/client'
import { deleteSecret, listSecrets, readUserSecretValue, type SecretScope, type SecretView } from '@/lib/api/secrets'
import { kindLabel, type SecretDialogMode } from '@/lib/secretRules'
import { formatDateTime, relativeTime } from '@/lib/utils'

const props = withDefaults(defineProps<{
  scope: SecretScope
  groupId?: string
  canWrite?: boolean
  /** A change reads the list again. */
  revision?: number
  /** A change wipes shown values, such as a vault lock. */
  wipeKey?: number
  title?: string
  /** The node that keeps them, where the title does not name it. */
  place?: string
  /** A section further down the page, so its button is not the blue one. */
  secondary?: boolean
  readableDefault?: boolean
}>(), { groupId: '', canWrite: false, revision: 0, wipeKey: 0, title: '', place: '', secondary: false, readableDefault: false })

/** How long read-back values stay on screen. */
const SHOW_MS = 30_000
const REFUSED: Record<SecretScope, string> = {
  user: 'This node does not keep your secrets. Use a realm node, not a device.',
  group: 'Only admins of the group see its secrets.',
  realm: 'Only realm admins see the realm secrets.',
  node: 'Only realm admins see the secrets of this node.',
}

// Two scopes share the Admin page, so each button says to screen readers whose secret it makes.
const NEW: Record<SecretScope, string | undefined> = { user: undefined, group: undefined, realm: 'New secret of the realm', node: 'New secret of the node' }

const rows = ref<SecretView[]>([])
const state = ref<'loading' | 'ready' | 'error' | 'refused' | 'absent'>('loading')
const error = ref('')
const search = ref('')
const page = ref(1)
const pageSize = ref(10)

let generation = 0
async function load() {
  const run = ++generation
  if (!rows.value.length) state.value = 'loading'
  try {
    const client = await nodeClientReady(null, sessionEpoch.value)
    const found = await listSecrets(props.scope, client, props.groupId)
    if (run !== generation) return
    rows.value = found.sort((a, b) => a.name.localeCompare(b.name))
    state.value = 'ready'
  } catch (cause) {
    if (run !== generation) return
    rows.value = []
    const status = cause instanceof ApiError ? cause.status : 0
    state.value = status === 403 ? 'refused' : status === 404 || status === 405 ? 'absent' : 'error'
    error.value = apiErrorMessage(cause)
  }
}

watch(() => [props.scope, props.groupId, props.revision, sessionEpoch.value], () => void load(), { immediate: true })
// A secret saved or deleted in another dialog, view or tab of this scope reads the list again.
onPortalEvent('secrets', (_topics, detail) => {
  const scope = detail?.scope
  if (scope !== undefined && (scope !== props.scope || (scope === 'group' && detail?.groupId !== props.groupId))) return
  void load()
})

const filtered = computed(() => {
  const needle = search.value.trim().toLowerCase()
  if (!needle) return rows.value
  return rows.value.filter((row) => row.name.includes(needle) || row.description.toLowerCase().includes(needle) || row.kind.includes(needle))
})
watch(search, () => (page.value = 1))
const searchable = computed(() => rows.value.length > 10 || Boolean(search.value))
const shown = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

// ── Read-back ────────────────────────────────────────────────────────────────

const revealed = shallowRef<{ name: string; fields: Record<string, string> } | null>(null)
const revealing = ref<string | null>(null)
const revealError = ref<{ name: string; text: string } | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined

function hide() {
  clearTimeout(timer)
  timer = undefined
  revealed.value = null
  revealing.value = null
}

const canReveal = (row: SecretView) => props.scope === 'user' && row.readable && !row.incomplete

function readBackText(cause: unknown): string {
  if (cause instanceof ApiError && cause.status === 503) return 'No management node answered, or the read could not be audited. Try again later.'
  if (cause instanceof ApiError && cause.status === 403) return 'This node cannot open secret values.'
  return apiErrorMessage(cause)
}

async function reveal(row: SecretView) {
  hide()
  const epoch = sessionEpoch.value
  revealing.value = row.name
  revealError.value = null
  try {
    const value = await readUserSecretValue(row.name, await nodeClientReady(null, epoch))
    if (revealing.value !== row.name || epoch !== sessionEpoch.value) return
    revealed.value = { name: row.name, fields: value.fields }
    timer = setTimeout(hide, SHOW_MS)
  } catch (cause) {
    if (revealing.value === row.name) revealError.value = { name: row.name, text: readBackText(cause) }
  } finally {
    if (revealing.value === row.name) revealing.value = null
  }
}

watch(() => [sessionEpoch.value, props.wipeKey], hide)
onBeforeUnmount(hide)

// A section below others stands as one row while it has no secret; the group gives secrets a whole tab.
const asRow = computed(() => state.value === 'ready' && !rows.value.length && Boolean(props.title) && props.scope !== 'group')

// ── Changes ──────────────────────────────────────────────────────────────────

const dialogOpen = ref(false)
const dialogMode = ref<SecretDialogMode>('create')
const dialogSecret = ref<SecretView | null>(null)

function openDialog(mode: SecretDialogMode, secret: SecretView | null = null) {
  dialogMode.value = mode
  dialogSecret.value = secret
  dialogOpen.value = true
}

const deleting = ref<SecretView | null>(null)
const deleteBusy = ref(false)
const deleteError = ref<string | null>(null)
const deleteOpen = computed({
  get: () => deleting.value !== null,
  set: (open: boolean) => {
    if (!open) deleting.value = null
  },
})

function askDelete(row: SecretView) {
  deleteError.value = null
  deleting.value = row
}

async function confirmDelete() {
  const row = deleting.value
  if (!row) return
  deleteBusy.value = true
  deleteError.value = null
  try {
    await deleteSecret(props.scope, row.name, row.revision, await nodeClientReady(null, sessionEpoch.value), props.groupId)
    if (revealed.value?.name === row.name) hide()
    deleting.value = null
    emitPortalEvent('secrets', { scope: props.scope, groupId: props.groupId })
  } catch (cause) {
    deleteError.value = cause instanceof ApiError && cause.status === 412 ? 'The secret changed since the list was read. Refresh and try again.' : apiErrorMessage(cause)
  } finally {
    deleteBusy.value = false
  }
}
</script>

<template>
  <SectionRow v-if="asRow" :title="title" :note="place ? `None on ${place}` : 'None'" :icon="Key">
    <template v-if="canWrite" #actions>
      <Button size="sm" :variant="secondary ? 'outline' : 'default'" data-new-secret :aria-label="NEW[scope]" @click="openDialog('create')"><Plus class="size-3.5" /> New secret</Button>
    </template>
  </SectionRow>
  <section v-else :aria-label="title || 'Secrets'">
    <SectionHeading v-if="title" :title="title" :count="place ? `on ${place}` : undefined" :icon="Key" :level="3">
      <!-- A tab without a secret has its button in the middle, under the empty label. -->
      <template v-if="canWrite && (rows.length || state === 'loading')" #actions>
        <Button size="sm" :variant="secondary ? 'outline' : 'default'" data-new-secret :aria-label="NEW[scope]" @click="openDialog('create')"><Plus class="size-3.5" /> New secret</Button>
      </template>
    </SectionHeading>
    <div class="surface overflow-hidden">
      <!-- A tab of its own names the secrets already, so its button stands with the tabs. -->
      <SectionBar v-if="state === 'ready' && (!title || searchable)" name="secrets">
        <template v-if="searchable" #default><Input v-model="search" class="h-8 w-full sm:w-72" placeholder="Find a secret" aria-label="Find a secret" /></template>
        <template v-if="!title && canWrite && rows.length" #actions><Button size="sm" data-new-secret @click="openDialog('create')"><Plus class="size-3.5" /> New secret</Button></template>
      </SectionBar>

      <div v-if="state === 'loading'" class="px-5 py-6"><Spinner label="Reading secrets" show-label /></div>
      <div v-else-if="state === 'refused'" class="px-5 py-4"><Notice tone="info" data-refused>{{ REFUSED[scope] }}</Notice></div>
      <div v-else-if="state === 'absent'" class="px-5 py-4"><Notice tone="info" data-absent>This node does not keep secrets here.</Notice></div>
      <div v-else-if="state === 'error'" class="px-5 py-4"><Notice tone="error" data-error>The secrets could not be read: {{ error }}</Notice></div>
      <!-- The group page gives secrets a tab of their own, the other places a section. -->
      <EmptyState v-else-if="!rows.length" :icon="Key" :compact="scope !== 'group'" bare title="No secrets">
        <Button v-if="canWrite" size="sm" :variant="scope === 'group' ? 'default' : 'outline'" data-new-secret @click="openDialog('create')"><Plus class="size-3.5" /> New secret</Button>
      </EmptyState>
      <p v-else-if="!filtered.length" class="px-5 py-6 text-xs text-muted-foreground">No secret matches.</p>

      <table v-if="state === 'ready' && filtered.length" class="data-table data-table-tall data-table-stack">
        <thead>
          <tr>
            <th scope="col" class="pl-5!">Name</th>
            <th scope="col">Type</th>
            <th scope="col">Fields</th>
            <th scope="col">Updated</th>
            <th scope="col"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody v-for="row in shown" :key="row.name" class="border-b border-border-subtle last:border-b-0" :data-secret="row.name">
          <tr class="max-sm:relative">
            <td class="pl-5! sm:w-2/5">
              <div class="flex items-center gap-3 max-sm:pr-8">
                <IconTile :icon="Key" size="sm" class="max-sm:self-start" />
                <div class="min-w-0">
                  <p class="flex flex-wrap items-center gap-x-3"><span class="break-all font-mono text-[13px] text-foreground">{{ row.name }}</span><Badge v-if="row.incomplete" state size="sm" variant="warn">Syncing</Badge></p>
                  <p v-if="row.description" class="type-secondary">{{ row.description }}</p>
                </div>
              </div>
            </td>
            <td data-label="Type" class="text-muted-foreground max-sm:pl-16!">{{ kindLabel(row.kind) }}<span v-if="scope === 'user' && row.readable" class="block type-secondary">Readable</span></td>
            <td data-label="Fields" class="break-words font-mono text-xs text-muted-foreground">{{ row.fields.join(', ') }}</td>
            <td data-label="Updated" class="tabular-nums text-muted-foreground max-sm:col-span-2 max-sm:pl-16! sm:whitespace-nowrap" :title="formatDateTime(row.updated_at_ms)">{{ relativeTime(new Date(row.updated_at_ms).toISOString()) }}</td>
            <td class="pr-3! max-sm:col-span-full! max-sm:pl-16!">
              <div class="flex items-center justify-end gap-1 max-sm:justify-start">
                <Button v-if="canReveal(row) && revealed?.name !== row.name" variant="outline" size="sm" :disabled="revealing === row.name" data-reveal @click="reveal(row)">
                  {{ revealing === row.name ? 'Reading' : 'Show value' }}
                </Button>
                <Button v-if="revealed?.name === row.name" variant="outline" size="sm" data-hide @click="hide">Hide</Button>
                <span v-if="canWrite" class="max-sm:absolute max-sm:right-3 max-sm:top-2">
                  <DropdownMenu>
                    <DropdownMenuTrigger as-child>
                      <Button variant="ghost" size="icon-sm" :aria-label="`Actions for ${row.name}`" :title="`Actions for ${row.name}`">
                        <Ellipsis class="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem v-if="!row.incomplete" data-rotate @click="openDialog('rotate', row)">New value</DropdownMenuItem>
                      <DropdownMenuItem v-if="!row.incomplete" data-edit @click="openDialog('edit', row)">Edit</DropdownMenuItem>
                      <DropdownMenuItem class="text-destructive focus:text-destructive" data-delete @click="askDelete(row)">Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              </div>
            </td>
          </tr>
          <tr v-if="revealError?.name === row.name || revealed?.name === row.name">
            <td colspan="5" class="px-5! pb-4! pt-0! max-sm:col-span-full!">
              <Notice v-if="revealError?.name === row.name" tone="error" data-reveal-error>{{ revealError.text }}</Notice>
              <dl v-if="revealed?.name === row.name" class="space-y-1 rounded-md border border-border bg-muted/40 px-3 py-2" data-revealed>
                <div v-for="(value, field) in revealed.fields" :key="field" class="flex items-center gap-2 text-xs">
                  <dt class="w-24 shrink-0 font-mono text-muted-foreground">{{ field }}</dt>
                  <dd class="min-w-0 flex-1 break-all font-mono text-foreground">{{ value }}</dd>
                  <CopyButton :value="value" :label="`Copy ${field}`" />
                </div>
                <p class="pt-1 text-xs text-muted-foreground">Hidden again after 30 seconds.</p>
              </dl>
            </td>
          </tr>
        </tbody>
      </table>
      <ListPager v-if="filtered.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" class="border-t border-border-subtle" />
    </div>
  </section>

  <SecretDialog v-model:open="dialogOpen" :scope="scope" :group-id="groupId" :mode="dialogMode" :secret="dialogSecret" :readable-default="readableDefault" @saved="load" />
  <ConfirmDialog
    v-model:open="deleteOpen"
    :title="`Delete ${deleting?.name ?? ''}`"
    description="Plugins and workflows that use it stop working until it is created again."
    confirm-label="Delete"
    :busy="deleteBusy"
    :error="deleteError"
    @confirm="confirmDelete"
  />
</template>
