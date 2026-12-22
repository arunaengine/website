<script setup lang="ts">
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import { computed } from 'vue'
import Button from '@/components/ui/Button.vue'
import { entityIcon } from './icons'
import { displayName, findEntity, rootId, typeLabel, typeName, type CrateDraft } from '@/lib/crate/editor'
import { isHttpUrl, truncateMiddle } from '@/lib/utils'
import { Link2, Plus } from '@lucide/vue'

// A reference is one of four things: nothing yet, an entity of this crate, a
// URL outside it, or an identifier nothing answers to.
const props = defineProps<{
  draft: CrateDraft
  value: string
  label: string
  /** One picker owns this property: it is offered instead of Create and Link. */
  addLabel?: string
  /** The row's issue state, drawn on the linked value's border. */
  invalid?: 'error' | 'warning'
}>()
const emit = defineEmits<{
  (e: 'select', entityId: string): void
  (e: 'create'): void
  (e: 'link'): void
}>()

const target = computed(() => findEntity(props.draft, props.value))
// A license is a creative work to schema.org, which tells a reader nothing.
const kindText = computed(() => {
  const kind = (target.value?.types ?? []).filter((type) => typeLabel(type) !== 'CreativeWork').map(typeName).join(', ')
  // "Process run" names its kind already.
  return props.label.toLowerCase().split(/\s+/).includes(kind.toLowerCase()) ? '' : kind
})
const external = computed(() => !target.value && isHttpUrl(props.value))
const unresolved = computed(() => Boolean(props.value.trim()) && !target.value && !external.value)
const icon = computed(() => entityIcon(target.value, target.value?.id === rootId(props.draft)))
const tint = computed(() => {
  if (props.invalid === 'error') return 'border-destructive'
  return props.invalid === 'warning' ? 'border-mark-warn' : 'border-border'
})
</script>

<template>
  <div v-if="!value.trim()" class="flex items-center gap-2">
    <Button v-if="addLabel" variant="outline" size="sm" @click="emit('link')">
      <Plus class="h-3.5 w-3.5" /> {{ addLabel }}
    </Button>
    <template v-else>
      <Button variant="outline" size="sm" :aria-label="`Create ${label.toLowerCase()}`" @click="emit('create')">
        <Plus class="h-3.5 w-3.5" /> Create
      </Button>
      <Button variant="outline" size="sm" :aria-label="`Link ${label.toLowerCase()}`" @click="emit('link')">
        <Link2 class="h-3.5 w-3.5" /> Link
      </Button>
    </template>
  </div>

  <div v-else class="flex min-w-0 items-center gap-1">
    <button
      v-if="target"
      type="button"
      class="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md border bg-muted/30 px-2.5 py-1.5 text-left hover:bg-muted/60"
      :class="tint"
      :title="value"
      @click="emit('select', target.id)"
    >
      <ObjectIcon v-if="target.types.includes('File')" :name="displayName(target)" class="size-4" />
      <component :is="icon" v-else class="size-4 shrink-0 text-tone-neutral" />
      <span class="min-w-0 flex-1 break-words text-sm leading-5 text-foreground sm:truncate">{{ displayName(target) }}</span>
      <span v-if="kindText" :title="target.types.map(typeLabel).join(', ')" class="shrink-0 text-xs font-normal text-muted-foreground">{{ kindText }}</span>
    </button>
    <a
      v-else-if="external"
      :href="value"
      target="_blank"
      rel="noreferrer"
      class="flex h-9 min-w-0 flex-1 items-center px-2.5 text-sm text-primary hover:underline"
      :title="value"
    >
      <span class="min-w-0 truncate">{{ value }}</span>
    </a>
    <p
      v-else
      class="flex h-9 min-w-0 flex-1 items-center rounded-md border border-dashed border-mark-failed px-2.5 font-mono text-xs text-muted-foreground"
      :title="value"
    >
      {{ truncateMiddle(value, 24, 12) }}
    </p>

    <Button
      v-if="unresolved && !addLabel"
      variant="ghost"
      size="icon-sm"
      :aria-label="`Create the missing ${label}`"
      @click="emit('create')"
    >
      <Plus class="h-3.5 w-3.5" />
    </Button>
    <Button
      variant="ghost"
      size="icon-sm"
      :aria-label="`Change the ${label} link`"
      @click="emit('link')"
    >
      <Link2 class="h-3.5 w-3.5" />
    </Button>
  </div>
</template>
