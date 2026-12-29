<script setup lang="ts">
import DateField from '@/components/ui/DateField.vue'
import { computed, ref, watch } from 'vue'
import Input from '@/components/ui/Input.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Textarea from '@/components/ui/Textarea.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import PropertyEditor from './PropertyEditor.vue'
import PropertyRow from './PropertyRow.vue'
import IssueMark from './IssueMark.vue'
import { ROW_GRID, ROW_LABEL, ROW_LIST, ROW_NOTE, ROW_VALUE, issueState, ruleTitle } from './grid'
import {
  addValue,
  findEntity,
  PROMOTED_TYPES,
  removeValue,
  ROOT_FORM_PROPERTIES,
  rootId,
  setProperty,
  shapeRule,
  type CrateDraft,
  type DraftValueKind,
  type LiveIssue,
  type ProfileShape,
} from '@/lib/crate/editor'
import type { VocabIndex } from '@/lib/profiles/vocabulary'
import { ChevronDown, X } from '@lucide/vue'

// The dataset's own form: the fields every dataset has, followed by whatever
// else the root carries as rows.
const props = defineProps<{
  draft: CrateDraft
  vocab: VocabIndex | null
  issues: LiveIssue[]
  profiles: Array<{ value: string; label: string }>
  profileId: string
  /** The picked profile's rules for the dataset itself. */
  shape?: ProfileShape | null
  /** A save was tried, so every field names what it still misses. */
  tried?: boolean
}>()
const emit = defineEmits<{
  (e: 'update', draft: CrateDraft): void
  (e: 'select', entityId: string): void
  (e: 'profile', profileId: string): void
  /** Whether the optional fields show. */
  (e: 'more', open: boolean): void
}>()

const keywordDraft = ref('')

const root = computed(() => findEntity(props.draft, rootId(props.draft)))
const id = computed(() => rootId(props.draft))
const keywords = computed(() => root.value?.properties.keywords ?? [])

function valueOf(property: string): string {
  return root.value?.properties[property]?.[0]?.value ?? ''
}
/** A run states its time as well; the date field shows only the day and would stay empty otherwise. */
const dayOf = (value: string) => value.replace(/^(\d{4}-\d{2}-\d{2})T.*$/, '$1')

function ruleFor(property: string) {
  return shapeRule(props.shape, property)
}
// The node takes no dataset without its own three, whatever the chosen profile says of them: where
// the profile calls one of them optional, the word names who asks.
const required = (property: string) =>
  props.profileId && props.shape && ruleFor(property)?.obligation !== 'MUST' ? 'Required by Aruna' : 'Required'

// A field says what it misses once it was edited or left, or once a save was tried; a fresh form
// shows no red error before that. Recommendations show at once.
const touched = ref(new Set<string>())
const touch = (property: string) => touched.value.add(property)
watch(() => [id.value, root.value?.properties] as const, ([entity, now], [beforeEntity, before]) => {
  if (entity !== beforeEntity) return void (touched.value = new Set())
  if (!now || !before) return
  for (const key of new Set([...Object.keys(now), ...Object.keys(before)])) {
    if (JSON.stringify(now[key]) !== JSON.stringify(before[key])) touch(key)
  }
})

// Null until a person opens or closes the optional fields.
const toggled = ref<boolean | null>(null)
const MORE = ['license', 'keywords']
const moreOpen = computed(() => props.tried || (toggled.value
  ?? MORE.some((property) => ruleFor(property)?.obligation === 'MUST' || root.value?.properties[property]?.some((entry) => entry.value.trim()))))
watch(moreOpen, (open) => emit('more', open), { immediate: true })

function issuesFor(property: string): LiveIssue[] {
  const found = props.issues.filter((issue) => issue.entityId === id.value && issue.property === property)
  return props.tried || touched.value.has(property) ? found : []
}

function setText(property: string, value: string, kind: DraftValueKind = 'text') {
  // The field shows the first value; others, such as a second title, stay behind it. A dataset has one date.
  const rest = property === 'datePublished' ? [] : (root.value?.properties[property] ?? []).slice(1)
  emit('update', setProperty(props.draft, id.value, property, value.trim() || rest.length ? [{ kind, value }, ...rest] : []))
}

function addKeyword() {
  const value = keywordDraft.value.trim()
  if (!value) return
  keywordDraft.value = ''
  emit('update', addValue(props.draft, id.value, 'keywords', { kind: 'text', value }))
}
</script>

