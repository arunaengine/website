<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Select from '@/components/ui/Select.vue'
import Button from '@/components/ui/Button.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import PropertyRuleCard from './PropertyRuleCard.vue'
import { ArrowDown, ArrowUp, ChevronDown, CornerDownRight, GripVertical, ListPlus, Lock, Trash2 } from '@lucide/vue'
import { OBLIGATION_HELP, PROFILE_OBLIGATION_LABELS, PROFILE_VALUE_KIND_LABELS } from '@/lib/profiles/labels'
import { entityTypeLabel } from '@/lib/profiles/entityTypes'
import { normalizeTypeUri, sameSchemaOrgType } from '@/lib/profiles/uri'
import { obligationEditDisabled, obligationOptionsFor, type DraftEntityRule, type DraftPropertyRule, type ProfileBuilder } from './useProfileBuilder'
import type { ProfileObligation } from '@/lib/profiles/types'

// One compact, sentence-like rule row (plan 6.2): obligation, label, value/target
// summary, a link into the shared target shape for entity rules, and a
// disclosure that opens the full editor (PropertyRuleCard). The default surface
// carries only the primary decisions; everything else lives in the card.
const props = defineProps<{
  builder: ProfileBuilder
  entity: DraftEntityRule
  property: DraftPropertyRule
  // Position in the owning entity's rule list, so the row can offer reordering.
  index: number
  total: number
  dragging?: boolean
}>()
const emit = defineEmits<{
  (e: 'remove'): void
  (e: 'move', to: number): void
  (e: 'grab'): void
  (e: 'over'): void
  (e: 'drop'): void
}>()

const expanded = ref(false)
const rowEl = ref<HTMLElement | null>(null)

// A freshly inserted rule (picker, quick action) expands and scrolls into view.
watch(
  () => props.builder.highlightPropertyUid,
  async (uid) => {
    if (uid !== props.property.uid) return
    expanded.value = true
    await nextTick()
    rowEl.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  },
  { immediate: true },
)

// Mirror the RO-Crate baseline clamp in the UI: name/description are fixed
// MUST (select disabled), license/datePublished only offer MUST and SHOULD.
// Without this the select could show a choice normalize silently overrides.
const obligationDisabled = computed(() => obligationEditDisabled(props.property))
const obligationOptions = computed(() => obligationOptionsFor(props.property))

const obligationModel = computed<ProfileObligation>({
  get: () => props.property.obligation,
  set: (value) => {
    props.property.obligation = value
  },
})

const isEntityKind = computed(() => props.property.kind === 'entity')

// The shared shape this entity-valued rule points at, when the profile has one.
const targetRule = computed<DraftEntityRule | undefined>(() => {
  if (!isEntityKind.value) return undefined
  for (const target of props.property.entityTypes) {
    const uri = normalizeTypeUri(target)
    const match = props.builder.entities.find((entity) => sameSchemaOrgType(normalizeTypeUri(entity.type), uri))
    if (match) return match
  }
  return undefined
})

const targetLabel = computed(() => {
  const first = props.property.entityTypes[0]
  return targetRule.value?.label || (first ? entityTypeLabel(first) : 'entity')
})

const summary = computed(() => {
  const listSuffix = props.property.multipleValues || props.property.kind === 'keyword-list' ? ', list' : ''
  if (isEntityKind.value) {
    const extra = props.property.entityTypes.length > 1 ? ` +${props.property.entityTypes.length - 1}` : ''
    return `→ ${targetLabel.value}${extra}${listSuffix}`
  }
  return `${PROFILE_VALUE_KIND_LABELS[props.property.kind]}${listSuffix}`
})

const targetText = computed(() => (targetRule.value ? `${targetLabel.value} rules` : `Add ${targetLabel.value} rules`))
const targetTitle = computed(() => (targetRule.value ? `Go to the shared ${targetLabel.value} rules` : `Define the rules that apply when a new ${targetLabel.value} is described`))

// Reordering: the grip is the only drag source (native HTML5 drag, no library), with the whole row
// as its drag image and drop target. The arrow keys on the grip and the buttons of the open row do
// the same move. The owning section performs it.
const gripEl = ref<HTMLElement | null>(null)
async function onGripKey(event: KeyboardEvent) {
  const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
  if (!step) return
  event.preventDefault()
  const to = props.index + step
  if (to < 0 || to >= props.total) return
  emit('move', to)
  await nextTick()
  gripEl.value?.focus?.()
}
function onDragStart(event: DragEvent) {
  // Firefox starts a drag only when data is set; the payload itself is unused.
  event.dataTransfer?.setData('text/plain', String(props.property.uid))
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  if (rowEl.value) event.dataTransfer?.setDragImage(rowEl.value, 12, 12)
  emit('grab')
}

