<script setup lang="ts">
import { formatBinary } from '@/lib/utils'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import AddEntityDialog from './AddEntityDialog.vue'
import AddFilesDialog from './AddFilesDialog.vue'
import { entityIcon, entityKind } from './icons'
import {
  displayName,
  entityGroup,
  partIds,
  typeLabel,
  type CrateDraft,
  type DraftEntity,
  type LiveIssue,
  type TypeOption,
} from '@/lib/crate/editor'
import { rootParts } from '@/lib/crate/references'
import type { VocabIndex } from '@/lib/profiles/vocabulary'
import { ChevronDown, Plus, Upload, Workflow } from '@lucide/vue'

const props = defineProps<{
  draft: CrateDraft
  vocab: VocabIndex | null
  selected: string
  issues: LiveIssue[]
  groupId?: string
  /** The types the picked profile describes, offered first when adding an entity. */
  profileTypes?: TypeOption[]
  /** A fresh draft: what is still missing counts without a warning color. */
  calm?: boolean
  /** The record of a run: the dataset itself wears the icon of the page. */
  ofRun?: boolean
}>()
const emit = defineEmits<{
  (e: 'select', entityId: string): void
  (e: 'update', draft: CrateDraft): void
}>()

const query = ref('')
const addOpen = ref(false)
const filesOpen = ref(false)
// Below md the browser sits above the form, so its list starts folded and
// folds again on a pick; from md up the class stays unused and the list shows.
const listOpen = ref(false)
watch(query, (text) => {
  if (text) listOpen.value = true
})

function iconFor(entity: DraftEntity) {
  const isRoot = entity.id === props.draft.entities[0]?.id
  return isRoot && props.ofRun ? Workflow : entityIcon(entity, isRoot)
}

// A file says its size; its name and icon tell the kind.
function fileFacts(entity: DraftEntity): string {
  const size = Number(entity.properties.contentSize?.[0]?.value)
  return size > 0 ? formatBinary(size) : ''
}

function matches(entity: DraftEntity): boolean {
  const text = query.value.trim().toLowerCase()
  if (!text) return true
  return `${displayName(entity)} ${entity.id} ${entity.types.join(' ')}`.toLowerCase().includes(text)
}

const groups = computed(() => {
  const parts = partIds(props.draft)
  const buckets: Record<string, DraftEntity[]> = { root: [], data: [], contextual: [] }
  for (const entity of props.draft.entities) {
    if (matches(entity)) buckets[entityGroup(props.draft, entity, parts)].push(entity)
  }
  return [
    { key: 'root', title: 'This dataset', entities: buckets.root },
    { key: 'data', title: 'Files', entities: buckets.data },
    { key: 'contextual', title: 'Related items', entities: buckets.contextual },
  ].filter((group) => group.entities.length)
})

// What is still required counts first; advice counts only where nothing is required.
function countFor(entityId: string): { count: number; blocking: boolean; words: string } | null {
  const own = props.issues.filter((issue) => issue.entityId === entityId)
  const required = own.filter((issue) => issue.severity === 'error').length
  if (required) return { count: required, blocking: true, words: `${required} missing` }
  return own.length ? { count: own.length, blocking: false, words: own.length === 1 ? '1 suggestion' : `${own.length} suggestions` } : null
}

function pick(entityId: string) {
  listOpen.value = false
  emit('select', entityId)
}
</script>

