<script setup lang="ts">
// The releases of a GitHub repository, read in one request when the repository is chosen, newest
// first with the newest chosen. A branch or commit is named in the text field, which is also all
// that is left when the releases cannot be read.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { listReleases, type Release, type Repository } from '@/lib/workflows/github'
import { errorMessage } from '@/lib/utils'

const props = defineProps<{ repository: Repository | null; label: string; modelValue: string }>()
// `reading` tells the page a read is running, so a check waits for the release it picks.
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void; (e: 'reading', running: boolean): void }>()

// Git refs cannot hold a colon, so this never names a release.
const OTHER = ':other'
const releases = ref<Release[] | null>(null)
const failed = ref<string | null>(null)
const choice = ref(OTHER)
let controller: AbortController | null = null

async function load(where: Repository | null) {
  controller?.abort()
  releases.value = null
  failed.value = null
  choice.value = OTHER
  emit('update:modelValue', '')
  if (!where) return
  const own = (controller = new AbortController())
  emit('reading', true)
  try {
    const found = await listReleases(where, fetch, own.signal)
    if (own !== controller) return
    releases.value = found
    const newest = found.find((release) => !release.prerelease) ?? found[0]
    if (newest) choose(newest.tag)
  } catch (cause) {
    if (own === controller && !own.signal.aborted) failed.value = errorMessage(cause)
  } finally {
    if (own === controller) emit('reading', false)
  }
}
watch(() => (props.repository ? `${props.repository.owner}/${props.repository.repo}` : ''), () => void load(props.repository), { immediate: true })
onBeforeUnmount(() => {
  controller?.abort()
  emit('reading', false)
})

function choose(value: string) {
  choice.value = value
  emit('update:modelValue', value === OTHER ? '' : value)
}

const newest = computed(() => (releases.value ?? []).find((release) => !release.prerelease)?.tag)
const options = computed(() => [
  ...(releases.value ?? []).map((release) => ({ value: release.tag, label: `${release.tag}${release.tag === newest.value ? ', newest' : release.prerelease ? ', pre-release' : ''}` })),
  { value: OTHER, label: 'A branch or commit' },
])
const named = computed(() => (props.repository ? `${props.repository.owner}/${props.repository.repo}` : ''))
</script>

<template>
  <div v-if="repository" class="space-y-2 text-xs">
    <p v-if="releases === null && !failed" class="flex items-center gap-2 text-muted-foreground"><Spinner label="Reading releases" /> Reading the releases from GitHub…</p>
    <label v-else-if="releases?.length" class="block space-y-1 font-medium text-foreground">
      {{ label }}
      <Select :model-value="choice" :options="options" :aria-label="label" @update:model-value="choose" />
    </label>
    <p v-else-if="releases" class="text-muted-foreground" data-no-releases>{{ named }} has no releases. Without a branch or commit, the default branch is taken.</p>
    <p v-else class="text-muted-foreground" data-releases-failed>The releases could not be read. {{ failed }}</p>
    <label v-if="releases !== null || failed" v-show="choice === OTHER" class="block space-y-1 font-medium text-foreground">
      Branch, tag or commit
      <Input :model-value="modelValue" placeholder="Default branch" class="font-mono" @update:model-value="(value: string | number) => emit('update:modelValue', String(value).trim())" />
    </label>
  </div>
</template>
