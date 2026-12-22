<script setup lang="ts">
// The Create entries of the Catalog and of the Desk's Create window. Each opens its builder at once:
// the Studio, the import page, the applet builder, or the notebook's folder and name. An entry shows
// only where the person may create and its feature is on; the entries left fill the row.
import { computed, ref, watch, type Component } from 'vue'
import { useRouter } from 'vue-router'
import { AppWindow, ArrowRight, GitBranch, Import, NotebookPen } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import { useAppletAccess } from '@/components/applets/access'
import { useHosting } from '@/components/applets/builder/hosting'
import NewNotebookDialog from '@/components/notebook/NewNotebookDialog.vue'
import NotebookPicker from '@/components/notebook/NotebookPicker.vue'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { mayCreate } from '@/lib/applets/rights'
import { cn } from '@/lib/utils'
import { useCatalogKinds } from './catalog'

/** `compact`: the smaller cells of the Desk's Create window. `start` opens that entry once it is offered. */
const props = defineProps<{ compact?: boolean; start?: string; limit?: number }>()
const emit = defineEmits<{ (e: 'count', value: number): void; (e: 'started'): void }>()

interface Entry {
  key: 'workflow' | 'import' | 'applet' | 'notebook'
  title: string
  /** The whole name, where the heading above does not say Create. */
  name: string
  icon: Component
  open: () => void
}

const router = useRouter()
const kinds = useCatalogKinds()
const groups = useWorkflowGroups()
const { access, features } = useAppletAccess()
const groupId = computed(() => activeGroupId.value ?? '')
const hosting = useHosting(computed(() => (kinds.value.applet ? groupId.value : '')))

const write = computed(() => Boolean(groupId.value) && access(groupId.value).write === true)
const appletHost = computed(() => kinds.value.applet && Boolean(groupId.value) && hosting.hosts.value.some((host) => mayCreate(access(groupId.value), features(groupId.value, host.nodeId), host.settings)))

const choosing = ref(false)
const naming = ref(false)
const target = ref<{ bucket: string; prefix: string; nodeId: string | null }>({ bucket: '', prefix: '', nodeId: null })
function chosen(value: { bucket: string; prefix: string; nodeId: string | null }) {
  target.value = value
  naming.value = true
}

const entries = computed<Entry[]>(() => {
  const list: Entry[] = []
  if (kinds.value.workflow && groups.canWrite(groupId.value)) {
    list.push({ key: 'workflow', title: 'Workflow', name: 'Create workflow', icon: GitBranch, open: () => void router.push({ name: 'workflow-new' }) })
    list.push({ key: 'import', title: 'Import workflow', name: 'Import workflow', icon: Import, open: () => void router.push({ name: 'workflow-import' }) })
  }
  if (appletHost.value) list.push({ key: 'applet', title: 'Applet', name: 'Create applet', icon: AppWindow, open: () => void router.push({ name: 'applet-new' }) })
  if (kinds.value.notebook && write.value) list.push({ key: 'notebook', title: 'Notebook', name: 'Create notebook', icon: NotebookPen, open: () => (choosing.value = true) })
  return list
})

// The parent hides its heading, or says so in its window, while nothing can be created.
watch(() => entries.value.length, (value) => emit('count', value), { immediate: true })
watch([() => props.start, entries], ([key, list]) => {
  const entry = list.find((item) => item.key === key)
  if (!entry) return
  entry.open()
  emit('started')
}, { immediate: true })

const gridClass = computed(() => cn(
  'grid gap-4',
  props.compact ? 'grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-2' : 'grid-cols-2 max-sm:gap-2 @5xl:grid-cols-[repeat(var(--cells),minmax(0,1fr))]',
))
// The columns follow the width of the page area; at two columns a last entry without a partner spans the row.
const solo = (index: number) => !props.compact && index === entries.value.length - 1 && entries.value.length % 2 === 1
</script>

<template>
  <div v-if="entries.length" class="@container">
    <div :class="gridClass" :style="{ '--cells': entries.length }" data-create-cards>
      <button
        v-for="(entry, index) in entries.slice(0, limit ?? entries.length)"
        :key="entry.key"
        type="button"
        :data-create="entry.key"
        :aria-label="entry.name"
        :class="cn(
          'surface surface-link flex min-w-0 items-center gap-2.5 px-3 text-left',
          compact ? 'py-2 shadow-none' : 'py-2.5 sm:gap-3 sm:px-4',
          solo(index) && '@max-5xl:col-span-2',
        )"
        @click="entry.open()"
      >
        <IconTile :icon="entry.icon" size="sm" />
        <span class="min-w-0 flex-1 text-sm font-medium text-foreground">{{ compact ? entry.title : entry.name }}</span>
        <ArrowRight v-if="!compact" class="size-4 shrink-0 text-muted-foreground max-sm:hidden" aria-hidden="true" />
      </button>
    </div>
  </div>

  <NotebookPicker v-model:open="choosing" mode="new" @chosen="chosen" />
  <NewNotebookDialog v-model:open="naming" :bucket="target.bucket" :prefix="target.prefix" :node-id="target.nodeId" :group-id="groupId" />
</template>
