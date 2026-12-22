<script setup lang="ts">
// The builder's four parts as numbered steps. By hand the open part shows its fields, a part that is
// done says what was chosen in one line, a later part waits. With the assistant every part reads as
// its line, and Change opens it by hand.
import { computed } from 'vue'
import Button from '@/components/ui/Button.vue'
import Select from '@/components/ui/Select.vue'
import { PARTS, accessWords } from '@/lib/applets/steps'
import type { AppletAccess } from '@/lib/api/applets'
import { Pencil } from '@lucide/vue'
import DataFields from './DataFields.vue'
import LookFields from './LookFields.vue'
import NameFields from './NameFields.vue'
import { useBuilderPage } from './page'

const props = defineProps<{ taken?: boolean; locked?: boolean }>()
const { builder, done, words, groupName, change } = useBuilderPage()
const draft = builder.draft
const guided = computed(() => draft.way === 'guided')
const accessOptions = computed(() => Object.entries(accessWords(groupName.value)).map(([value, label]) => ({ value, label })))

function open(index: number) {
  draft.way = 'hand'
  draft.open = index
  draft.reach = Math.max(draft.reach, index)
}
function next(index: number) {
  open(Math.min(PARTS.length - 1, index + 1))
}
const state = (index: number) => {
  if (!guided.value && !props.locked && index === draft.open) return 'open'
  return (index <= draft.reach || guided.value || props.locked) && done(index) ? 'done' : 'later'
}
</script>

<template>
  <ol class="divide-y divide-border-subtle" data-builder-parts>
    <li v-for="(part, index) in PARTS" :key="part.key" class="py-4 first:pt-0 last:pb-0" :aria-current="state(index) === 'open' ? 'step' : undefined" :data-builder-part="part.key">
      <div class="flex items-center gap-3">
        <span
          class="flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold"
          :class="state(index) === 'done' ? 'border-primary bg-primary text-primary-foreground' : state(index) === 'open' ? 'border-primary text-primary' : 'border-border text-muted-foreground'"
          aria-hidden="true"
        >{{ index + 1 }}</span>
        <h3 class="min-w-0 flex-1 text-sm font-semibold" :class="state(index) === 'later' ? 'text-muted-foreground' : 'text-foreground'">{{ part.head }}</h3>
        <Button v-if="state(index) === 'done' && !locked" variant="outline" size="sm" :aria-label="`Change ${part.head.toLowerCase()}`" @click="open(index)"><Pencil class="size-3.5" /> Change</Button>
      </div>
      <div class="mt-2 pl-9">
        <template v-if="state(index) === 'open'">
          <p class="mb-3 text-xs text-muted-foreground">{{ part.help }}</p>
          <DataFields v-if="index === 0" />
          <LookFields v-else-if="index === 1" />
          <div v-else-if="index === 2" class="space-y-2">
            <label class="block max-w-sm space-y-1 text-xs font-medium text-foreground">Who may open it<Select :model-value="draft.spec.access" :options="accessOptions" aria-label="Who may open it" data-builder-access @update:model-value="(value: string) => change('access', { access: value as AppletAccess })" /></label>
            <p class="text-xs text-muted-foreground">It takes effect with the first approval. Until then only you and approvers can open it.</p>
          </div>
          <NameFields v-else :taken="props.taken" />
          <Button v-if="index < PARTS.length - 1" variant="outline" size="sm" class="mt-4" :disabled="!done(index)" data-builder-continue @click="next(index)">Continue</Button>
        </template>
        <p v-else-if="state(index) === 'done'" class="text-sm text-foreground" data-builder-line>{{ words(index) }}</p>
        <p v-else class="text-xs text-muted-foreground">{{ part.help }}</p>
      </div>
    </li>
  </ol>
</template>
