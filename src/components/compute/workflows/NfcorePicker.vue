<script setup lang="ts">
// The nf-core pipelines, read from GitHub when this list first shows: search, pages of ten and
// one chosen pipeline. Only the parent fetches the files, when the person checks.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { usePagedList } from '@/composables/usePagedList'
import { nfcorePipelines, type Pipeline } from '@/lib/workflows/github'
import { errorMessage } from '@/lib/utils'
import { Circle, CircleDot } from '@lucide/vue'

const props = defineProps<{ picked: string }>()
const emit = defineEmits<{ (e: 'pick', pipeline: Pipeline): void }>()

const pipelines = ref<Pipeline[] | null>(null)
const failed = ref<string | null>(null)
const text = ref('')
let controller: AbortController | null = null

async function load() {
  controller?.abort()
  const own = (controller = new AbortController())
  pipelines.value = null
  failed.value = null
  try {
    const found = await nfcorePipelines(fetch, own.signal)
    if (own === controller) pipelines.value = found
  } catch (cause) {
    if (own === controller && !own.signal.aborted) failed.value = errorMessage(cause)
  }
}
onMounted(() => void load())
onBeforeUnmount(() => controller?.abort())

const shown = computed(() => {
  const needle = text.value.trim().toLowerCase()
  return (pipelines.value ?? []).filter((pipeline) => !needle || `${pipeline.name} ${pipeline.description}`.toLowerCase().includes(needle))
})
const pager = usePagedList(shown)
watch(text, () => (pager.page.value = 1))
</script>

<template>
  <div class="space-y-3">
    <label class="block max-w-sm space-y-1 text-xs font-medium text-foreground">
      Search
      <Input v-model="text" type="search" placeholder="Name or topic, for example variants" />
    </label>
    <p v-if="pipelines === null && !failed" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner label="Listing pipelines" /> Listing the nf-core pipelines from GitHub…</p>
    <Notice v-else-if="failed" tone="error" class="flex flex-wrap items-center gap-2">
      <span class="flex-1">{{ failed }}</span>
      <Button variant="outline" size="sm" @click="load">Retry</Button>
    </Notice>
    <template v-else>
      <div class="overflow-x-auto">
        <table class="data-table">
          <thead>
            <tr>
              <th>Pipeline</th>
              <th class="hidden sm:table-cell">License</th>
              <th class="w-14"><span class="sr-only">Choose</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="pipeline in pager.shown.value" :key="pipeline.name" :aria-selected="pipeline.name === props.picked" :class="pipeline.name === props.picked ? 'bg-muted/50' : ''">
              <td class="max-w-0">
                <button type="button" class="block max-w-full truncate text-left font-medium text-foreground hover:underline" @click="emit('pick', pipeline)">{{ pipeline.name }}</button>
                <p class="mt-0.5 truncate text-xs text-muted-foreground" :title="pipeline.description">{{ pipeline.description || 'No description' }}</p>
              </td>
              <td class="hidden whitespace-nowrap text-[13px] sm:table-cell">{{ pipeline.license ?? 'Not stated' }}</td>
              <td class="text-right">
                <IconButton :label="pipeline.name === props.picked ? `${pipeline.name} is chosen` : `Choose ${pipeline.name}`" :aria-pressed="pipeline.name === props.picked" @click="emit('pick', pipeline)">
                  <CircleDot v-if="pipeline.name === props.picked" class="size-4 text-primary" />
                  <Circle v-else class="size-4" />
                </IconButton>
              </td>
            </tr>
            <tr v-if="!shown.length">
              <td colspan="3" class="py-4 text-center text-xs text-muted-foreground">No nf-core pipeline matches.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <ListPager v-if="pager.paged.value" v-model:page="pager.page.value" v-model:page-size="pager.pageSize.value" :total="pager.total.value" />
    </template>
  </div>
</template>