function scrollToShape(uid: number) {
  document.getElementById(`shape-${uid}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// Navigate to the shared target shape; create exactly one when none exists yet
// (plan Phase 3: one reusable shape per target type, navigation not copies).
async function goToTarget() {
  const existing = targetRule.value
  if (existing) {
    scrollToShape(existing.uid)
    return
  }
  const first = props.property.entityTypes[0]
  if (!first) return
  props.builder.addEntityRuleForType(first, entityTypeLabel(first))
  await nextTick()
  const created = props.builder.entities.find((entity) =>
    sameSchemaOrgType(normalizeTypeUri(entity.type), normalizeTypeUri(first)),
  )
  if (created) scrollToShape(created.uid)
}
</script>

<template>
  <div
    ref="rowEl"
    class="transition-opacity"
    :class="dragging ? 'opacity-40' : ''"
    @dragenter.prevent="emit('over')"
    @dragover.prevent
    @drop.prevent="emit('drop')"
  >
    <div class="flex min-h-12 items-center gap-2 px-5 py-1.5 sm:pl-3">
      <button
        ref="gripEl"
        type="button"
        class="cursor-grab rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:cursor-grabbing max-sm:hidden"
        draggable="true"
        :aria-label="`Move ${property.label || 'rule'}`"
        title="Drag to reorder, or press the up and down arrow keys"
        aria-keyshortcuts="ArrowUp ArrowDown"
        @dragstart="onDragStart"
        @dragend="emit('drop')"
        @keydown="onGripKey"
      >
        <GripVertical class="size-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="flex min-w-0 flex-1 items-baseline gap-x-2 py-1 text-left max-sm:flex-col"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        <span class="max-w-full truncate text-sm font-medium text-foreground">{{ property.label || 'Untitled property' }}</span>
        <span class="max-w-full truncate text-xs text-muted-foreground">{{ summary }}</span>
      </button>
      <button
        v-if="isEntityKind && property.entityTypes.length"
        type="button"
        class="hidden shrink-0 items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground sm:flex"
        :title="targetTitle"
        @click="goToTarget"
      >
        <component :is="targetRule ? CornerDownRight : ListPlus" class="size-3" /> {{ targetText }}
      </button>
      <Tooltip :label="OBLIGATION_HELP">
        <div data-tour="profile-obligation" data-tutorial="profile-obligation" class="shrink-0">
          <!-- A level the RO-Crate baseline fixes is no choice, so it is plain text. -->
          <span v-if="obligationDisabled" class="flex h-7 w-[132px] items-center justify-between px-3 text-xs text-foreground" title="Fixed by the RO-Crate baseline">
            {{ PROFILE_OBLIGATION_LABELS[property.obligation].label }} <Lock class="size-3.5 text-muted-foreground" aria-hidden="true" />
          </span>
          <Select
            v-else
            v-model="obligationModel"
            :options="obligationOptions"
            class="h-7 w-[132px] text-xs"
            :aria-label="`Obligation for ${property.label || 'untitled property'}`"
          />
        </div>
      </Tooltip>
      <button
        type="button"
        class="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
        :aria-expanded="expanded"
        :aria-label="expanded ? 'Collapse details' : 'Edit details'"
        @click="expanded = !expanded"
      >
        <ChevronDown class="size-4 transition-transform" :class="expanded ? 'rotate-180' : ''" />
      </button>
    </div>

    <div v-if="expanded" class="border-t border-border-subtle bg-muted/25 px-5 py-4">
      <PropertyRuleCard
        :builder="builder"
        :property="property"
        :entity-type-name="entityTypeLabel(entity.type)"
        :owner-type="entity.type"
        :slug="builder.slug"
        @remove="emit('remove')"
      />
      <div class="mt-3 flex flex-wrap items-center gap-2 empty:hidden">
        <Button v-if="isEntityKind && property.entityTypes.length" type="button" variant="outline" size="sm" class="sm:hidden" :title="targetTitle" @click="goToTarget">
          <component :is="targetRule ? CornerDownRight : ListPlus" class="size-3.5" /> {{ targetText }}
        </Button>
        <Button v-if="index > 0" type="button" variant="outline" size="sm" @click="emit('move', index - 1)"><ArrowUp class="size-3.5" /> Move up</Button>
        <Button v-if="index < total - 1" type="button" variant="outline" size="sm" @click="emit('move', index + 1)"><ArrowDown class="size-3.5" /> Move down</Button>
        <Button v-if="!property.lock" type="button" variant="outline" size="sm" class="sm:ml-auto" :aria-label="`Remove ${property.label || 'property'}`" @click="emit('remove')">
          <Trash2 class="size-3.5" /> Remove
        </Button>
      </div>
    </div>
  </div>
</template>
