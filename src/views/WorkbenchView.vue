<script setup lang="ts">
// The Workbench: the person's own Desk of windows, the Catalog of what can be started, and the
// Monitor of what runs. The tab lives in `?tab=`; the Desk is the default and leaves it out.
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { LayoutDashboard, Library, Radar } from '@lucide/vue'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import ComputeGates from '@/components/compute/ComputeGates.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import CatalogTab from '@/components/workbench/CatalogTab.vue'
import DeskTab from '@/components/workbench/DeskTab.vue'
import MonitorTab from '@/components/workbench/MonitorTab.vue'
import { useInProgress } from '@/components/workbench/monitor'
import Badge from '@/components/ui/Badge.vue'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useRouteTab } from '@/composables/useRouteTab'

const TABS = ['desk', 'catalog', 'monitor'] as const

const route = useRoute()
const tab = useRouteTab(TABS, 'desk')
const { myGroups } = useAruna()
// A small green count of what is in progress; nothing while that is none or not known.
const inProgress = useInProgress(computed(() => activeGroupId.value ?? ''))

const description = computed(() => {
  const group = myGroups.value.find((entry) => entry.id === activeGroupId.value)?.name
  const where = group ? ` in ${group}` : ''
  return `Your Desk, the Catalog of what you can start, and the Monitor of what runs${where}.`
})
</script>

<template>
  <div>
    <PageHeader title="Workbench" :description="description" :docs="{ topic: 'compute-run', section: 'Follow the run' }" />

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
              <TabsTrigger value="monitor"><Radar class="size-4" aria-hidden="true" />Monitor<Badge v-if="inProgress" variant="success" size="count" :title="`${inProgress} in progress`" :aria-label="`${inProgress} in progress`" data-in-progress>{{ inProgress }}</Badge></TabsTrigger>
            </TabsList>
            <!-- The open tab puts its own controls here, such as Undo, Layout and Add to Desk on the Desk. -->
            <div id="workbench-tools" class="flex flex-wrap items-center gap-2" />
          </div>
          <TabsContent value="desk" class="mt-6"><DeskTab /></TabsContent>
          <TabsContent value="catalog" class="mt-6"><CatalogTab /></TabsContent>
          <TabsContent value="monitor" class="mt-6"><MonitorTab /></TabsContent>
        </Tabs>
      </div>
    </ComputeGates>
  </div>
</template>
