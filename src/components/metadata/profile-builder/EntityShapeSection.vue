<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import IconButton from '@/components/ui/IconButton.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Textarea from '@/components/ui/Textarea.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import PropertyRuleRow from './PropertyRuleRow.vue'
import PropertyTermPicker from './PropertyTermPicker.vue'
import ClassPropertyChecklist from './ClassPropertyChecklist.vue'
import EntityTypePicker from './EntityTypePicker.vue'
import { ChevronDown, Info, Settings2, Trash2 } from '@lucide/vue'
import { PROFILE_OBLIGATION_LABELS } from '@/lib/profiles/labels'
import { entityTypeLabel, entityTypeWords, typeIcon } from '@/lib/profiles/entityTypes'
import { isSchemaOrgUri } from '@/lib/profiles/propertyCatalog'
import { isDatasetType, normalizeTypeUri, termNameFromUri } from '@/lib/profiles/uri'
import type { DraftEntityRule, ProfileBuilder } from './useProfileBuilder'

// One reusable entity shape (plan 6.2): header with derived obligation and
// where it is used, conditional-copy framing for non-root shapes, the compact
// property rows, and the single Add-property picker. Shape metadata (label,
// description, custom type/class name, removal) sits behind a Details
// disclosure so the default surface stays rule-first.
const props = defineProps<{
  builder: ProfileBuilder
  entity: DraftEntityRule
  // Whether the rules start visible. An imported profile can define a dozen
  // shapes, and every one expanded turns the step into an unreadable scroll.
  defaultOpen?: boolean
}>()

const showDetails = ref(false)
const open = ref(props.defaultOpen ?? true)

// Index of the rule being dragged. Rows reorder as the pointer passes over them,
// so the list itself is the drop preview and no separate indicator is needed.
const dragIndex = ref<number | null>(null)
function dragOver(index: number) {
  if (dragIndex.value === null || dragIndex.value === index) return
  props.builder.moveProperty(props.entity, dragIndex.value, index)
  dragIndex.value = index
}

const isRoot = computed(() => props.entity.lock === 'full')
const isCustomType = computed(() => !isSchemaOrgUri(normalizeTypeUri(props.entity.type)))

const references = computed(() => props.builder.entityReferences(props.entity.type))
const derived = computed(() => props.builder.entityObligation(props.entity.type))
// An imported shape stands on its own in the file it came from, so it is not
// the "nothing links to it" case this note is about.
const isUnreferenced = computed(() =>
  !isRoot.value
  && !props.entity.imported
  && !isDatasetType(normalizeTypeUri(props.entity.type))
  && references.value.length === 0)

// A second Dataset-typed shape is emitted with sh:targetClass schema:Dataset,
// which also matches the crate root (lib/shacl/projection.ts).
const isSharedDataset = computed(() => !isRoot.value && isDatasetType(normalizeTypeUri(props.entity.type)))

const typeName = computed(() => entityTypeLabel(props.entity.type) || 'entity')

const rootEntity = computed(() => props.builder.entities.find((entity) => entity.lock === 'full') ?? props.builder.entities[0])

// A shape needing attention is never hidden: an empty one blocks saving, and an
// unreferenced one is the trap the warning below exists to surface.
const needsAttention = computed(() => !props.entity.properties.length || isUnreferenced.value)
const expanded = computed(() => open.value || needsAttention.value)

function referenceFromRoot() {
  if (rootEntity.value && rootEntity.value !== props.entity) {
    props.builder.addReferenceProperty(rootEntity.value, props.entity)
  }
}

// Two-step header delete: first click arms ("Remove shape?"), second removes;
// arming auto-resets so a stray click never deletes a shape and its rules.
const confirmingRemove = ref(false)
let confirmTimer: number | undefined
function requestRemove() {
  if (!confirmingRemove.value) {
    confirmingRemove.value = true
    window.clearTimeout(confirmTimer)
    confirmTimer = window.setTimeout(() => (confirmingRemove.value = false), 4000)
    return
  }
  window.clearTimeout(confirmTimer)
  const index = props.builder.entities.indexOf(props.entity)
  if (index >= 0) props.builder.removeEntity(index)
}

