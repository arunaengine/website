<script setup lang="ts">
// Workflow files from this computer: the chooser, then the files with their sizes, the entry
// file and the language its name names. The files are read as text and sent as they are.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import { usePagedList } from '@/composables/usePagedList'
import { apiErrorMessage } from '@/lib/api'
import { MAX_SOURCE_BYTES } from '@/lib/workflows/github'
import { findEntry, languageOf, type PickedFiles } from '@/lib/workflows/importFiles'
import { formatCount } from '@/lib/formatCount'
import { formatBytes } from '@/lib/utils'

// `fixed`: the language is the workflow's, as for a new version, so it is not asked.
const props = defineProps<{ modelValue: PickedFiles | null; languages: { value: string; label: string }[]; fixed?: boolean }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: PickedFiles): void }>()

const readError = ref<string | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const files = computed(() => props.modelValue?.files ?? [])
const bytes = computed(() => files.value.reduce((sum, file) => sum + file.size, 0))
const pager = usePagedList(files)

async function pickFiles(event: Event) {
  const input = event.target as HTMLInputElement
  readError.value = null
  try {
    const picked = await Promise.all([...(input.files ?? [])].map(async (file) => ({ path: file.webkitRelativePath || file.name, content: await file.text(), size: file.size })))
    if (!picked.length) return
    const entry = findEntry(picked.map((file) => file.path)) ?? picked[0]!.path
    emit('update:modelValue', { files: picked, entry, language: languageOf(entry) ?? '' })
  } catch (cause) {
    readError.value = apiErrorMessage(cause)
  }
}

function choose(change: Partial<PickedFiles>) {
  if (props.modelValue) emit('update:modelValue', { ...props.modelValue, ...change })
}
</script>

<template>
  <div class="space-y-3">
    <div>
      <h3 class="text-sm font-semibold text-foreground">Files from this computer</h3>
      <p class="mt-0.5 text-xs text-muted-foreground">One workflow file, or the files of one workflow with its entry file. At most {{ formatBytes(MAX_SOURCE_BYTES) }} together.</p>
    </div>
    <label class="block space-y-1 text-xs font-medium text-foreground" :class="modelValue ? 'sr-only' : ''">
      Workflow files
      <input ref="fileInput" type="file" multiple class="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5 file:text-xs" @change="pickFiles" />
    </label>
    <Notice v-if="readError" tone="error">{{ readError }}</Notice>
    <template v-if="modelValue">
      <div class="space-y-1 text-xs">
        <span class="font-medium text-foreground">Workflow files</span>
        <div class="flex flex-wrap items-center gap-3">
          <span class="text-muted-foreground">{{ files.length === 1 ? '1 file' : `${formatCount(files.length)} files` }}, {{ formatBytes(bytes) }}</span>
          <Button variant="outline" size="sm" @click="fileInput?.click()">Choose other files</Button>
        </div>
      </div>
      <ul class="divide-y divide-border-subtle rounded-md border border-border text-xs">
        <li v-for="file in pager.shown.value" :key="file.path" class="flex gap-3 px-3 py-1.5">
          <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ file.path }}</span>
          <span class="shrink-0 whitespace-nowrap text-muted-foreground">{{ formatBytes(file.size) }}</span>
        </li>
      </ul>
      <ListPager v-if="pager.paged.value" v-model:page="pager.page.value" v-model:page-size="pager.pageSize.value" :total="pager.total.value" />
      <div class="grid gap-3 sm:grid-cols-2">
        <label v-if="files.length > 1" class="space-y-1 text-xs font-medium text-foreground">
          Entry file
          <Select
            :model-value="modelValue.entry"
            :options="files.map((file) => ({ value: file.path, label: file.path }))"
            aria-label="Entry file"
            @update:model-value="(entry: string) => choose({ entry, language: languageOf(entry) ?? modelValue?.language ?? '' })"
          />
        </label>
        <label v-if="!fixed" class="space-y-1 text-xs font-medium text-foreground">
          Language
          <Select :model-value="modelValue.language" :options="languages" placeholder="Choose a language" aria-label="Language" @update:model-value="(language: string) => choose({ language })" />
        </label>
      </div>
    </template>
  </div>
</template>
