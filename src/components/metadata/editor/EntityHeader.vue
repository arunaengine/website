<script setup lang="ts">
import IconTile from '@/components/ui/IconTile.vue'
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuLabel from '@/components/ui/DropdownMenuLabel.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Popover from '@/components/ui/Popover.vue'
import TypeDialog from './TypeDialog.vue'
import { entityIcon } from './icons'
import {
  addValue,
  displayName,
  entityGroup,
  entityRor,
  findEntity,
  propertyTerm,
  referencesTo,
  removeEntity,
  renameEntity,
  setTypes,
  typeLabel,
  typeName,
  type CrateDraft,
  type DraftEntity,
} from '@/lib/crate/editor'
import { orphanedDataEntities } from '@/lib/crate/orphans'
import { linkReference, rootParts } from '@/lib/crate/references'
import { matchRorByName } from '@/lib/lookup/ror'
import { copyToClipboard, spaced, truncateMiddle } from '@/lib/utils'
import type { LookupHit } from '@/lib/lookup/types'
import type { VocabIndex } from '@/lib/profiles/vocabulary'
import { Copy, Ellipsis, FileJson2, Pencil, Plus, Search, Trash2, X } from '@lucide/vue'

const props = defineProps<{ draft: CrateDraft; entity: DraftEntity; vocab: VocabIndex | null }>()
const emit = defineEmits<{
  (e: 'update', draft: CrateDraft): void
  (e: 'select', entityId: string): void
}>()

const idEditing = ref(false)
const idDraft = ref('')
const typeOpen = ref(false)
const confirmRemove = ref(false)

const group = computed(() => entityGroup(props.draft, props.entity))
// A new dataset has no id yet: the node mints one when it is created.
const datasetId = computed(() => (group.value === 'root' ? props.draft.documentId ?? '' : ''))
const uses = computed(() => referencesTo(props.draft, props.entity.id).map((use) => ({
  ...use,
  name: displayName(findEntity(props.draft, use.entityId)) || use.entityId,
  label: propertyTerm(props.vocab, use.property)?.label ?? use.property,
})))

// The node refuses a data entity no hasPart chain reaches, so the two ways out
// sit on the entity itself.
const stranded = computed(() =>
  orphanedDataEntities(props.draft).some((entity) => entity.id === props.entity.id))

function linkAsPart() {
  const target = rootParts(props.draft)
  emit('update', linkReference(props.draft, target.entityId, target.property, props.entity.id))
}

function startIdEdit() {
  idDraft.value = props.entity.id
  idEditing.value = true
}

function commitId() {
  idEditing.value = false
  const next = idDraft.value.trim()
  if (!next || next === props.entity.id) return
  emit('update', renameEntity(props.draft, props.entity.id, next))
  emit('select', next)
}

function addType(type: string) {
  emit('update', setTypes(props.draft, props.entity.id, [...props.entity.types, type]))
}

function remove() {
  confirmRemove.value = false
  emit('update', removeEntity(props.draft, props.entity.id).draft)
  emit('select', props.draft.entities[0]?.id ?? '')
}

const rorBusy = ref(false)
const rorHit = ref<LookupHit | null>(null)
const rorNote = ref('')
const needsRor = computed(() =>
  props.entity.types.some((type) => typeLabel(type) === 'Organization') && !entityRor(props.entity))

watch(() => props.entity.id, () => {
  rorHit.value = null
  rorNote.value = ''
})

async function findRor() {
  rorBusy.value = true
  rorNote.value = ''
  rorHit.value = null
  try {
    rorHit.value = await matchRorByName(displayName(props.entity))
    if (!rorHit.value) rorNote.value = 'No confident ROR match for this name.'
  } catch {
    rorNote.value = 'ROR could not be reached.'
  } finally {
    rorBusy.value = false
  }
}

// The ROR joins the identifiers; the entity keeps the @id everything points at.
function applyRor() {
  const hit = rorHit.value
  rorHit.value = null
  if (hit) emit('update', addValue(props.draft, props.entity.id, 'identifier', { kind: 'url', value: hit.id }))
}
</script>

