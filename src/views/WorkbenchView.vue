<script setup lang="ts">
// The Workbench: the person's own Desk of windows, the Catalog of what can be started, and the
// Monitor of what runs. The tab lives in `?tab=`; the Desk is the default and leaves it out.
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { LayoutDashboard, Library, Radar } from '@lucide/vue'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import ComputeGates from '@/components/compute/ComputeGates.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import CatalogTab from '@/components/workbench/CatalogTab.vue'
import DeskTab from '@/components/workbench/DeskTab.vue'
import { useDeskBridge } from '@/components/workbench/bridge'
import MonitorTab from '@/components/workbench/MonitorTab.vue'
import { useInProgress } from '@/components/workbench/monitor'
import Badge from '@/components/ui/Badge.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId, setActiveGroup } from '@/composables/useGroupSelection'
import { useRefresh } from '@/composables/useRefresh'
import { useRouteTab } from '@/composables/useRouteTab'
import type { PageContext } from '@/lib/assistant/prompt'
import { asyncChunkError } from '@/lib/chunk-recovery'
import { isDesktop } from '@/lib/desktop'

// The desktop shows on the Monitor whether this computer runs jobs; the web never loads it.
const LocalCompute = defineAsyncComponent({
  loader: () => import('@/components/desktop/LocalCompute.vue'),
  onError: asyncChunkError,
})
const desktop = isDesktop()

const TABS = ['desk', 'catalog', 'monitor'] as const

const route = useRoute()
const router = useRouter()
const tab = useRouteTab(TABS, 'desk')
// A tab the Workbench does not have opens the Desk and leaves the address without it.
watch(() => route.query.tab, (value) => {
  if (value === undefined || (typeof value === 'string' && (TABS as readonly string[]).includes(value))) return
  const query = { ...route.query }
  delete query.tab
  void router.replace({ query, hash: route.hash })
}, { immediate: true })
const { currentUser, myGroups } = useAruna()
// A link may name the group, as `?group=` does elsewhere: it becomes the portal's group once the
// memberships know it, and then leaves the address so a later switch in the top bar holds.
watch([() => route.query.group, myGroups], ([group]) => {
  if (typeof group !== 'string' || !group || !myGroups.value.some((entry) => entry.id === group)) return
  setActiveGroup(group)
  const query = { ...route.query }
  delete query.group
  void router.replace({ query, hash: route.hash })
}, { immediate: true })
// A small green count of what is in progress; nothing while that is none or not known.
const inProgress = useInProgress(computed(() => activeGroupId.value ?? ''))

const description = computed(() => {
  const group = myGroups.value.find((entry) => entry.id === activeGroupId.value)?.name
  const where = group ? ` in ${group}` : ''
  return `Your Desk, the Catalog of what you can start, and the Monitor of what runs${where}.`
})

// One refresh in the header reads the Catalog or the Monitor again; the Desk's windows read their own.
const revision = ref(0)
const { busy: refreshBusy, refresh: onRefresh } = useRefresh(async () => {
  revision.value++
})

// On every tab the assistant reads and drives the Workbench; an open run or system job is its page instead.
useDeskBridge({
  tab: () => tab.value,
  page: (): PageContext | null => {
    if (typeof route.query.run === 'string') return { kind: 'run', title: '', details: { 'job id': route.query.run } }
    if (typeof route.query.job === 'string') return { kind: 'system job', title: '', details: { 'job id': route.query.job } }
    return null
  },
})
</script>

<template>
  <div>
    <PageHeader title="Workbench" :description="description" :docs="{ topic: 'workbench', section: 'The Desk' }">
      <template v-if="currentUser && tab !== 'desk'" #actions>
        <RefreshButton :busy="refreshBusy" @click="onRefresh" />
      </template>
    </PageHeader>

    <ComputeGates
      :enabled="true"
      disabled-description=""
      sign-in-title="Sign in to use the Workbench"
      sign-in-description="Your Desk and your runs belong to your account."
      :redirect-to="route.fullPath"
    >
      <div class="w-full px-4 py-6 sm:px-6">
        <Tabs v-model="tab">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <TabsList aria-label="Workbench">
              <TabsTrigger value="desk"><LayoutDashboard class="size-4" aria-hidden="true" />Desk</TabsTrigger>
              <TabsTrigger value="catalog"><Library class="size-4" aria-hidden="true" />Catalog</TabsTrigger>
              <TabsTrigger value="monitor"><Radar class="size-4" aria-hidden="true" />Monitor<Badge v-if="inProgress" variant="success" size="count" :title="`${inProgress} ${inProgress === 1 ? 'run' : 'runs'} in progress`" :aria-label="`${inProgress} ${inProgress === 1 ? 'run' : 'runs'} in progress`" data-in-progress>{{ inProgress }}</Badge></TabsTrigger>
            </TabsList>
            <!-- The open tab puts its own controls here, such as Undo, Layout and Add to Desk on the Desk. -->
            <div id="workbench-tools" class="flex flex-wrap items-center gap-2" />
          </div>
          <TabsContent value="desk" class="mt-6"><DeskTab /></TabsContent>
          <TabsContent value="catalog" class="mt-6"><CatalogTab :refresh-revision="revision" /></TabsContent>
          <TabsContent value="monitor" class="mt-6">
            <LocalCompute v-if="desktop" class="mb-5" />
            <MonitorTab :refresh-revision="revision" />
          </TabsContent>
        </Tabs>
      </div>
    </ComputeGates>
  </div>
</template>
