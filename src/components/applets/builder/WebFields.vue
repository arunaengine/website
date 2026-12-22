<script setup lang="ts">
// The files of a web app: the starter app, or a folder of the person's own with an index.html. What
// an own folder holds is read here and saved with the applet; the Source tab edits it afterwards.
import { computed, ref } from 'vue'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import Button from '@/components/ui/Button.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { MAX_BODY } from '@/lib/applets/page'
import { appFiles } from '@/lib/applets/steps'
import { contentBytes, FIRST_PAGE, folderFiles } from '@/lib/applets/web'
import { formatBinary } from '@/lib/utils'
import { FolderOpen, Undo2 } from '@lucide/vue'
import { useBuilderPage } from './page'

const { builder, change } = useBuilderPage()
const own = computed(() => builder.draft.files !== null)
// The first page leads, the rest follows by name.
const files = computed(() => Object.entries(appFiles(builder.draft))
  .map(([path, content]) => ({ path, bytes: contentBytes(content) }))
  .sort((left, right) => Number(right.path === FIRST_PAGE) - Number(left.path === FIRST_PAGE) || left.path.localeCompare(right.path)))
const total = computed(() => files.value.reduce((sum, file) => sum + file.bytes, 0))
const page = ref(1)
const pageSize = ref(10)
const shown = computed(() => files.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

const folderSupported = typeof HTMLInputElement !== 'undefined' && 'webkitdirectory' in HTMLInputElement.prototype
const input = ref<HTMLInputElement | null>(null)
const reading = ref(false)
const problem = ref<string | null>(null)
let picking = 0

async function take(folder: Awaited<ReturnType<typeof folderFiles>> | null) {
  problem.value = typeof folder === 'string' ? folder : await change('files', { folder })
  page.value = 1
}

async function pickFolder() {
  const chosen = [...(input.value?.files ?? [])]
  if (input.value) input.value.value = ''
  if (!chosen.length) return
  const id = ++picking
  reading.value = true
  problem.value = null
  const read = await folderFiles(chosen.map((file) => ({ path: file.webkitRelativePath || file.name, size: file.size, read: () => file.arrayBuffer() })), MAX_BODY)
    .catch(() => 'The folder could not be read. Choose it again.')
  if (id !== picking) return
  reading.value = false
  await take(read)
}

function useStarter() {
  picking++
  reading.value = false
  void take(null)
}
</script>

<template>
  <div class="space-y-3" data-builder-web>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 class="type-card-title">{{ own ? 'Your files' : 'Starter app' }}</h3>
        <p class="mt-0.5 text-[13px] leading-[18px] tabular-nums text-muted-foreground">{{ files.length }}&nbsp;{{ files.length === 1 ? 'file' : 'files' }}, {{ formatBinary(total) }}</p>
      </div>
      <div class="flex gap-2">
        <Button v-if="own" variant="outline" size="sm" data-builder-starter @click="useStarter"><Undo2 class="size-3.5" /> Starter app</Button>
        <Button v-if="folderSupported" variant="outline" size="sm" :disabled="reading" data-builder-folder title="A folder with an index.html" @click="input?.click()">
          <Spinner v-if="reading" label="Reading the folder" class="size-3.5 text-current" /><FolderOpen v-else class="size-3.5" /> Choose folder
        </Button>
        <input ref="input" type="file" webkitdirectory class="hidden" aria-label="Folder of the app" @change="pickFolder" />
      </div>
    </div>
    <Notice v-if="problem" tone="error" role="alert">{{ problem }}</Notice>
    <div class="overflow-hidden rounded-xl border border-border-subtle">
      <ul class="divide-y divide-border-subtle" aria-label="Files of the app">
        <li v-for="file in shown" :key="file.path" class="flex items-center gap-3 px-4 py-2.5 text-sm">
          <ObjectIcon :name="file.path" class="size-4 shrink-0" />
          <span class="min-w-0 flex-1 truncate" :title="file.path">{{ file.path }}</span>
          <span class="shrink-0 text-xs tabular-nums text-muted-foreground">{{ formatBinary(file.bytes) }}</span>
        </li>
      </ul>
      <ListPager v-if="files.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="files.length" class="border-t border-border-subtle" />
    </div>
  </div>
</template>
