<script setup lang="ts">
// The Workflows tab of Compute: the workflows of the active group, or every workflow the
// caller can read with the public ones of other groups, filtered by language and text. Write
// actions show only where the caller may write.
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import Input from '@/components/ui/Input.vue'
import ListShell from '@/components/ui/ListShell.vue'
import Notice from '@/components/ui/Notice.vue'
import Pagination from '@/components/ui/Pagination.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Select from '@/components/ui/Select.vue'
import Badge from '@/components/ui/Badge.vue'
import KindTile from '@/components/compute/KindTile.vue'
import WorkflowImportDialog from '@/components/compute/workflows/WorkflowImportDialog.vue'
import { activeGroupId } from '@/composables/useGroupSelection'
import { PAGE_SIZES } from '@/composables/useListPages'
import { useWorkflowCatalog, useWorkflowGroups, type WorkflowScope } from '@/composables/useWorkflowCatalog'
import { languageLabel, WORKFLOW_LANGUAGES, type WorkflowSummary } from '@/lib/api/workflows'
import { formatCount } from '@/lib/formatCount'
import { pageRange } from '@/lib/objectListing'
import { formatDateTime } from '@/lib/utils'
import { GitBranch, Plus, Upload } from '@lucide/vue'

const props = defineProps<{ refreshRevision?: number }>()

const route = useRoute()
const router = useRouter()
const groups = useWorkflowGroups()
const groupId = computed(() => activeGroupId.value ?? '')
const scope = ref<WorkflowScope>('group')
const language = ref('')
const text = ref('')
const catalog = useWorkflowCatalog({ groupId, scope, language, text })
watch(() => props.refreshRevision, () => void catalog.reload())

const canCreate = computed(() => groups.canWrite(groupId.value))
const canWrite = (workflow: WorkflowSummary) => workflow.can_write ?? groups.canWrite(workflow.group_id)
const groupName = (id: string) => groups.groups.value.find((group) => group.group_id === id)?.display_name ?? id

const SCOPES = [
  { value: 'group', label: 'This group' },
  { value: 'readable', label: 'With public' },
]
const LANGUAGES = [{ value: '', label: 'All languages' }, ...WORKFLOW_LANGUAGES.map((entry) => ({ value: entry.value, label: entry.label }))]
const SIZES = PAGE_SIZES.filter((size) => size <= 100).map((size) => ({ value: String(size), label: String(size) }))

const rangeText = computed(() => {
  const listed = catalog.items.value.length
  const first = (catalog.page.value - 1) * catalog.pageSize.value + 1
  const total = catalog.total.value
  if (total !== null && listed) return `${formatCount(first)}-${formatCount(first + listed - 1)} of ${formatCount(total)}`
  return pageRange(catalog.page.value, catalog.pageSize.value, listed, !catalog.hasNext.value)
})
const paged = computed(() => catalog.page.value > 1 || catalog.hasNext.value)

// ?import=1 opens the import dialog once, as the New menu asks.
const importing = ref(false)
watch(() => route.query.import, (asked) => {
  if (asked !== '1') return
  if (canCreate.value) importing.value = true
  const query = { ...route.query }
  delete query.import
  void router.replace({ query })
}, { immediate: true })

function imported() {
  importing.value = false
  void catalog.reload()
}

const deleting = ref<WorkflowSummary | null>(null)
async function confirmDelete() {
  const target = deleting.value
  if (!target) return
  await catalog.remove(target)
  if (!catalog.removeError.value) deleting.value = null
}
</script>