<template>
  <header class="mb-3 space-y-1.5">
    <div class="page-actions flex min-h-8 min-w-0 items-center gap-2.5">
      <IconTile :icon="group === 'root' ? FileJson2 : entityIcon(entity, false)" tone="aqua" size="xs" />
      <h2 class="type-section-title min-w-0 flex-1 break-words">
        {{ group === 'root' ? 'General' : displayName(entity) }}
      </h2>
      <Popover v-if="uses.length" align="start">
        <button
          type="button"
          class="chip h-6 shrink-0 hover:text-foreground"
          :aria-label="`Used by ${uses.length}`"
        >
          Used by {{ uses.length }}
        </button>
        <template #content>
          <ul class="space-y-1">
            <li v-for="use in uses" :key="`${use.entityId}:${use.property}:${use.index}`">
              <button
                type="button"
                class="w-full truncate rounded-sm px-1 py-1 text-left text-xs text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                @click="emit('select', use.entityId)"
              >
                {{ spaced([use.name, use.label]) }}
              </button>
            </li>
          </ul>
        </template>
      </Popover>
      <slot name="view" />
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="outline" size="icon" class="size-8 shrink-0" :aria-label="`Actions for ${group === 'root' ? 'this dataset' : displayName(entity)}`">
            <Ellipsis class="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-56">
          <DropdownMenuLabel>Type: {{ entity.types.map(typeName).join(', ') }}</DropdownMenuLabel>
          <DropdownMenuItem @click="typeOpen = true"><Plus class="size-3.5" /> Add type</DropdownMenuItem>
          <template v-if="entity.types.length > 1">
            <DropdownMenuItem
              v-for="type in entity.types"
              :key="type"
              :title="typeLabel(type)"
              @click="emit('update', setTypes(draft, entity.id, entity.types.filter((candidate) => candidate !== type)))"
            >
              <X class="size-3.5" /> Remove type {{ typeName(type) }}
            </DropdownMenuItem>
          </template>
          <DropdownMenuItem v-if="needsRor" :disabled="rorBusy" @click="findRor"><Search class="size-3.5" /> {{ rorBusy ? 'Searching ROR' : 'Find ROR' }}</DropdownMenuItem>
          <DropdownMenuItem v-if="datasetId" @click="copyToClipboard(datasetId)"><Copy class="size-3.5" /> Copy dataset ID</DropdownMenuItem>
          <template v-if="group !== 'root'">
            <DropdownMenuItem @click="startIdEdit"><Pencil class="size-3.5" /> Edit identifier</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem class="text-destructive focus:text-destructive" @click="uses.length ? (confirmRemove = true) : remove()"><Trash2 class="size-3.5" /> Remove from dataset</DropdownMenuItem>
          </template>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>

    <div v-if="group !== 'root'" class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
      <span>{{ entity.types.map(typeName).join(', ') }}</span>
      <Input
        v-if="idEditing"
        v-model="idDraft"
        class="h-8 w-72 max-w-full font-mono text-xs"
        aria-label="Identifier"
        @keydown.enter="commitId"
        @blur="commitId"
      />
      <span v-else class="hash min-w-0 truncate" :title="entity.id">{{ truncateMiddle(entity.id, 18, 10) }}</span>
    </div>
    <TypeDialog v-if="typeOpen" :open="typeOpen" :vocab="vocab" @update:open="(value) => (typeOpen = value)" @pick="addType" />

    <Notice v-if="rorHit" tone="info">
      {{ rorHit.label }}, {{ rorHit.id.replace('https://', '') }}
      <span class="mt-1 flex gap-2">
        <Button variant="outline" size="sm" @click="applyRor">Apply</Button>
        <Button variant="ghost" size="sm" @click="rorHit = null">Dismiss</Button>
      </span>
    </Notice>
    <Notice v-else-if="rorNote" tone="info">{{ rorNote }}</Notice>
    <Notice v-if="stranded" tone="warning">
      Nothing in this dataset holds {{ displayName(entity) }}. The node refuses a file it cannot
      reach from the dataset.
      <span class="mt-1 flex gap-2">
        <Button variant="outline" size="sm" @click="linkAsPart">Link as part</Button>
        <Button variant="ghost" size="sm" @click="remove">Remove</Button>
      </span>
    </Notice>

    <Notice v-if="confirmRemove" tone="warning">
      Removing this also drops {{ uses.length === 1 ? '1 reference' : `${uses.length} references` }} to it.
      <span class="mt-1 flex gap-2">
        <Button variant="outline" size="sm" @click="confirmRemove = false">Keep it</Button>
        <Button variant="destructive" size="sm" @click="remove">Remove anyway</Button>
      </span>
    </Notice>
  </header>
</template>
