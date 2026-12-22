<script setup lang="ts">
// The first thing a new person sees: what Aruna is for, the four usual ways to start, and the docs,
// the tour and the tutorials. It leaves for good with Not now.
import { computed } from 'vue'
import { RouterLink, useRouter, type RouteLocationRaw } from 'vue-router'
import { ArrowRight, BookOpen, ChevronDown, Compass, FileJson2, ListChecks, Upload, Users, Workflow, X } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { featureEnabled } from '@/lib/config'

defineEmits<{ tour: []; hide: [] }>()

const router = useRouter()
const { writable } = useWorkflowGroups()
const { shown } = usePortalFeatures()
const tutorial = featureEnabled('tes')

interface Start {
  title: string
  icon: typeof Upload
  tone: TileTone
  to: RouteLocationRaw
}
// Only what this person can do now: files and datasets are written into a group.
const starts = computed<Start[]>(() => [
  ...(writable.value.length
    ? [
        { title: 'Upload files', icon: Upload, tone: 'royal' as const, to: { name: 'buckets', query: { addData: '1' } } },
        { title: 'Describe a dataset', icon: FileJson2, tone: 'aqua' as const, to: { name: 'dataset-new' } },
      ]
    : []),
  ...(tutorial && shown('compute')
    ? [{ title: 'Run an analysis', icon: Workflow, tone: 'indigo' as const, to: { name: 'compute', query: { tab: 'catalog' } } }]
    : []),
  { title: 'Work in a group', icon: Users, tone: 'navy', to: { name: 'groups' } },
])
</script>

<template>
  <section class="surface surface-guide relative overflow-hidden p-4 sm:p-5" aria-labelledby="welcome-heading">
    <div class="relative">
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 pr-9">
        <h2 id="welcome-heading" class="font-display text-xl font-semibold leading-7">Get started</h2>
        <div class="flex flex-wrap items-center gap-2">
          <Button size="sm" @click="$emit('tour')"><Compass class="h-3.5 w-3.5" /> Take the tour</Button>
          <Button variant="outline" size="sm" as-child>
            <RouterLink :to="{ name: 'docs', params: { topic: 'portal-tour' } }"><BookOpen class="h-3.5 w-3.5" /> Docs</RouterLink>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button variant="outline" size="sm" class="max-sm:hidden">Tutorials <ChevronDown class="h-3.5 w-3.5" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-56">
              <DropdownMenuItem v-if="tutorial" @click="router.push({ name: 'tutorial-compute' })"><Workflow class="h-3.5 w-3.5" /> Compute tutorial</DropdownMenuItem>
              <DropdownMenuItem @click="router.push({ name: 'tutorial-profile' })"><ListChecks class="h-3.5 w-3.5" /> Profile tutorial</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <ul class="mt-4 grid grid-cols-2 gap-2.5 sm:gap-4" :class="starts.length > 2 ? 'xl:grid-cols-4' : ''">
        <li v-for="start in starts" :key="start.title">
          <RouterLink :to="start.to" class="surface surface-link group/start flex h-full items-center gap-2.5 p-2.5 sm:gap-3 sm:p-4">
            <IconTile :icon="start.icon" :tone="start.tone" class="max-sm:size-8" />
            <span class="min-w-0 flex-1 text-sm font-medium text-foreground">{{ start.title }}</span>
            <ArrowRight class="size-4 shrink-0 text-muted-foreground transition-transform max-sm:hidden group-hover/start:translate-x-0.5 group-hover/start:text-primary" aria-hidden="true" />
          </RouterLink>
        </li>
      </ul>
    </div>
    <IconButton label="Not now" class="absolute right-3 top-3 sm:top-4" @click="$emit('hide')"><X class="h-4 w-4" /></IconButton>
  </section>
</template>
