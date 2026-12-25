<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import RootForm from './RootForm.vue'
import EntityHeader from './EntityHeader.vue'
import PropertyEditor from './PropertyEditor.vue'
import AddPropertyDialog from './AddPropertyDialog.vue'
import AddFilesDialog from './AddFilesDialog.vue'
import IssueMark from './IssueMark.vue'
import {
  addValue,
  defaultValue,
  findEntity,
  profileShape,
  ROOT_FORM_PROPERTIES,
  rootId,
  type CrateDraft,
  type DraftValueKind,
  type LiveIssue,
  type ProfileExpectation,
} from '@/lib/crate/editor'
import { pickerFor } from '@/lib/crate/pickers'
import { seedRules } from '@/lib/crate/profileSeed'
import type { VocabIndex } from '@/lib/profiles/vocabulary'
import { Plus } from '@lucide/vue'

// One editor per entity: the root gets its form with the remaining properties
// as rows below it, every other entity gets its rows straight away.
const props = defineProps<{
  draft: CrateDraft
  selected: string
  vocab: VocabIndex | null
  issues: LiveIssue[]
  profiles: Array<{ value: string; label: string }>
  profileId: string
  /** What the picked profile asks of this draft, or null when none is picked. */
  profileRules?: ProfileExpectation | null
  /** A save was tried, so the form names every missing value. */
  tried?: boolean
}>()
const emit = defineEmits<{
  (e: 'update', draft: CrateDraft): void
  (e: 'select', entityId: string): void
  (e: 'profile', profileId: string): void
}>()

const propertyOpen = ref(false)
const filesFor = ref('')

const entity = computed(() => findEntity(props.draft, props.selected))
const isRoot = computed(() => props.selected === rootId(props.draft))
const shape = computed(() =>
  (entity.value ? profileShape(props.draft, entity.value, props.profileRules ?? null) : undefined))
// What the profile still offers this entity, once its rows are added.
const optional = computed(() => (shape.value?.optional ?? [])
  .filter((rule) => !entity.value?.properties[rule.valueName]))
const suggested = computed(() => [...(shape.value?.required ?? []), ...(shape.value?.recommended ?? []), ...(shape.value?.optional ?? [])]
  .filter((rule) => !entity.value?.properties[rule.valueName]))
// A new dataset without rows of its own shows the buttons with its More fields; else they follow the rows.
const moreOpen = ref(false)
const inMore = computed(() => isRoot.value && !props.tried
  && !Object.keys(entity.value?.properties ?? {}).some((key) => !ROOT_FORM_PROPERTIES.includes(key)))
// Issues no row shows, such as a type the profile expects; the header owns the unreachable file.
const loose = computed(() => props.issues.filter((issue) => {
  if (issue.entityId !== props.selected || issue.key.startsWith('orphan:')) return false
  const property = issue.property
  if (!property) return true
  return !entity.value?.properties[property] && !(isRoot.value && ROOT_FORM_PROPERTIES.includes(property))
}))

// A property owned by a picker is added by picking a value, never as an empty
// row nothing could fill or remove.
function addProperty(picked: { key: string; kind: DraftValueKind }) {
  if (!entity.value) return
  if (pickerFor(picked.key) === 'data') {
    filesFor.value = picked.key
    return
  }
  const rule = suggested.value.find((candidate) => candidate.valueName === picked.key)
  if (rule && props.profileRules) {
    emit('update', seedRules(props.draft, props.profileRules, entity.value.id, [rule]))
    return
  }
  emit('update', addValue(props.draft, entity.value.id, picked.key, defaultValue(picked.kind)))
}

// One click on what the profile still offers, each field with its own fields.
function addOptional() {
  if (!entity.value || !props.profileRules) return
  emit('update', seedRules(props.draft, props.profileRules, entity.value.id, optional.value))
}
</script>

<template>
  <section v-if="entity">
    <EntityHeader
      :draft="draft"
      :entity="entity"
      :vocab="vocab"
      @update="(next) => emit('update', next)"
      @select="(id) => emit('select', id)"
    />

    <!-- The save bar of the page closes the card. -->
    <div class="surface rounded-b-none border-b-0">
    <div v-if="loose.length" class="border-b border-border-subtle px-5 py-2.5"><IssueMark :issues="loose" /></div>

    <RootForm
      v-if="isRoot"
      :draft="draft"
      :vocab="vocab"
      :issues="issues"
      :profiles="profiles"
      :profile-id="profileId"
      :shape="shape"
      :tried="tried"
      @update="(next) => emit('update', next)"
      @select="(id) => emit('select', id)"
      @profile="(id) => emit('profile', id)"
      @more="(open) => (moreOpen = open)"
    >
      <template v-if="$slots.path" #path><slot name="path" /></template>
    </RootForm>
    <PropertyEditor
      v-else
      :draft="draft"
      :entity="entity"
      :vocab="vocab"
      :issues="issues"
      :shape="shape"
      :tried="tried"
      @update="(next) => emit('update', next)"
      @select="(id) => emit('select', id)"
    />

    <div :class="inMore && !moreOpen ? 'hidden' : 'flex'" class="flex-wrap items-center gap-2 border-t border-border-subtle px-5 py-3" data-property-actions>
      <Button variant="outline" size="sm" @click="propertyOpen = true">
        <Plus class="h-3.5 w-3.5" /> Add property
      </Button>
      <Button v-if="optional.length" variant="outline" size="sm" @click="addOptional">
        <Plus class="h-3.5 w-3.5" /> Add all optional fields
      </Button>
    </div>
    <AddPropertyDialog
      v-if="propertyOpen"
      :open="propertyOpen"
      :entity="entity"
      :vocab="vocab"
      :suggestions="suggested"
      :profile-name="profileRules?.name"
      @update:open="(value) => (propertyOpen = value)"
      @pick="addProperty"
    />
    <AddFilesDialog
      v-if="filesFor"
      open
      :draft="draft"
      :target="{ entityId: entity.id, property: filesFor }"
      :group-id="draft.groupId"
      @update:open="(value) => { if (!value) filesFor = '' }"
      @update="(next) => emit('update', next)"
    />
    </div>
  </section>

  <EmptyState v-else title="Pick something on the left to edit it" />
</template>
