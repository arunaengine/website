<script setup lang="ts">
// Choosing a workflow for picked data: the group's workflows and public ones of other groups,
// those that take the picked file formats first. A choice hands the picks, with their exact
// versions and nodes, to the workflow's launch page.
import { Workflow } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Pagination from '@/components/ui/Pagination.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useWorkflowCatalog, type WorkflowScope } from '@/composables/useWorkflowCatalog'
import { useWorkflowLaunchContext, type LaunchHandoff } from '@/composables/useWorkflowLaunchContext'
import { languageLabel, type WorkflowSummary } from '@/lib/api/workflows'
import { formatCount } from '@/lib/formatCount'
import { pageRange } from '@/lib/objectListing'
import { rankWorkflows, selectionFormats, type LaunchItem } from '@/lib/workflows/launchMatch'

const props = defineProps<{
  open: boolean
  items: LaunchItem[]
  origin: LaunchHandoff['origin']
  /** The group of the data; its workflows are marked as the group's own. */
  groupId?: string | null
  /** Paths of picked files left out because their node or version could not be found. */
  skipped?: readonly string[]
}>()
const emit = defineEmits<{ (e: 'update:open', open: boolean): void }>()

const router = useRouter()
const handoff = useWorkflowLaunchContext()

// The catalog asks nothing while the dialog is closed: a group scope without a group is not ready.
const scope = ref<WorkflowScope>('group')
const listGroup = ref('')
const text = ref('')
const language = ref('')
watch(() => props.open, (open) => {
  scope.value = open ? 'readable' : 'group'
  listGroup.value = open ? props.groupId ?? '' : ''
  if (!open) text.value = ''
}, { immediate: true })
const catalog = useWorkflowCatalog({ groupId: listGroup, scope, language, text })

const formats = computed(() => selectionFormats(props.items))
const ranked = computed(() => rankWorkflows(catalog.items.value, formats.value))
const files = computed(() => props.items.filter((item) => item.kind === 'file').length)
const folders = computed(() => props.items.length - files.value)
const picked = computed(() => [
  files.value ? `${formatCount(files.value)} ${files.value === 1 ? 'file' : 'files'}` : '',
  folders.value ? `${formatCount(folders.value)} ${folders.value === 1 ? 'folder' : 'folders'}` : '',
].filter(Boolean).join(' and '))
const range = computed(() => pageRange(catalog.page.value, catalog.pageSize.value, catalog.items.value.length, !catalog.hasNext.value))
const paged = computed(() => catalog.page.value > 1 || catalog.hasNext.value)

const ownGroup = (workflow: WorkflowSummary) => Boolean(props.groupId) && workflow.group_id === props.groupId

function choose(workflow: WorkflowSummary) {
  handoff.stash(workflow.workflow_id, props.items, props.origin, props.groupId ?? null)
  emit('update:open', false)
  void router.push({ name: 'workflow-launch', params: { workflowId: workflow.workflow_id } })
}
</script>

<template>
  <DetailDialog :open="open" fit @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle :icon="Workflow" class="font-sans tracking-normal text-base font-semibold text-foreground">Run a workflow</DialogTitle>
      <DialogDescription class="mt-0.5 text-xs text-muted-foreground">On {{ picked || 'the picked data' }}. Workflows that take these formats come first.</DialogDescription>
    </template>
    <div class="space-y-3">
      <Notice v-if="skipped?.length" tone="warning" :lines="skipped">
        {{ formatCount(skipped.length) }} {{ skipped.length === 1 ? 'file was' : 'files were' }} left out: the node or version could not be found.
      </Notice>
      <Input v-model="text" class="h-8 text-sm" placeholder="Search workflows" aria-label="Search workflows" />
      <div v-if="formats.length" class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>Picked</span>
        <span v-for="entry in formats" :key="entry.format" class="text-xs font-normal text-muted-foreground">{{ entry.label }}&nbsp;{{ formatCount(entry.count) }}</span>
      </div>
      <div v-if="catalog.state.value === 'loading'" class="flex justify-center py-8"><Spinner label="Loading workflows" /></div>
      <ErrorPanel v-else-if="catalog.state.value === 'error'" :message="catalog.error.value || 'The workflows could not be listed.'" @retry="catalog.reload" />
      <EmptyState v-else-if="catalog.state.value === 'empty'" :title="text ? 'No workflows match' : 'No workflows yet'" description="Import or build one under Compute, Workflows." />
      <ul v-else class="divide-y divide-border-subtle rounded-md border border-border" aria-label="Workflows">
        <li v-for="entry in ranked" :key="entry.workflow.workflow_id">
          <button
            type="button"
            class="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left hover:bg-foreground/[0.04]"
            :data-workflow="entry.workflow.workflow_id"
            @click="choose(entry.workflow)"
          >
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium text-foreground">{{ entry.workflow.name }}</span>
              <span v-if="entry.workflow.description" class="block truncate text-xs text-muted-foreground">{{ entry.workflow.description }}</span>
            </span>
            <span v-for="label in entry.matches" :key="label" class="text-xs font-normal text-muted-foreground">Matches {{ label }}</span>
            <span class="shrink-0 text-xs text-muted-foreground">{{ languageLabel(entry.workflow.language) }}</span>
            <span class="text-xs font-normal text-muted-foreground">{{ entry.workflow.visibility === 'public' && !ownGroup(entry.workflow) ? 'Public' : 'Group' }}</span>
          </button>
        </li>
      </ul>
      <div v-if="paged" class="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <span class="tabular-nums">{{ range }}</span>
        <Pagination
          :page="catalog.page.value"
          :has-next="catalog.hasNext.value"
          :disabled="catalog.loading.value"
          @update:page="(next: number) => (next > catalog.page.value ? catalog.next() : catalog.previous())"
        />
      </div>
    </div>
  </DetailDialog>
</template>
