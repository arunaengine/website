<script lang="ts">
// Tab switches remount the row; one answer per dataset and session serves a minute.
type Answer = { url: string | null; layout: string | null; error: string | null }
const answers = new Map<string, Answer & { at: number }>()
const ANSWER_TTL_MS = 60_000
</script>

<script setup lang="ts">
// The Git commands of a dataset's repository. Nothing shows until the node answers;
// a node without Git or a reader without access shows no row.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAruna } from '@/composables/useAruna'
import { getGitRepository } from '@/lib/api'

const props = defineProps<{ documentId: string; canWrite?: boolean }>()
const { apiBaseUrl, authToken, sessionEpoch } = useAruna()

const cloneUrl = ref<string | null>(null)
const layout = ref<string | null>(null)
const failure = ref<string | null>(null)
const pending = ref(false)
// A writer also gets the steps of a draft: a push to another branch makes one.
const commands = computed(() => {
  const lines = [`git clone ${cloneUrl.value} ${props.documentId}`, `cd ${props.documentId}`, 'git lfs install']
  if (props.canWrite) lines.push('git switch -c draft/my-change', 'git add . && git commit -m "Describe the change"', 'git push origin draft/my-change')
  return lines.join('\n')
})
let generation = 0
// A pending snapshot is asked about again, with growing pauses, until it is finished.
let retry: ReturnType<typeof setTimeout> | undefined
const RETRY_MS = [2_000, 4_000, 8_000, 15_000]

onBeforeUnmount(() => {
  generation++
  clearTimeout(retry)
})

async function load(current: number, key: string, attempt: number) {
  try {
    const repository = await getGitRepository(props.documentId, { baseUrl: apiBaseUrl.value, token: authToken.value })
    if (current !== generation) return
    cloneUrl.value = repository.clone_url || null
    layout.value = repository.layout === 'arc' ? 'ARC' : repository.layout === 'rocrate' ? 'RO-Crate' : null
    failure.value = repository.error || null
    pending.value = repository.pending === true
    // A pending answer is not kept, so the next visit shows the finished state.
    if (!pending.value) {
      answers.set(key, { at: Date.now(), url: cloneUrl.value, layout: layout.value, error: failure.value })
      return
    }
    const pause = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]
    retry = setTimeout(() => {
      if (current === generation) void load(current, key, attempt + 1)
    }, pause)
  } catch {
    // Missing, refused or unavailable: the row stays hidden.
  }
}

watch(
  [() => props.documentId, sessionEpoch],
  async () => {
    const current = ++generation
    clearTimeout(retry)
    const key = `${sessionEpoch.value}:${apiBaseUrl.value}:${props.documentId}`
    const kept = answers.get(key)
    if (kept && Date.now() - kept.at < ANSWER_TTL_MS) {
      cloneUrl.value = kept.url
      layout.value = kept.layout
      failure.value = kept.error
      pending.value = false
      return
    }
    cloneUrl.value = null
    layout.value = null
    failure.value = null
    pending.value = false
    await load(current, key, 0)
  },
  { immediate: true },
)
</script>

<template>
  <div v-if="cloneUrl" class="space-y-2 border-t border-border-subtle px-5 py-4">
    <h3 class="flex items-center gap-2 text-sm font-medium text-foreground">
      Git repository <Badge v-if="layout" size="sm" variant="outline">{{ layout }}</Badge>
      <Spinner v-if="pending" label="Updating snapshot" show-label class="font-normal" />
    </h3>
    <p class="text-xs text-muted-foreground">
      {{ canWrite ? 'Clone, pull and push it with Git.' : 'Clone and pull it with Git.' }}
      <DocsLink topic="dataset-git" label="How to use Git with a dataset" />
    </p>
    <details>
      <summary class="cursor-pointer text-xs font-medium text-primary">Show Git commands</summary>
      <div class="mt-2 space-y-2">
        <p class="text-xs text-muted-foreground">Your Aruna token is the password.</p>
        <div class="flex items-start gap-2">
          <pre class="min-w-0 flex-1 whitespace-pre-wrap break-all rounded-md border border-border bg-muted/50 px-3 py-2 font-mono text-xs text-foreground">{{ commands }}</pre>
          <CopyButton :value="commands" label="Copy the Git commands" />
        </div>
        <p class="text-xs text-muted-foreground">
          <template v-if="canWrite">A push to main changes the live metadata at once. A push to another branch makes a draft that you merge in History.</template>
          Data files go to Git LFS, so install git-lfs first.
          <template v-if="canWrite">One push may add at most 4&nbsp;MiB of new Git objects.</template>
        </p>
      </div>
    </details>
    <Notice v-if="failure" tone="warning" title="The last change could not be turned into a new version">
      <p class="break-words">{{ failure }}</p>
    </Notice>
  </div>
</template>
