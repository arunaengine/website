<script setup lang="ts">
// The tools of the group's catalog to add as steps: search, language and curation filters, a
// cursor pager and an always visible Add on every row. A tool's name opens its details with the
// tools that fit after it. Extract turns the steps of an existing workflow into tools.
import { computed, ref } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import ListShell from '@/components/ui/ListShell.vue'
import Pagination from '@/components/ui/Pagination.vue'
import Select from '@/components/ui/Select.vue'
import ToolAddDialog from './ToolAddDialog.vue'
import ToolDetailDialog from './ToolDetailDialog.vue'
import { PAGE_SIZES } from '@/composables/useListPages'
import { useToolCatalog } from '@/composables/useWorkflowCatalog'
import { languageLabel, WORKFLOW_LANGUAGES, type ToolCuration, type ToolSummary } from '@/lib/api/workflows'
import { pageRange } from '@/lib/objectListing'
import { Plus } from '@lucide/vue'

const props = defineProps<{ groupId: string; editable: boolean }>()
const emit = defineEmits<{ (e: 'add', tool: ToolSummary): void; (e: 'extract'): void }>()

const groupId = computed(() => props.groupId)
const language = ref('')
const curation = ref<'' | ToolCuration>('')
const text = ref('')
const catalog = useToolCatalog({ groupId, language, curation, text })

const LANGUAGES = [{ value: '', label: 'All languages' }, ...WORKFLOW_LANGUAGES.filter((entry) => entry.value !== 'wir').map((entry) => ({ value: entry.value, label: entry.label.replace(' (.uwe.yaml)', '') }))]
const CURATIONS = [
  { value: '', label: 'Any curation' },
  { value: 'curated', label: 'Curated' },
  { value: 'imported', label: 'Imported' },
  { value: 'unchecked', label: 'Unchecked' },
]
const SIZES = PAGE_SIZES.filter((size) => size <= 100).map((size) => ({ value: String(size), label: String(size) }))
const rangeText = computed(() => pageRange(catalog.page.value, catalog.pageSize.value, catalog.items.value.length, !catalog.hasNext.value))
const paged = computed(() => catalog.page.value > 1 || catalog.hasNext.value)
const ports = (tool: ToolSummary) => `${tool.inputs.length} in, ${tool.outputs.length} out`
const filtered = computed(() => Boolean(text.value || language.value || curation.value))
function clearFilters() {
  text.value = ''
  language.value = ''
  curation.value = ''
}
const adding = ref(false)
const shown = ref<ToolSummary | null>(null)
const detailOpen = ref(false)
function showTool(tool: ToolSummary) {
  shown.value = tool
  detailOpen.value = true
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-2">
    <Input v-model="text" type="search" placeholder="Search tools" aria-label="Search tools" class="h-8 text-xs" />
    <div class="grid grid-cols-2 gap-2">
      <Select v-model="language" :options="LANGUAGES" aria-label="Language" class="h-8 text-xs" />
      <Select v-model="curation" :options="CURATIONS" aria-label="Curation" class="h-8 text-xs" />
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <ListShell
        :state="catalog.state.value"
        compact
        :rows="4"
        :error="catalog.error.value || 'The tools could not be listed.'"
        :empty-title="filtered ? 'No tools match' : 'No tools yet'"
        :empty-description="!filtered && editable ? 'Extract steps from a workflow to fill the catalog.' : undefined"
        @retry="catalog.reload"
      >
        <template v-if="filtered" #empty-actions>
          <Button variant="outline" size="sm" @click="clearFilters">Clear filters</Button>
        </template>
        <ul class="divide-y divide-border" aria-label="Tools">
          <li v-for="tool in catalog.items.value" :key="`${tool.tool_id}@${tool.version}`" class="space-y-1 px-3 py-2">
            <div class="flex items-start gap-2">
              <div class="min-w-0 flex-1">
                <button type="button" class="block max-w-full truncate text-left text-xs font-medium text-foreground hover:underline" :title="tool.title" @click="showTool(tool)">{{ tool.title }}</button>
                <p class="truncate font-mono text-[11px] text-muted-foreground" :title="`${tool.tool_id}@${tool.version}`">{{ tool.tool_id }}@{{ tool.version }}</p>
              </div>
              <Button v-if="editable" variant="outline" size="sm" class="h-7 shrink-0 px-2 text-xs" :aria-label="`Add ${tool.title}`" @click="emit('add', tool)">
                <Plus class="size-3.5" /> Add
              </Button>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              <Badge v-if="tool.language" variant="secondary" size="sm">{{ languageLabel(tool.language) }}</Badge>
              <Badge v-if="tool.curation === 'curated'" variant="success" size="sm">Curated</Badge>
              <Badge v-if="tool.workflow" variant="royal" size="sm">Subworkflow</Badge>
              <span class="text-[11px] text-muted-foreground">{{ ports(tool) }}</span>
            </div>
          </li>
        </ul>
        <template #footer>
          <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span class="tabular-nums">{{ rangeText }}</span>
            <template v-if="paged">
              <Select
                :model-value="String(catalog.pageSize.value)"
                :options="SIZES"
                aria-label="Rows per page"
                class="h-7 w-16 text-[11px] text-foreground"
                @update:model-value="(value: string) => catalog.setPageSize(Number(value))"
              />
              <Pagination
                :page="catalog.page.value"
                :has-next="catalog.hasNext.value"
                :disabled="catalog.loading.value"
                @update:page="(next: number) => (next > catalog.page.value ? catalog.next() : catalog.previous())"
              />
            </template>
          </div>
        </template>
      </ListShell>
    </div>
    <div v-if="editable" class="grid grid-cols-2 gap-2">
      <Button variant="outline" size="sm" class="text-xs" @click="adding = true">Add a tool</Button>
      <Button variant="outline" size="sm" class="text-xs" @click="emit('extract')">Extract from a workflow</Button>
    </div>
    <ToolAddDialog v-if="editable" v-model:open="adding" :group-id="groupId" @added="(tool: ToolSummary) => { catalog.reload(); showTool(tool) }" />
    <ToolDetailDialog
      v-model:open="detailOpen"
      :tool="shown"
      :group-id="groupId"
      :editable="editable"
      @show="showTool"
      @add="(tool: ToolSummary) => { emit('add', tool); detailOpen = false }"
    />
  </div>
</template>
