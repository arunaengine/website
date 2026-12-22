<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Notice from '@/components/ui/Notice.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import { Globe, Users } from '@lucide/vue'
import { GROUP_PROFILE_HINT } from '@/lib/profiles/assignable'
import type { ProfileReferenceWarning } from '@/composables/useProfileReferences'
import type { ProfileBuilder } from './useProfileBuilder'

// The one place a profile's reach is chosen: the basics step edits it, the
// review step shows the same wording read-only with a way back.
const props = defineProps<{
  builder: ProfileBuilder
  readonly?: boolean
  /** What publishing opens to everyone: the whole bucket of the files, or their folder alone. */
  opens?: 'bucket' | 'folder'
  /** Datasets that declare this profile, when narrowing its reach would strand them. */
  referenceWarning?: ProfileReferenceWarning | null
}>()
const emit = defineEmits<{ (e: 'change'): void }>()
const builder = props.builder

// Names, then a count: a profile can be declared by more datasets than a notice
// should ever list.
const MAX_NAMES = 8
const listed = computed(() => props.referenceWarning?.datasets.slice(0, MAX_NAMES) ?? [])
const moreCount = computed(() => (props.referenceWarning?.datasets.length ?? 0) - listed.value.length)

// The group that receives the profile by its name, which the top bar of a phone may cut.
const group = computed(() => builder.groupOptions?.find((option) => option.value === builder.groupId)?.label ?? GROUP_PROFILE_HINT)
const OPTIONS = computed(() => [
  { value: false, label: 'Group only', hint: group.value, icon: Users },
  { value: true, label: 'Public', hint: '', icon: Globe },
])

const TOOLTIP = 'Public profiles are registered so any dataset can be validated against them. A group-only profile stays with its group.'
</script>

<template>
  <div data-tour="profile-visibility" data-tutorial="profile-visibility">
    <Tooltip v-if="!readonly" :label="TOOLTIP">
      <span class="text-xs font-medium text-foreground">Visibility</span>
    </Tooltip>
    <div v-else class="flex flex-wrap items-center gap-3">
      <IconTile :icon="builder.isPublic ? Globe : Users" size="sm" />
      <div class="min-w-0 flex-1">
        <p class="type-label">Visibility</p>
        <p class="text-sm font-medium text-foreground">{{ builder.isPublic ? 'Public' : 'Group only' }}</p>
        <p v-if="!builder.isPublic" class="text-[13px] leading-[18px] text-muted-foreground">{{ group }}</p>
      </div>
      <Button variant="outline" size="sm" @click="emit('change')">Change</Button>
    </div>

    <div v-if="!readonly" role="radiogroup" aria-label="Visibility" class="mt-1.5 grid gap-3 sm:grid-cols-2">
      <button
        v-for="option in OPTIONS"
        :key="String(option.value)"
        type="button"
        role="radio"
        :aria-checked="builder.isPublic === option.value"
        class="flex items-start gap-3 rounded-lg border px-4 py-3 text-left transition-colors hover:bg-muted/50"
        :class="builder.isPublic === option.value ? 'border-chosen-edge bg-chosen' : 'border-border'"
        @click="builder.isPublic = option.value"
      >
        <input type="radio" :checked="builder.isPublic === option.value" tabindex="-1" aria-hidden="true" class="pointer-events-none mt-2" />
        <IconTile :icon="option.icon" size="sm" />
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium text-foreground">{{ option.label }}</span>
          <span v-if="option.hint" class="mt-0.5 block text-xs text-muted-foreground">{{ option.hint }}</span>
          <span v-if="option.value" class="mt-0.5 block text-xs" :class="builder.isPublic ? 'font-medium text-status-warn' : 'text-foreground'">Every file in its {{ opens ?? 'bucket' }} becomes public</span>
        </span>
      </button>
    </div>

    <!-- Narrowing a public profile back to its group: the datasets that declare
         it, so the author sees whose next write this refuses. -->
    <Notice v-if="!readonly && referenceWarning" tone="warning" class="mt-2">
      <p>{{ referenceWarning.message }}</p>
      <ul v-if="listed.length" class="mt-1 list-disc space-y-0.5 pl-4">
        <li v-for="dataset in listed" :key="dataset.documentId">
          <RouterLink
            :to="{ name: 'dataset', params: { id: dataset.documentId } }"
            class="font-medium underline-offset-2 hover:underline"
          >{{ dataset.title }}</RouterLink>
          <span v-if="dataset.groupId && dataset.groupId === builder.groupId"> (this group, keeps working)</span>
        </li>
      </ul>
      <p v-if="moreCount > 0" class="mt-1">and {{ moreCount }} more</p>
      <p v-if="referenceWarning.incomplete" class="mt-1">
        Some nodes did not answer, so this list may be incomplete.
      </p>
    </Notice>
  </div>
</template>
