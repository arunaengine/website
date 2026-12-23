<script setup lang="ts">
// The nf-core pipelines, read from GitHub when this list first shows: search, pages of ten and
// one chosen pipeline. Only the parent fetches the files, when the person checks.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { GitBranch } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { usePagedList } from '@/composables/usePagedList'
import { nfcorePipelines, type Pipeline } from '@/lib/workflows/github'
import { errorMessage } from '@/lib/utils'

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
    <Input v-model="text" type="search" placeholder="Search by name or topic" aria-label="Search" class="max-w-md" />
    <p v-if="pipelines === null && !failed" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner label="Listing pipelines" /> Loading pipelines</p>
    <Notice v-else-if="failed" tone="error" class="flex flex-wrap items-center gap-2">
      <span class="flex-1">{{ failed }}</span>
      <Button variant="outline" size="sm" @click="load">Retry</Button>
    </Notice>
    <template v-else>
      <div class="-mx-5 border-t border-border-subtle">
        <table class="data-table">
          <thead class="max-sm:hidden">
            <tr>
              <th class="w-14 pl-5 pr-0"><span class="sr-only">Choose</span></th>
              <th>Pipeline</th>
              <th class="hidden sm:table-cell">About</th>
              <th class="hidden pr-5 sm:table-cell">License</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="pipeline in pager.shown.value" :key="pipeline.name" :aria-selected="pipeline.name === props.picked" :class="['cursor-pointer', pipeline.name === props.picked ? 'bg-chosen outline outline-1 -outline-offset-1 outline-chosen-edge' : '']" @click="emit('pick', pipeline)">
              <td class="w-14 pl-4 pr-0">
                <IconButton :label="pipeline.name === props.picked ? `${pipeline.name} is chosen` : `Choose ${pipeline.name}`" :aria-pressed="pipeline.name === props.picked" @click.stop="emit('pick', pipeline)">
                  <input type="radio" :checked="pipeline.name === props.picked" tabindex="-1" aria-hidden="true" class="pointer-events-none" />
                </IconButton>
              </td>
              <td class="py-2.5 max-sm:pr-5 sm:whitespace-nowrap">
                <span class="flex items-center gap-3 max-sm:items-start"><IconTile :icon="GitBranch" size="sm" class="max-sm:hidden" /><span class="min-w-0">
                <!-- The tab names the source, so a row leaves it out. -->
                <button type="button" class="text-left font-medium text-foreground [overflow-wrap:anywhere] hover:underline" @click.stop="emit('pick', pipeline)"><span class="sr-only">nf-core/</span>{{ pipeline.name.replace(/^nf-core\//, '') }}</button>
                <!-- A phone has no columns: the description stands below the name with its license. -->
                <p class="mt-0.5 text-[13px] leading-[18px] text-muted-foreground sm:hidden">{{ pipeline.description || 'No description' }}<span class="mt-0.5 block">License: {{ pipeline.license ?? 'Not stated' }}</span></p>
                </span></span>
              </td>
              <td class="hidden w-full py-2.5 text-[13px] leading-[18px] text-muted-foreground sm:table-cell">{{ pipeline.description || 'No description' }}</td>
              <td class="hidden whitespace-nowrap pr-5 text-[13px] text-muted-foreground sm:table-cell">{{ pipeline.license ?? 'Not stated' }}</td>
            </tr>
            <tr v-if="!shown.length">
              <td colspan="4" class="py-4 text-center text-xs text-muted-foreground">No matching pipelines</td>
            </tr>
          </tbody>
        </table>
      </div>
      <ListPager v-if="pager.paged.value" v-model:page="pager.page.value" v-model:page-size="pager.pageSize.value" :total="pager.total.value" class="-mx-5 border-t border-border-subtle" :class="props.picked ? '' : '-mb-4'" />
    </template>
  </div>
</template>