<template>
  <div>
    <div class="divide-y divide-border-subtle" :class="ROW_LIST">
      <div :class="ROW_GRID" data-field="name" data-tutorial="dataset-name">
        <label :class="ROW_LABEL" for="root-name">Name <span :class="ROW_NOTE">{{ required('name') }}</span></label>
        <div :class="ROW_VALUE">
          <Input
            id="root-name"
            :model-value="valueOf('name')"
            :invalid="issueState(issuesFor('name'))"
            :title="ruleTitle(ruleFor('name'))"
            aria-label="Dataset name"
            @blur="touch('name')"
            @update:model-value="(value: string | number) => setText('name', String(value))"
          />
          <IssueMark :issues="issuesFor('name')" />
        </div>
      </div>

      <div :class="ROW_GRID" data-field="description" data-tutorial="dataset-description">
        <label :class="ROW_LABEL" for="root-description">Description <span :class="ROW_NOTE">{{ required('description') }}</span></label>
        <div :class="ROW_VALUE">
          <Textarea
            id="root-description"
            :model-value="valueOf('description')"
            rows="3"
            class="font-sans"
            :invalid="issueState(issuesFor('description'))"
            :title="ruleTitle(ruleFor('description'))"
            aria-label="Dataset description"
            @blur="touch('description')"
            @update:model-value="(value: string) => setText('description', value, 'longtext')"
          />
          <IssueMark :issues="issuesFor('description')" />
        </div>
      </div>

      <div :class="ROW_GRID" data-field="conformsTo" data-tutorial="dataset-profile">
        <span :class="ROW_LABEL">Profile <InfoHint label="The profile decides which fields a dataset needs, and checks them. Group-only profiles of other groups are not listed." name="About Profile" /></span>
        <div :class="ROW_VALUE">
          <SearchableSelect
            :model-value="profileId"
            :options="[{ value: '', label: 'No profile' }, ...profiles]"
            placeholder="No profile"
            :invalid="issueState(issuesFor('conformsTo'))"
            aria-label="Profile"
            @update:model-value="(value: string) => emit('profile', value)"
          />
          <IssueMark :issues="issuesFor('conformsTo')" />
        </div>
      </div>

      <div :class="ROW_GRID" data-field="datePublished">
        <label :class="ROW_LABEL" for="root-date">Date published <span :class="ROW_NOTE">{{ required('datePublished') }}</span></label>
        <div :class="ROW_VALUE">
          <DateField
            id="root-date"
            :model-value="dayOf(valueOf('datePublished'))"
            :invalid="issueState(issuesFor('datePublished'))"
            :title="ruleTitle(ruleFor('datePublished'))"
            aria-label="Date published"
            @blur="touch('datePublished')"
            @update:model-value="(value: string) => setText('datePublished', value, 'date')"
          />
          <IssueMark :issues="issuesFor('datePublished')" />
        </div>
      </div>

      <!-- On a new dataset the optional fields wait folded; a value, a rule or a save attempt opens them. -->
      <details class="group/more" :open="moreOpen" @toggle="toggled = ($event.target as HTMLDetailsElement).open">
        <summary class="flex cursor-pointer list-none items-center gap-3 px-5 py-3 text-sm hover:bg-muted/40" :class="tried ? 'hidden' : ''">
          <span class="font-medium text-foreground">More fields</span>
          <span class="min-w-0 flex-1 truncate text-muted-foreground">License, Keywords<span v-if="$slots.path" class="sm:hidden">, Path</span></span>
          <ChevronDown class="size-4 shrink-0 transition-transform group-open/more:rotate-180" aria-hidden="true" />
        </summary>
        <div class="divide-y divide-border-subtle" :class="tried ? '' : 'border-t border-border-subtle'">
        <PropertyRow
          v-if="root"
          :draft="draft"
          :entity="root"
          property="license"
          :vocab="vocab"
          :issues="issuesFor('license')"
          :rule="shapeRule(shape, 'license')"
          always
          :promote-to="PROMOTED_TYPES.license"
          @update="(next) => emit('update', next)"
          @select="(entityId) => emit('select', entityId)"
        />

        <div :class="ROW_GRID" data-field="keywords">
          <label :class="ROW_LABEL" for="root-keywords">Keywords <template v-if="ruleFor('keywords')?.obligation === 'MUST'"><span :class="ROW_NOTE">Required</span><InfoHint label="Required by the profile" name="About Keywords" /></template></label>
          <div :class="ROW_VALUE">
            <div v-if="keywords.length" class="flex flex-wrap gap-1.5">
              <span v-for="(keyword, index) in keywords" :key="index" class="chip h-6">
                {{ keyword.value }}
                <button
                  type="button"
                  :aria-label="`Remove the keyword ${keyword.value}`"
                  class="text-muted-foreground hover:text-destructive"
                  @click="emit('update', removeValue(draft, id, 'keywords', index))"
                >
                  <X class="h-3 w-3" />
                </button>
              </span>
            </div>
            <Input
              id="root-keywords"
              v-model="keywordDraft"
              :invalid="issueState(issuesFor('keywords'))"
              :title="ruleTitle(ruleFor('keywords'))"
              aria-label="Add a keyword"
              placeholder="Add a keyword"
              @keydown.enter="addKeyword"
            />
            <IssueMark :issues="issuesFor('keywords')" />
          </div>
        </div>
        <!-- On a phone the path stands here and not in the header of the page. -->
        <div v-if="$slots.path" class="sm:hidden" :class="ROW_GRID">
          <span :class="ROW_LABEL">Path</span>
          <div class="min-w-0 text-sm"><slot name="path" /></div>
        </div>
        </div>
      </details>
    </div>

    <div class="hidden border-t border-border-subtle has-[[data-property-row]]:block">
      <PropertyEditor
        v-if="root"
        :draft="draft"
        :entity="root"
        :vocab="vocab"
        :skip="ROOT_FORM_PROPERTIES"
        :issues="issues"
        :shape="shape"
        :tried="tried"
        @update="(next) => emit('update', next)"
        @select="(entityId) => emit('select', entityId)"
      />
    </div>
  </div>
  </template>
