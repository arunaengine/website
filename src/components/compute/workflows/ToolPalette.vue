<script setup lang="ts">
// The tools of the group's catalog to add as steps: search, folded language and curation filters, a
// cursor pager and an always visible Add on every row. A tool's name opens its details with the
// tools that fit after it. Extract turns the steps of an existing workflow into tools.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import IconButton from '@/components/ui/IconButton.vue'
import IconTile from '@/components/ui/IconTile.vue'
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
import { FileInput, ListFilter, Plus, Wrench } from '@lucide/vue'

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
const filtersOpen = ref(false)
// One line per tool; its ports are in the details its name opens.
const facts = (tool: ToolSummary) => [
  tool.version,
  tool.language ? languageLabel(tool.language) : '',
  tool.curation === 'curated' ? 'curated' : '',
  tool.workflow ? 'subworkflow' : '',
].filter(Boolean).join(', ')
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
  <div class="flex flex-col gap-2">
    <div class="flex items-center gap-1 pl-1">
      <h2 class="flex min-w-0 flex-1 items-center gap-2.5 text-sm font-medium text-foreground"><IconTile :icon="Wrench" size="xs" /> Tools</h2>
      <template v-if="editable">
        <IconButton label="Extract tool" class="text-muted-foreground" @click="emit('extract')"><FileInput class="size-4" /></IconButton>
        <IconButton label="Add tool" @click="adding = true"><Plus class="size-4" /></IconButton>
      </template>
    </div>
    <div class="flex items-center gap-1">
      <Input v-model="text" type="search" placeholder="Search tools" aria-label="Search tools" class="h-8 text-xs" />
      <IconButton label="Filter tools" variant="outline" :aria-expanded="filtersOpen || Boolean(language || curation)" :class="language || curation ? 'text-primary' : ''" @click="filtersOpen = !filtersOpen"><ListFilter class="size-4" /></IconButton>
    </div>
    <div v-if="filtersOpen || language || curation" class="grid gap-2">
      <Select v-model="language" :options="LANGUAGES" aria-label="Language" class="h-8 text-xs" />
      <Select v-model="curation" :options="CURATIONS" aria-label="Curation" class="h-8 text-xs" />
    </div>
    <div>
      <ListShell
        :state="catalog.state.value"
        compact
        bare
        :rows="4"
        :error="catalog.error.value || 'The tools could not be listed.'"
        :empty-title="filtered ? 'No tools match' : 'No tools'"
        :empty-description="!filtered && editable ? 'Extract steps from a workflow to fill the catalog.' : undefined"
        @retry="catalog.reload"
      >
        <template v-if="filtered" #empty-actions>
          <Button variant="outline" size="sm" @click="clearFilters">Clear filters</Button>
        </template>
        <ul aria-label="Tools">
          <li v-for="tool in catalog.items.value" :key="`${tool.tool_id}@${tool.version}`" class="rounded-md px-2 py-1 hover:bg-muted/40">
            <div class="flex items-center gap-2.5">
              <Wrench class="size-4 shrink-0 text-tone-neutral" aria-hidden="true" />
              <button type="button" class="min-w-0 flex-1 truncate text-left text-[13px] font-medium text-foreground hover:underline" :title="tool.title" @click="showTool(tool)">{{ tool.title }}</button>
              <span class="max-w-20 shrink-0 truncate text-xs tabular-nums text-muted-foreground" :title="facts(tool)">{{ tool.version }}</span>
              <IconButton v-if="editable" :label="`Add ${tool.title}`" variant="outline" class="size-7 shrink-0" @click="emit('add', tool)"><Plus class="size-4" /></IconButton>
            </div>
          </li>
        </ul>
        <template v-if="paged" #footer>
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span class="tabular-nums">{{ rangeText }}</span>
            <Select
              :model-value="String(catalog.pageSize.value)"
              :options="SIZES"
              aria-label="Rows per page"
              class="h-7 w-16 text-xs text-foreground"
              @update:model-value="(value: string) => catalog.setPageSize(Number(value))"
            />
            <Pagination
              :page="catalog.page.value"
              :has-next="catalog.hasNext.value"
              :disabled="catalog.loading.value"
              @update:page="(next: number) => (next > catalog.page.value ? catalog.next() : catalog.previous())"
            />
          </div>
        </template>
      </ListShell>
    </div>
    <ToolAddDialog v-if="editable" v-model:open="adding" :group-id="groupId" @added="(tool: ToolSummary) => { catalog.reload(); showTool(tool) }" />
    <ToolDetailDialog
      v-model:open="detailOpen"
      :tool="shown"
      :group-id="groupId"
      :editable="editable"
      @show="showTool"
      @add="(tool: ToolSummary) => { emit('add', tool); detailOpen = false }"
      @deleted="catalog.reload()"
    />
  </div>
</template>