// Change the shape's type (any non-root shape, schema.org or custom). Rules
// stay; className re-derives (empty = derived for schema.org); the label only
// follows when it was empty or still the old type's default, so a custom label
// is never clobbered. Referencing properties keep their old target and the
// shape then shows the standard unreferenced hint until they are updated.
function changeType(choice: { uri: string; label: string }) {
  const oldDefault = entityTypeLabel(normalizeTypeUri(props.entity.type))
  const label = props.entity.label.trim()
  props.entity.type = choice.uri
  props.entity.className = isSchemaOrgUri(choice.uri) ? '' : termNameFromUri(choice.uri)
  if (!label || label === oldDefault) props.entity.label = choice.label
}
</script>

<template>
  <section :id="`shape-${entity.uid}`" class="scroll-mt-20 border-b border-border-subtle">
    <header class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-subtle px-5 py-3">
      <button
        type="button"
        class="flex items-center gap-3 text-left"
        :aria-expanded="expanded"
        :aria-label="`${expanded ? 'Collapse' : 'Expand'} ${entity.label || 'this shape'}`"
        @click="open = !expanded"
      >
        <IconTile :icon="typeIcon([entity.type], isRoot)" size="sm" />
        <Tooltip label="An entity shape holds the rules for one kind of thing. Every property that references that type reuses this one shape.">
          <h4 data-tour="profile-shape" data-tutorial="profile-shape" class="type-card-title">{{ entity.label || 'Untitled entity' }}</h4>
        </Tooltip>
      </button>
      <span v-if="!isRoot" class="text-xs text-muted-foreground">{{ entityTypeWords(entity.type) }}</span>
      <span class="text-xs text-muted-foreground">
        {{ entity.properties.length }} {{ entity.properties.length === 1 ? 'rule' : 'rules' }}
      </span>
      <Tooltip
        v-if="!isRoot && !isUnreferenced"
        :label="derived.via
          ? `Not chosen here: it follows the ${derived.via.valueName} rule on ${derived.via.entityLabel} that references this shape.`
          : 'Not chosen here: it follows the rules that reference this shape.'"
      >
        <span class="text-xs font-medium text-foreground">{{ PROFILE_OBLIGATION_LABELS[derived.obligation].label }}</span>
      </Tooltip>
      <span
        v-for="reference in references"
        :key="`${reference.entityLabel}-${reference.valueName}`"
        data-tour="profile-reference" data-tutorial="profile-reference"
        class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
      >
        via {{ reference.valueName }} on {{ reference.entityLabel }}
      </span>
      <span class="flex-1"></span>
      <Button v-if="expanded" type="button" variant="ghost" size="sm" class="text-muted-foreground" :aria-expanded="showDetails" @click="showDetails = !showDetails">
        <Settings2 class="size-3.5" /> <span class="max-sm:sr-only">Details</span>
      </Button>
      <Button
        v-if="!isRoot"
        type="button"
        variant="ghost"
        size="sm"
        :class="confirmingRemove ? 'text-destructive' : 'text-muted-foreground hover:text-destructive'"
        :aria-label="confirmingRemove ? 'Confirm removing this shape' : `Remove ${entity.label || 'this shape'}`"
        @click="requestRemove"
      >
        <Trash2 class="size-3.5" /><span v-if="confirmingRemove">Remove shape?</span>
      </Button>
      <IconButton :label="expanded ? 'Close' : 'Open'" :aria-expanded="expanded" @click="open = !expanded"><ChevronDown class="size-4 transition-transform" :class="expanded ? 'rotate-180' : ''" /></IconButton>
    </header>

    <p v-if="!isRoot && expanded" class="border-b border-border-subtle px-5 py-2 text-xs text-muted-foreground">
      Applied when a {{ entity.label || entityTypeLabel(entity.type) }} is described; it does not require one to exist on its own.
    </p>

    <div v-if="showDetails && expanded" class="grid gap-3 border-b border-border-subtle px-5 py-4 sm:grid-cols-2">
      <div>
        <label class="text-xs font-medium text-muted-foreground">Label</label>
        <Input v-model="entity.label" class="mt-0.5" :disabled="isRoot" />
      </div>
      <div v-if="isCustomType">
        <Tooltip label="The short name this custom type gets in the generated files, e.g. Specimen. It must stay distinct from every property name.">
          <label class="text-xs font-medium text-muted-foreground">Class name</label>
        </Tooltip>
        <Input v-model="entity.className" class="mt-0.5" placeholder="e.g. Specimen" />
      </div>
      <div class="sm:col-span-2">
        <label class="text-xs font-medium text-muted-foreground">Type</label>
        <p class="mt-0.5 break-all font-mono text-xs text-muted-foreground">{{ normalizeTypeUri(entity.type) }}</p>
        <div v-if="!isRoot" class="mt-1.5">
          <EntityTypePicker :builder="builder" button-label="Change type" @pick="changeType" />
        </div>
        <p v-if="!isRoot" class="mt-1 text-xs text-muted-foreground">
          Changing the type keeps the rules below. Properties referencing the old type keep their target until you update them; this shape then shows as unreferenced.
        </p>
      </div>
      <div class="sm:col-span-2">
        <label class="text-xs font-medium text-muted-foreground">Description</label>
        <Textarea v-model="entity.description" class="mt-0.5" rows="2" :disabled="isRoot" />
      </div>
    </div>

    <Notice
      v-if="isUnreferenced"
      tone="info"
      class="flex flex-wrap items-center gap-2 rounded-none border-0 border-b px-4 py-2 text-xs"
     :icon="false">
      <Info class="size-3.5 shrink-0" />
      <span>
        No property asks for a {{ typeName }} yet. Datasets get no {{ typeName }} field from this
        profile, but any {{ typeName }} they do describe is still checked against these rules.
      </span>
      <Button v-if="rootEntity && rootEntity !== entity" type="button" variant="outline" size="sm" @click="referenceFromRoot">
        Reference it from {{ rootEntity.label || 'the Root dataset' }}
      </Button>
    </Notice>

    <Notice
      v-else-if="isSharedDataset"
      tone="info"
      class="flex flex-wrap items-center gap-2 rounded-none border-0 border-b px-4 py-2 text-xs"
     :icon="false">
      <Info class="size-3.5 shrink-0" />
      <span>This shape targets every Dataset, including the root, so its rules also apply there.</span>
    </Notice>

    <div v-if="expanded" class="divide-y divide-border-subtle">
      <PropertyRuleRow
        v-for="(property, index) in entity.properties"
        :key="property.uid"
        :builder="builder"
        :entity="entity"
        :property="property"
        :index="index"
        :total="entity.properties.length"
        :dragging="dragIndex === index"
        @remove="builder.removeProperty(entity, index)"
        @move="(to: number) => builder.moveProperty(entity, index, to)"
        @grab="dragIndex = index"
        @over="dragOver(index)"
        @drop="dragIndex = null"
      />
      <p v-if="!entity.properties.length" class="px-5 py-4 text-sm font-medium text-foreground">No rules</p>
      <div data-tour="profile-add-property" data-tutorial="profile-add-property" class="flex flex-wrap items-start gap-2 px-5 py-3 [&>*:has(input)]:w-full">
        <PropertyTermPicker :builder="builder" :entity="entity" />
        <ClassPropertyChecklist :builder="builder" :entity="entity" />
      </div>
    </div>
  </section>
</template>
