<script setup lang="ts">
import { formatBytes } from '@/lib/utils'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import AddEntityDialog from './AddEntityDialog.vue'
import AddFilesDialog from './AddFilesDialog.vue'
import { entityIcon } from './icons'
import {
  displayName,
  entityGroup,
  partIds,
  typeLabel,
  typeName,
  type CrateDraft,
  type DraftEntity,
  type LiveIssue,
  type TypeOption,
} from '@/lib/crate/editor'
import { rootParts } from '@/lib/crate/references'
import type { VocabIndex } from '@/lib/profiles/vocabulary'
import { ChevronDown, ChevronRight, Plus, Upload } from '@lucide/vue'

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
  return entityIcon(entity, entity.id === props.draft.entities[0]?.id)
}

// A file says its kind and size, as every row of the list is a file.
function fileFacts(entity: DraftEntity): string {
  const size = Number(entity.properties.contentSize?.[0]?.value)
  const kind = /\.([a-z0-9]+)(?:\.gz)?$/i.exec(displayName(entity))?.[1]?.toUpperCase()
  return [kind, size > 0 ? formatBytes(size) : ''].filter(Boolean).join(', ')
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
    { key: 'contextual', title: 'Entities', entities: buckets.contextual },
  ].filter((group) => group.entities.length)
})

function countFor(entityId: string) {
  const own = props.issues.filter((issue) => issue.entityId === entityId)
  return { total: own.length, blocking: own.some((issue) => issue.severity === 'error') }
}

function pick(entityId: string) {
  listOpen.value = false
  emit('select', entityId)
}
</script>

<template>
  <aside class="w-full shrink-0 @min-[60rem]:w-72">
    <div class="surface flex flex-col overflow-hidden" :class="draft.entities.length > 40 ? '@min-[60rem]:sticky @min-[60rem]:top-[4.5rem] @min-[60rem]:max-h-[calc(100vh-10rem)]' : ''">
      <button
        type="button"
        class="flex items-center gap-2 border-b border-border-subtle px-3 py-2 text-left text-xs font-medium text-foreground @min-[60rem]:hidden"
        :aria-expanded="listOpen"
        @click="listOpen = !listOpen"
      >
        <component :is="listOpen ? ChevronDown : ChevronRight" class="h-3.5 w-3.5 text-muted-foreground" />
        Entities · {{ draft.entities.length }}
      </button>

      <div class="space-y-2 border-b border-border-subtle p-3">
        <Input
          v-model="query"
          class="h-9"
          placeholder="Search this dataset"
          aria-label="Search entities"
        />
        <div class="flex gap-2">
          <Button data-tour="editor-add-files" variant="outline" size="sm" class="flex-1" @click="filesOpen = true">
            <Upload class="h-3.5 w-3.5" /> Add files
          </Button>
          <Button variant="outline" size="sm" class="flex-1" @click="addOpen = true">
            <Plus class="h-3.5 w-3.5" /> Add entity
          </Button>
        </div>
      </div>

      <div
        class="min-h-0 max-h-64 flex-1 overflow-y-auto @min-[60rem]:max-h-none @min-[60rem]:block"
        :class="listOpen ? '' : 'hidden'"
      >
        <section v-for="group in groups" :key="group.key">
          <p class="px-3 pb-1 pt-2.5 text-xs font-medium text-muted-foreground">
            {{ group.title }}
          </p>
          <ul>
            <li v-for="entity in group.entities" :key="entity.id">
              <button
                type="button"
                class="flex w-full items-center gap-2.5 px-3 py-2 text-left"
                :class="entity.id === selected ? 'text-foreground bg-primary/[0.09] shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.16)]' : 'hover:bg-muted/40'"
                :aria-current="entity.id === selected ? 'true' : undefined"
                @click="pick(entity.id)"
              >
                <ObjectIcon v-if="group.key === 'data' && !entity.types.some((type) => typeLabel(type) === 'Dataset')" :name="displayName(entity)" class="size-4" />
                <component :is="iconFor(entity)" v-else class="size-4 shrink-0" :class="entity.id === selected ? 'text-primary' : 'text-sky-700 dark:text-aruna-sky'" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-xs font-medium">{{ displayName(entity) }}</span>
                  <span class="block truncate text-xs text-muted-foreground" :title="entity.types.map(typeLabel).join(', ')">
                    {{ (group.key === 'data' && fileFacts(entity)) || entity.types.map(typeName).join(', ') }}
                  </span>
                </span>
                <Badge
                  v-if="countFor(entity.id).total"
                  :variant="!calm && countFor(entity.id).blocking ? 'destructive' : 'secondary'"
                  size="sm"
                >
                  {{ countFor(entity.id).total }}
                </Badge>
              </button>
            </li>
          </ul>
        </section>
        <p v-if="!query && draft.entities.length === 1" class="m-3 rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs leading-[18px] text-muted-foreground">Files, people and places you add show here.</p>
        <p v-if="!groups.length" class="px-3 py-6 text-center text-xs text-muted-foreground">
          Nothing here matches that search.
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
