<script setup lang="ts">
// The Source tab: the files of main, an editor for each text file, and one commit of the edits.
// A person who may not change the source reads the files only. Edits stay in this browser tab
// until they are committed; a moved main or no answer keeps every one of them.
import { computed, defineAsyncComponent, h, onBeforeUnmount, onMounted, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { mayEditSource } from '@/lib/applets/rights'
import { editorLanguage, lockedPath, servedFolder, type EditKind } from '@/lib/applets/source'
import { cn, formatBytes, truncateMiddle } from '@/lib/utils'
import { FileCode, GitCommitHorizontal, Plus, RefreshCw, Trash2, Undo2 } from '@lucide/vue'
import { useWorkspace } from '../workspace'
import CommitDialog from './CommitDialog.vue'
import NewFile from './NewFile.vue'
import { fileText, useSource } from './store'

const ScriptEditor = defineAsyncComponent({
  loader: () => import('@/components/compute/ScriptEditor.vue'),
  loadingComponent: { render: () => h('div', { class: 'grid h-24 place-items-center bg-field text-xs text-muted-foreground' }, 'Loading editor…') },
})

const workspace = useWorkspace()
const { applet, access, features } = workspace
const source = useSource(workspace)
const state = source.state
const editable = computed(() => mayEditSource(applet.value, access.value, features.value))
const paths = computed(() => [...new Set([...(state.value.read?.files.keys() ?? []), ...Object.keys(state.value.edits)])].sort())
const changes = computed(() => source.kinds.value.size)
const open = computed(() => (state.value.open ? { path: state.value.open, ...fileText(state.value, state.value.open) } : null))
const writable = computed(() => editable.value && open.value?.exists === true && open.value.text !== null && !lockedPath(open.value.path))
// Said once when the applet's files are not at the top, beside the Dataset's own files.
const served = computed(() => servedFolder(state.value.read?.files.keys() ?? []))
const foot = computed(() => [served.value ? `The applet's files are in ${served.value}/; its versions serve that folder.` : null, state.value.note, changes.value ? 'Your edits stay in this browser tab until you commit them.' : null, 'A commit makes no version. Build a draft or release the files for that.'].filter(Boolean).join(' '))
const KIND_WORDS: Record<EditKind, string> = { new: 'new', changed: 'changed', deleted: 'deleted' }

function edit(text: string) {
  const path = state.value.open
  if (!path || !writable.value) return
  const base = state.value.read?.files.get(path)
  if (base && base.text === text) delete state.value.edits[path]
  else state.value.edits[path] = text
}
function undo(path: string) {
  delete state.value.edits[path]
  if (!fileText(state.value, path).exists) state.value.open = paths.value.find((entry) => fileText(state.value, entry).exists) ?? null
}
function remove(path: string) {
  if (state.value.read?.files.has(path)) state.value.edits[path] = null
  else undo(path)
}
function add(path: string) {
  state.value.edits[path] = ''
  state.value.open = path
}

const adding = ref(false)
const committing = ref(false)

// Closing or reloading the browser tab would lose the edits, so the browser asks first.
function guard(event: BeforeUnloadEvent) {
  if (source.kinds.value.size) event.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', guard))
onBeforeUnmount(() => window.removeEventListener('beforeunload', guard))
</script>

<template>
  <section data-applet-source>
    <SectionHeading title="Source" :icon="FileCode" />
    <div v-if="applet.repository === null" class="surface">
      <EmptyState compact class="rounded-none border-0 shadow-none" title="This applet has no source" description="It was made without a source repository, so it takes no commits or builds. Its versions stay as they are." />
    </div>
    <div v-else-if="state.load === 'loading'" class="surface p-5"><Spinner label="Reading the source" show-label /></div>
    <Notice v-else-if="state.load === 'failed'" tone="error" title="The source is not known right now" class="flex flex-wrap items-center gap-2" data-applet-source-unread>
      <span class="flex-1">{{ state.error }}</span>
      <Button variant="outline" size="sm" @click="source.read(true)">Try again</Button>
    </Notice>
    <div v-else-if="state.read" class="surface overflow-hidden">
      <div class="flex flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-2.5">
        <span class="text-xs text-muted-foreground">Main at <span class="font-mono" :title="state.read.commit" data-applet-source-head>{{ truncateMiddle(state.read.commit, 7, 4) }}</span></span>
        <span class="flex-1" />
        <Button v-if="editable" variant="outline" size="sm" data-applet-source-new @click="adding = true"><Plus class="h-3.5 w-3.5" /> New file</Button>
        <Button variant="outline" size="sm" data-applet-source-read @click="source.read(true)"><RefreshCw class="h-3.5 w-3.5" /> Read main again</Button>
        <span v-if="editable && !changes" class="text-xs text-muted-foreground">Edit a file to commit it.</span>
        <Button v-if="editable && changes" size="sm" data-applet-source-commit @click="committing = true">
          <GitCommitHorizontal class="h-3.5 w-3.5" /> Commit {{ changes }} {{ changes === 1 ? 'file' : 'files' }}
        </Button>
      </div>
      <Notice v-if="state.error" tone="warning" class="m-4 flex flex-wrap items-center gap-2">
        <span class="flex-1">Main could not be read again: {{ state.error }} What shows is the last answer.</span>
      </Notice>
      <div class="grid md:grid-cols-[minmax(12rem,16rem)_1fr]">
        <nav class="border-b border-border-subtle p-2 md:border-b-0 md:border-r" aria-label="Files">
          <p v-if="!paths.length" class="px-2 py-1.5 text-xs text-muted-foreground">Main holds no files.</p>
          <button
            v-for="path in paths"
            :key="path"
            type="button"
            :class="cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-mono text-[12.5px] hover:bg-muted', path === state.open ? 'bg-primary/10 text-primary' : 'text-foreground')"
            :aria-current="path === state.open ? 'true' : undefined"
            :data-applet-file="path"
            @click="state.open = path"
          >
            <span class="min-w-0 flex-1 break-all">{{ path }}</span>
            <span v-if="source.kinds.value.get(path)" class="shrink-0 rounded-full bg-amber-500/10 px-1.5 font-sans text-[11px] text-amber-800 dark:text-amber-300">{{ KIND_WORDS[source.kinds.value.get(path) as EditKind] }}</span>
          </button>
        </nav>
        <div class="min-w-0">
          <template v-if="open">
            <div class="flex flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-2">
              <span class="min-w-0 flex-1 break-all font-mono text-xs text-muted-foreground">{{ open.path }}</span>
              <Button v-if="writable" variant="outline" size="sm" data-applet-file-delete @click="remove(open.path)"><Trash2 class="h-3.5 w-3.5" /> Delete file</Button>
              <Button v-if="open.path in state.edits" variant="outline" size="sm" data-applet-file-undo @click="undo(open.path)"><Undo2 class="h-3.5 w-3.5" /> Undo my edits</Button>
            </div>
            <div class="p-4">
              <p v-if="!open.exists" class="text-xs text-muted-foreground">This file is deleted in your edits.</p>
              <p v-else-if="open.text === null" class="text-xs text-muted-foreground">This file is not text, so it is not shown here. It holds {{ formatBytes(open.bytes) }}.</p>
              <template v-else>
                <p v-if="lockedPath(open.path)" class="mb-2 text-xs text-muted-foreground">This file belongs to the Dataset and is changed there.</p>
                <ScriptEditor :key="open.path" :model-value="open.text" :language="editorLanguage(open.path)" :disabled="!writable" :aria-label="`Content of ${open.path}`" data-applet-editor @update:model-value="edit" />
              </template>
            </div>
          </template>
          <p v-else class="p-4 text-xs text-muted-foreground">No file is open.</p>
        </div>
      </div>
      <p class="border-t border-border-subtle px-4 py-2.5 text-xs text-muted-foreground" data-applet-source-note>{{ foot }}</p>
    </div>

    <NewFile v-model:open="adding" :taken="(path: string) => fileText(state, path).exists || path in state.edits" @add="add" />
    <CommitDialog v-model:open="committing" :source="source" />
  </section>
</template>
