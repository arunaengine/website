<script setup lang="ts">
// Repository connectors of one group: Invenio or Zenodo and OAI-PMH endpoints.
import Button from '@/components/ui/Button.vue'
import SectionRow from '@/components/settings/SectionRow.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ActionMenu, { type MenuAction } from '@/components/plugins/ActionMenu.vue'
import MiddleText from '@/components/groups/MiddleText.vue'
import RepositoryDialog from '@/components/groups/RepositoryDialog.vue'
import { computed, ref, watch } from 'vue'
import { BookMarked, Pencil, Plus, Trash2 } from '@lucide/vue'
import { isUnsupportedEndpoint, useAruna } from '@/composables/useAruna'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { errorMessage, relativeTime } from '@/lib/utils'
import { ApiError, deleteRepositoryConnector, listRepositoryConnectors, type RepositoryConnector } from '@/lib/api'

/** `revision`: the refresh in the page header reads the list again. */
const props = defineProps<{ groupId: string; canWrite: boolean; revision?: number }>()

const { apiBaseUrl, authToken, sessionEpoch } = useAruna()
const { writesDisabled } = useConnectivity()

function client() {
  return { baseUrl: apiBaseUrl.value, token: authToken.value }
}

const connectors = ref<RepositoryConnector[] | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
const hidden = ref(false)
const unsupported = ref(false)
const dialogOpen = ref(false)
const editing = ref<RepositoryConnector | null>(null)
const confirmingId = ref<string | null>(null)
// The repository whose deletion is on its way, and the request that owns that wait.
const deleting = ref<string | null>(null)
let deleteRun = 0
const deleteError = ref<string | null>(null)

// Only the latest load for the current group and session writes state.
let loadSeq = 0
async function load() {
  const seq = ++loadSeq
  const epoch = sessionEpoch.value
  const current = () => seq === loadSeq && epoch === sessionEpoch.value
  loading.value = true
  loadError.value = null
  try {
    const list = await listRepositoryConnectors(props.groupId, client())
    if (current()) connectors.value = list
  } catch (err) {
    if (!current()) return
    connectors.value = null
    if (err instanceof ApiError && err.status === 403) hidden.value = true
    else if (isUnsupportedEndpoint(err)) unsupported.value = true
    else loadError.value = errorMessage(err)
  } finally {
    if (current()) loading.value = false
  }
}

watch(
  [() => props.groupId, sessionEpoch],
  () => {
    connectors.value = null
    hidden.value = false
    unsupported.value = false
    confirmingId.value = null
    deleteError.value = null
    deleting.value = null
    deleteRun++
    void load()
  },
  { immediate: true },
)
watch(() => props.revision, () => void load())

function openCreate() {
  editing.value = null
  dialogOpen.value = true
}

function openEdit(connector: RepositoryConnector) {
  editing.value = connector
  dialogOpen.value = true
}

async function confirmDelete(connector: RepositoryConnector) {
  if (deleting.value) return
  const id = connector.connector_id
  const run = ++deleteRun
  const current = () => run === deleteRun
  deleteError.value = null
  deleting.value = id
  try {
    await deleteRepositoryConnector(props.groupId, id, client())
    if (!current()) return
    confirmingId.value = null
    await load()
  } catch (err) {
    if (current()) deleteError.value = errorMessage(err)
  } finally {
    if (current()) deleting.value = null
  }
}

// Offline nothing can be changed, so the menu goes.
const actions = computed<MenuAction[][]>(() => [writesDisabled.value ? [] : [{ key: 'edit', label: 'Edit', icon: Pencil }, { key: 'delete', label: 'Delete', icon: Trash2, danger: true }]])
</script>

<template>
  <SectionRow v-if="!unsupported && !hidden && !loadError && connectors && !connectors.length" title="Repositories" :icon="BookMarked" info="Places such as Zenodo to import published records from and to publish datasets to.">
    <template v-if="canWrite" #actions>
      <Button variant="outline" size="sm" :disabled="writesDisabled" :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined" @click="openCreate"><Plus class="h-3.5 w-3.5" /> Add repository</Button>
    </template>
  </SectionRow>
  <section v-else-if="!unsupported">
    <SectionHeading title="Repositories" :icon="BookMarked" info="Places such as Zenodo to import published records from and to publish datasets to.">
      <template v-if="canWrite && connectors && !hidden" #actions>
        <Button variant="outline" size="sm" :disabled="writesDisabled" :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined" @click="openCreate">
          <Plus class="h-3.5 w-3.5" /> Add repository
        </Button>
      </template>
    </SectionHeading>
    <p v-if="hidden" class="text-xs text-muted-foreground">
      Repositories are only visible with read access to the group's metadata.
    </p>
    <Skeleton v-else-if="loading && !connectors" class="h-12" />
    <ErrorPanel v-else-if="loadError" :message="loadError" @retry="load" />
    <template v-else-if="connectors">
      <ul class="surface divide-y divide-border-subtle overflow-hidden">
        <li
          v-for="connector in connectors"
          :key="connector.connector_id"
          class="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3 hover:bg-muted/40"
        >
          <IconTile :icon="BookMarked" size="sm" />
          <div class="min-w-0 flex-1 basis-52">
            <p class="text-sm font-medium text-foreground">{{ connector.name }}</p>
            <p class="flex min-w-0 flex-wrap gap-x-4 type-secondary">
              <span>{{ connector.kind === 'invenio' ? 'Invenio' : 'OAI-PMH' }}</span>
              <MiddleText :text="connector.endpoint" class="font-mono text-xs leading-[18px]" />
              <span v-if="connector.community">{{ connector.community }}</span>
              <span v-if="connector.has_secret_config" title="A stored read token; write-only, never displayed">With a read token</span>
              <span>Updated {{ relativeTime(connector.updated_at) }}</span>
            </p>
          </div>
          <template v-if="canWrite">
            <template v-if="confirmingId === connector.connector_id">
              <span class="text-xs text-foreground">Delete this repository? It cannot be deleted while dataset links still use it.</span>
              <Button
                variant="destructive"
                size="sm"
                :disabled="deleting !== null"
                :aria-busy="deleting === connector.connector_id"
                @click="confirmDelete(connector)"
              >
                <Spinner v-if="deleting === connector.connector_id" label="Deleting the repository" class="text-current" /> Delete
              </Button>
              <Button variant="ghost" size="sm" :disabled="deleting !== null" @click="confirmingId = null">Cancel</Button>
            </template>
            <template v-else>
              <ActionMenu v-if="actions[0]?.length" :name="connector.name" :groups="actions" @pick="(key) => (key === 'edit' ? openEdit(connector) : ((confirmingId = connector.connector_id), (deleteError = null)))" />
            </template>
          </template>
        </li>
      </ul>
      <p v-if="deleteError" class="mt-2 text-xs text-destructive">{{ deleteError }}</p>
    </template>
  </section>
  <RepositoryDialog v-model:open="dialogOpen" :group-id="props.groupId" :connector="editing" @saved="load" />
</template>
