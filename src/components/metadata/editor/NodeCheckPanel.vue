<script setup lang="ts">
import { computed, type Component } from 'vue'
import Button from '@/components/ui/Button.vue'
import Spinner from '@/components/ui/Spinner.vue'
import type { ProfileValidationPreviewResponse } from '@/lib/api'
import { collectIssues, type WriteIssue } from '@/lib/crate/issues'
import type { CrateDraft } from '@/lib/crate/editor'
import { CircleCheck, CircleX, RefreshCw, TriangleAlert } from '@lucide/vue'

// The node validates the draft exactly as a save would, without saving. It runs on demand and once
// more before every save. `brief` is its verdict as an icon and a word in the save bar; the opened
// list of the bar says it in full, with the button that checks again.
const props = defineProps<{
  draft: CrateDraft
  /** The crate the check sends. */
  rocrate?: unknown
  profileName?: string | null
  /** The picked profile's own crate is still being fetched for its rules. */
  profileLoading?: boolean
  /** The picked profile's rules failed to load; the form runs without them. */
  profileError?: string | null
  previewResult?: ProfileValidationPreviewResponse | null
  previewRunning?: boolean
  /** The node could not answer yet and the check is being retried. */
  previewWaiting?: boolean
  previewError?: string | null
  previewUnavailable?: boolean
  writeIssues?: WriteIssue[]
  brief?: boolean
  /** Required fields are open, so nothing was sent and the bar counts them instead. */
  blocked?: boolean
}>()
const emit = defineEmits<{ (e: 'preview'): void; (e: 'retry-profile'): void }>()

const violations = computed(() => collectIssues(props.previewResult, props.writeIssues ?? [], props.draft)
  .filter((issue) => issue.severity === 'violation'))

const outcome = computed<'waiting' | 'checking' | 'rejected' | 'failed' | 'accepted' | 'none'>(() => {
  if (props.previewWaiting) return 'waiting'
  if (props.previewRunning) return 'checking'
  if (props.previewResult?.accepted === false || props.writeIssues?.length || violations.value.length) return 'rejected'
  if (props.previewResult) return 'accepted'
  if (props.previewUnavailable || props.previewError) return 'failed'
  return 'none'
})

// A node that does not know the picked profile checked the crate's structure only; saying "valid
// for" it would claim a check that never ran.
const line = computed<{ text: string; word?: string; rest?: string; tone: string; icon: Component | null }>(() => {
  const referenced = props.previewResult?.profile_iri || props.previewResult?.profile_id
  if (outcome.value === 'none') return { text: 'Not checked', tone: 'text-muted-foreground', icon: null }
  if (outcome.value === 'failed') {
    return { word: 'Not validated', text: `Could not validate: ${props.previewUnavailable ? 'Draft validation unavailable here' : props.previewError}`, tone: 'text-status-warn', icon: TriangleAlert }
  }
  if (outcome.value === 'rejected') {
    const count = Math.max(violations.value.length, 1)
    return { word: `${count} ${count === 1 ? 'problem' : 'problems'}`, text: `The node would reject this dataset: ${count} ${count === 1 ? 'problem' : 'problems'}`, tone: 'text-status-failed', icon: CircleX }
  }
  if (props.profileName && (props.previewResult?.state === 'not_profiled' || !referenced)) {
    return { word: 'Structure only', text: `Structure checked only. ${props.profileName} unchecked.`, tone: 'text-status-warn', icon: TriangleAlert }
  }
  return { text: referenced ? 'Valid' : 'Structure valid', rest: referenced ? ` for ${props.profileName || referenced}` : '', tone: 'text-status-ok', icon: CircleCheck }
})
</script>

<template>
  <span v-if="brief" data-tour="editor-validation" data-tutorial="dataset-check" class="inline-flex min-w-0 items-center text-xs font-medium empty:hidden">
    <span v-if="profileLoading || outcome === 'waiting' || outcome === 'checking'" class="inline-flex items-center gap-1.5 font-normal text-muted-foreground">
      <Spinner aria-hidden="true" /> {{ outcome === 'waiting' ? 'Awaiting validation…' : outcome === 'checking' ? 'Validating…' : 'Loading rules…' }}
    </span>
    <span v-else-if="profileError" class="inline-flex items-center gap-1.5 text-status-failed" :title="profileError"><CircleX class="size-3.5 shrink-0" aria-hidden="true" /> Rules not loaded</span>
    <span v-else-if="outcome !== 'none' || !blocked" class="inline-flex min-w-0 items-center gap-1.5" :class="line.tone" :title="`${line.text}${line.rest ?? ''}`">
      <component :is="line.icon" v-if="line.icon" class="size-3.5 shrink-0" aria-hidden="true" />
      <span>{{ line.word ?? line.text }}<span class="sr-only">{{ line.word ? `. ${line.text}` : line.rest }}</span></span>
    </span>
  </span>
  <div v-else class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
    <span v-if="profileLoading" class="inline-flex items-center gap-1.5 text-muted-foreground"><Spinner aria-hidden="true" /> Loading rules…</span>
    <span v-else-if="profileError" class="text-destructive">
      {{ profileError }}
      <Button variant="link" size="sm" class="h-auto p-0" @click="emit('retry-profile')">Try again</Button>
    </span>

    <span v-if="outcome === 'waiting' || outcome === 'checking'" class="inline-flex items-center gap-1.5 text-muted-foreground">
      <Spinner aria-hidden="true" /> {{ outcome === 'waiting' ? 'Awaiting validation…' : 'Validating…' }}
    </span>
    <span v-else class="inline-flex min-w-0 items-center gap-1.5 font-medium" :class="line.tone">
      <component :is="line.icon" v-if="line.icon" class="size-3.5 shrink-0" aria-hidden="true" />
      <span>{{ line.text }}{{ line.rest }}</span>
    </span>

    <Button
      v-if="!previewUnavailable"
      variant="outline"
      size="sm"
      class="h-7 px-2.5"
      :disabled="previewRunning && !previewWaiting"
      title="Check the draft without saving it"
      @click="emit('preview')"
    >
      <RefreshCw class="size-3.5" /> {{ outcome === 'none' ? 'Validate' : 'Recheck' }}
    </Button>
  </div>
</template>
