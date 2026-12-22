<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import PropertyRow from './PropertyRow.vue'
import { ROW_LIST } from './grid'
import {
  propertyLabel,
  shapeRule,
  type CrateDraft,
  type DraftEntity,
  type LiveIssue,
  type ProfileShape,
} from '@/lib/crate/editor'
import type { VocabIndex } from '@/lib/profiles/vocabulary'

const props = defineProps<{
  draft: CrateDraft
  entity: DraftEntity
  vocab: VocabIndex | null
  /** Properties another surface renders (the root form's own fields). */
  skip?: string[]
  issues?: LiveIssue[]
  /** The picked profile's rules for this entity's type, shown on the rows. */
  shape?: ProfileShape | null
  /** A save was tried, so every row names what it still misses. */
  tried?: boolean
}>()
const emit = defineEmits<{
  (e: 'update', draft: CrateDraft): void
  (e: 'select', entityId: string): void
}>()

// The name comes first because it is what the entity is read by; the rest is
// alphabetical, so a property keeps its place while the entity is edited.
const properties = computed(() => {
  const skip = new Set(props.skip ?? [])
  const keys = Object.keys(props.entity.properties).filter((key) => !skip.has(key))
  const label = (key: string) => propertyLabel(props.vocab, key, shapeRule(props.shape, key))
  return keys.sort((a, b) => {
    if (a === 'name') return -1
    if (b === 'name') return 1
    return label(a).localeCompare(label(b), 'en')
  })
})

// A row names a red error once it was edited or a save was tried; a fresh entity stays calm.
const touched = ref(new Set<string>())
watch(() => [props.entity.id, props.entity.properties] as const, ([id, now], [beforeId, before]) => {
  if (id !== beforeId) return void (touched.value = new Set())
  for (const key of new Set([...Object.keys(now), ...Object.keys(before)])) {
    if (JSON.stringify(now[key]) !== JSON.stringify(before[key])) touched.value.add(key)
  }
})

function issuesFor(property: string): LiveIssue[] {
  const found = (props.issues ?? []).filter(
    (issue) => issue.entityId === props.entity.id && issue.property === property,
  )
  return props.tried || touched.value.has(property) ? found : found.filter((issue) => issue.severity !== 'error')
}
</script>

<template>
  <div v-if="properties.length" class="divide-y divide-border-subtle" :class="ROW_LIST">
    <PropertyRow
      v-for="property in properties"
      :key="property"
      :draft="draft"
      :entity="entity"
      :property="property"
      :vocab="vocab"
      :issues="issuesFor(property)"
      :rule="shapeRule(shape, property)"
      @update="(next) => emit('update', next)"
      @select="(id) => emit('select', id)"
    />
  </div>
  <p v-else class="px-5 py-3.5 text-xs text-muted-foreground">
    Nothing described yet. Add a property to say something about this.
  </p>
</template>