<template>
  <!-- In one column the list stands above the form once it holds something, else below it. -->
  <aside class="w-full shrink-0 @min-[60rem]:order-none @min-[60rem]:w-72 @min-[60rem]:pb-6" :class="draft.entities.length > 1 ? '' : 'order-last'">
    <div class="surface flex flex-col overflow-hidden" :class="draft.entities.length > 40 ? '@min-[60rem]:sticky @min-[60rem]:top-[4.5rem] @min-[60rem]:max-h-[calc(100vh-10rem)]' : ''">
      <button
        type="button"
        class="flex items-center gap-2 border-b border-border-subtle px-5 py-3 text-left text-sm font-medium text-foreground @min-[60rem]:hidden"
        :aria-expanded="listOpen"
        @click="listOpen = !listOpen"
      >
        Contents <span v-if="draft.entities.length > 1" class="font-normal tabular-nums text-muted-foreground">{{ draft.entities.length - 1 }}</span>
        <ChevronDown class="ml-auto size-4 transition-transform" :class="listOpen ? 'rotate-180' : ''" aria-hidden="true" />
      </button>

      <div class="space-y-2 border-b border-border-subtle p-3">
        <!-- A dataset on its own has nothing to search; on a phone the search belongs to the open list. -->
        <Input
          v-if="draft.entities.length > 1 || query"
          v-model="query"
          class="h-9"
          :class="listOpen ? '' : 'hidden @min-[60rem]:block'"
          placeholder="Search this dataset"
          aria-label="Search this dataset"
        />
        <div class="flex gap-2">
          <Button data-tour="editor-add-files" variant="outline" size="sm" class="flex-auto" @click="filesOpen = true">
            <Upload class="h-3.5 w-3.5" /> Add files
          </Button>
          <Button variant="outline" size="sm" class="flex-auto" @click="addOpen = true">
            <Plus class="h-3.5 w-3.5" /> Add related item
          </Button>
        </div>
      </div>

      <div
        class="min-h-0 flex-1 pb-1.5 @min-[60rem]:block @min-[60rem]:overflow-y-auto"
        :class="listOpen ? '' : 'hidden'"
      >
        <section v-for="group in groups" :key="group.key">
          <!-- The dataset itself stands first and needs no title of its own. -->
          <p v-if="group.key !== 'root'" class="px-3 pb-1 pt-2.5 text-xs font-medium text-muted-foreground">{{ group.title }}</p>
          <ul :class="group.key === 'root' ? 'pt-1.5' : ''">
            <li v-for="entity in group.entities" :key="entity.id">
              <button
                type="button"
                class="mx-1.5 flex w-[calc(100%-0.75rem)] items-center gap-2.5 rounded-lg px-2 py-2 text-left"
                :class="entity.id === selected ? 'bg-chosen text-foreground ring-1 ring-inset ring-chosen-edge' : 'hover:bg-muted/40'"
                :aria-current="entity.id === selected ? 'true' : undefined"
                @click="pick(entity.id)"
              >
                <ObjectIcon v-if="group.key === 'data' && !entity.types.some((type) => typeLabel(type) === 'Dataset')" :name="displayName(entity)" class="size-4" />
                <component :is="iconFor(entity)" v-else class="size-4 shrink-0 text-tone-neutral" />
                <span class="min-w-0 flex-1">
                  <span class="line-clamp-2 break-words text-[13px] font-medium leading-[18px]">{{ displayName(entity) }}</span>
                  <span v-if="group.key !== 'root'" class="block truncate text-xs text-muted-foreground" :title="entity.types.map(typeLabel).join(', ')">
                    {{ (group.key === 'data' && fileFacts(entity)) || entityKind(entity) }}
                  </span>
                </span>
                <!-- The bar at the bottom counts what a new dataset itself still needs. -->
                <span
                  v-if="countFor(entity.id) && !(calm && group.key === 'root')"
                  class="shrink-0 whitespace-nowrap text-xs"
                  :class="countFor(entity.id)!.blocking && !calm ? 'font-medium text-status-failed' : 'text-muted-foreground'"
                >{{ countFor(entity.id)!.words }}</span>
              </button>
            </li>
          </ul>
        </section>
        <p v-if="!groups.length" class="px-3 py-6 text-center text-xs text-muted-foreground">
          No matches
        </p>
      </div>
    </div>

    <AddEntityDialog
      v-if="addOpen"
      :open="addOpen"
      :draft="draft"
      :vocab="vocab"
      exclude-data
      offer-link
      :profile-types="profileTypes"
      @update:open="(value) => (addOpen = value)"
      @created="(created) => { emit('update', created.draft); pick(created.entity.id) }"
    />
    <AddFilesDialog
      v-if="filesOpen"
      :open="filesOpen"
      :draft="draft"
      :target="rootParts(draft)"
      :group-id="groupId"
      @update:open="(value) => (filesOpen = value)"
      @update="(next) => emit('update', next)"
    />
  </aside>
</template>