<template>
  <section>
    <SectionHeading title="Workflows" :icon="GitBranch" info="Workflows run tools in order. Build one visually or import Nextflow, Snakemake, CWL, WDL, Galaxy or Argo.">
      <template v-if="canCreate" #actions>
        <Button variant="outline" size="sm" @click="importing = true"><Upload class="h-3.5 w-3.5" /> Import</Button>
        <Button variant="outline" size="sm" @click="router.push({ name: 'workflow-new' })"><Plus class="h-3.5 w-3.5" /> New workflow</Button>
      </template>
    </SectionHeading>

    <div class="mb-3 flex flex-wrap items-center gap-2">
      <FilterChips v-model="scope" :options="SCOPES" aria-label="Which workflows" />
      <Select v-model="language" :options="LANGUAGES" aria-label="Language" class="h-8 w-44 text-xs" />
      <Input v-model="text" type="search" placeholder="Search workflows" aria-label="Search workflows" class="h-8 w-full max-w-xs text-xs" />
    </div>

    <Notice v-if="scope === 'group' && !groupId" tone="info" title="No group chosen">Choose a group to see its workflows.</Notice>
    <ListShell
      v-else
      :state="catalog.state.value"
      :error="catalog.error.value || 'The workflows could not be listed.'"
      :empty-title="text || language ? 'No workflows match' : 'No workflows yet'"
      :empty-description="canCreate ? 'Build one visually, or import one from Git or files.' : undefined"
      @retry="catalog.reload"
    >
      <template v-if="canCreate && !text && !language" #empty-actions>
        <Button variant="outline" size="sm" @click="router.push({ name: 'workflow-new' })"><Plus class="h-3.5 w-3.5" /> New workflow</Button>
      </template>
      <Notice v-if="catalog.error.value" tone="warning" class="m-3">{{ catalog.error.value }}</Notice>
      <div class="overflow-x-auto">
        <table class="data-table data-table-tall">
          <thead>
            <tr>
              <th class="hidden w-12 pl-5 pr-0 sm:table-cell"><span class="sr-only">Type</span></th>
              <th class="pl-5">Workflow</th>
              <th>Language</th>
              <th class="hidden md:table-cell">Group</th>
              <th class="hidden sm:table-cell">Version</th>
              <th class="hidden text-right lg:table-cell">Updated</th>
              <th class="text-right"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="workflow in catalog.items.value" :key="workflow.workflow_id">
              <td class="hidden w-12 pl-5 pr-0 sm:table-cell"><KindTile :icon="GitBranch" tone="aqua" label="Workflow" /></td>
              <td class="w-full max-w-0 pl-5">
                <RouterLink :to="{ name: 'workflow-detail', params: { workflowId: workflow.workflow_id } }" class="block truncate font-medium text-foreground hover:underline" :title="workflow.name">{{ workflow.name }}</RouterLink>
                <p v-if="workflow.description" class="mt-1 truncate text-xs text-muted-foreground" :title="workflow.description">{{ workflow.description }}</p>
              </td>
              <td class="whitespace-nowrap text-[13px]"><Badge variant="outline" size="sm">{{ languageLabel(workflow.language) }}</Badge></td>
              <td class="hidden whitespace-nowrap text-[13px] md:table-cell">
                {{ groupName(workflow.group_id) }}
                <Badge v-if="workflow.visibility === 'public'" variant="sky" size="sm" class="ml-1">Public</Badge>
              </td>
              <td class="hidden whitespace-nowrap font-mono text-xs sm:table-cell">{{ workflow.latest_version ?? '-' }}</td>
              <td class="hidden whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground lg:table-cell">
                {{ workflow.updated_at ? formatDateTime(workflow.updated_at) : '-' }}
              </td>
              <td class="whitespace-nowrap pr-4 text-right">
                <div class="inline-flex items-center gap-1.5">
                  <Button variant="outline" size="sm" as-child>
                    <RouterLink :to="{ name: 'workflow-launch', params: { workflowId: workflow.workflow_id } }">Run</RouterLink>
                  </Button>
                  <Button v-if="canWrite(workflow) && workflow.language === 'uwe'" variant="outline" size="sm" as-child>
                    <RouterLink :to="{ name: 'workflow-edit', params: { workflowId: workflow.workflow_id } }">Edit</RouterLink>
                  </Button>
                  <Button v-else variant="outline" size="sm" as-child>
                    <RouterLink :to="{ name: 'workflow-detail', params: { workflowId: workflow.workflow_id } }">View</RouterLink>
                  </Button>
                  <Button v-if="canWrite(workflow)" variant="ghost" size="sm" @click="deleting = workflow">Delete</Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <template #footer>
        <div class="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <span class="tabular-nums">{{ rangeText }}</span>
          <div v-if="paged" class="flex flex-wrap items-center gap-3">
            <label class="flex items-center gap-2 max-sm:hidden">
              Rows per page
              <Select
                :model-value="String(catalog.pageSize.value)"
                :options="SIZES"
                aria-label="Rows per page"
                class="h-8 w-20 text-xs text-foreground"
                @update:model-value="(value: string) => catalog.setPageSize(Number(value))"
              />
            </label>
            <Pagination
              :page="catalog.page.value"
              :has-next="catalog.hasNext.value"
              :disabled="catalog.loading.value"
              @update:page="(next: number) => (next > catalog.page.value ? catalog.next() : catalog.previous())"
            />
          </div>
        </div>
      </template>
    </ListShell>

    <WorkflowImportDialog v-if="canCreate" v-model:open="importing" :group-id="groupId" @imported="imported" />
    <ConfirmDialog
      :open="Boolean(deleting)"
      :title="`Delete ${deleting?.name ?? 'workflow'}?`"
      description="This deletes the workflow and its versions. It cannot be undone."
      confirm-label="Delete"
      :busy="Boolean(catalog.removing.value)"
      :error="catalog.removeError.value"
      @update:open="(open: boolean) => { if (!open) deleting = null }"
      @confirm="confirmDelete"
    />
  </section>
</template>
