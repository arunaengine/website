<script setup lang="ts">
// The Desk tab: the open layout's windows, Undo, the Layout menu and "Add to Desk" in the tab row, and
// what the last save says. The open layout lives in `?layout=`; the first layout leaves it out.
import { onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Plus, Undo2 } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { onPortalEvent } from '@/composables/usePortalEvents'
import { onWake } from '@/lib/poll'
import AddDialog from './AddDialog.vue'
import DeskGrid from './DeskGrid.vue'
import LayoutMenu from './LayoutMenu.vue'
import { useDeskLayouts } from './layouts'
import { refreshSources } from './sources'
import { clearHostSettings } from './windows/applet'

const props = defineProps<{ refreshRevision?: number }>()
const route = useRoute()
const router = useRouter()
const desk = useDeskLayouts()
const adding = ref(false)
const fresh = ref<string | null>(null)
let freshTimer: ReturnType<typeof setTimeout> | null = null

watch(
  [() => route.query.layout, () => desk.ready.value],
  ([layout]) => {
    if (typeof layout === 'string') desk.select(layout)
  },
  { immediate: true },
)
watch(
  () => desk.currentId.value,
  (id) => {
    const first = desk.layouts.value[0]?.id
    const wanted = id && id !== first ? id : undefined
    if (route.query.layout === wanted) return
    const query = { ...route.query }
    if (wanted) query.layout = wanted
    else delete query.layout
    void router.replace({ query })
  },
)

function added(id: string) {
  fresh.value = id
  if (freshTimer) clearTimeout(freshTimer)
  freshTimer = setTimeout(() => (fresh.value = null), 1600)
}

watch(() => props.refreshRevision, refreshSources)

// Another tab's saved change of the layouts shows here at once, unless this tab has unsaved changes.
onPortalEvent('workbench', (_topics, _detail, peer) => {
  if (peer) void desk.refresh()
})

// Back at the page, another tab's change to the layouts shows here, unless this tab has unsaved changes.
const stopWake = onWake(() => {
  clearHostSettings()
  void desk.refresh()
})
onBeforeUnmount(() => {
  stopWake()
  if (freshTimer) clearTimeout(freshTimer)
})
</script>

<template>
  <Teleport defer to="#workbench-tools">
    <Button v-if="desk.canUndo.value" variant="ghost" size="sm" @click="desk.undo()"><Undo2 class="size-4" aria-hidden="true" />Undo</Button>
    <LayoutMenu v-if="desk.ready.value" />
    <Button v-if="desk.ready.value" variant="outline" size="sm" @click="adding = true"><Plus class="size-4" aria-hidden="true" />Add to Desk</Button>
  </Teleport>

  <div v-if="!desk.ready.value" class="py-10"><Spinner label="Loading your layouts" show-label /></div>
  <template v-else>
    <Notice v-if="desk.status.value.state === 'failed'" tone="error" class="mb-3 flex flex-wrap items-center gap-3">
      <span class="flex-1">{{ desk.status.value.message }}</span>
      <Button variant="outline" size="sm" @click="desk.save()">Save again</Button>
    </Notice>
    <Notice v-else-if="desk.status.value.state === 'too-large'" tone="error" class="mb-3">{{ desk.status.value.message }}</Notice>
    <Notice v-else-if="desk.status.value.state === 'conflict'" tone="warning" class="mb-3 flex flex-wrap items-center gap-3">
      <span class="flex-1">{{ desk.status.value.message }}</span>
      <Button variant="outline" size="sm" @click="desk.takeTheirs()">Show the other version</Button>
      <Button variant="outline" size="sm" @click="desk.keepMine()">Keep mine</Button>
    </Notice>

    <EmptyState v-if="desk.current.value && !desk.current.value.windows.length" title="Empty layout">
      <Button @click="adding = true"><Plus class="size-4" aria-hidden="true" />Add to Desk</Button>
    </EmptyState>
    <DeskGrid v-else-if="desk.current.value" :layout="desk.current.value" :fresh="fresh" :refresh-revision="refreshRevision" />
  </template>

  <AddDialog v-model:open="adding" @added="added" />
</template>
