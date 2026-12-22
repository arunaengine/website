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
  text: string
  icon: typeof Upload
  tone: TileTone
  to: RouteLocationRaw
}
// Only what this person can do now: files and datasets are written into a group.
const starts = computed<Start[]>(() => [
  ...(writable.value.length
    ? [
        { title: 'Upload files', text: 'Keep them in a bucket on the node you choose.', icon: Upload, tone: 'royal' as const, to: { name: 'buckets', query: { addData: '1' } } },
        { title: 'Describe a dataset', text: 'Say what the files are, so others find and cite them.', icon: FileJson2, tone: 'aqua' as const, to: { name: 'dataset-new' } },
      ]
    : []),
  ...(tutorial && shown('compute')
    ? [{ title: 'Run an analysis', text: 'Pick a tool or a workflow and run it next to the data.', icon: Workflow, tone: 'indigo' as const, to: { name: 'compute', query: { tab: 'catalog' } } }]
    : []),
  { title: 'Work as a group', text: 'Share storage, datasets and runs with your team.', icon: Users, tone: 'sky', to: { name: 'groups' } },
])
</script>

<template>
  <section class="surface surface-focus relative overflow-hidden p-5 sm:p-6" aria-labelledby="welcome-heading">
    <div aria-hidden="true" class="grid-faint pointer-events-none absolute inset-0 [mask-image:linear-gradient(to_bottom_left,black,transparent_60%)]" />
    <div class="relative">
      <h2 id="welcome-heading" class="pr-10 font-display text-xl font-semibold leading-7">New here? Start with the basics.</h2>
      <p class="mt-1 max-w-2xl text-sm text-muted-foreground max-sm:hidden">Aruna keeps research files, describes them as datasets and runs analyses where the data is.</p>
      <ul class="mt-4 grid grid-cols-2 gap-2.5 sm:mt-5 sm:gap-4" :class="starts.length > 2 ? 'xl:grid-cols-4' : ''">
        <li v-for="start in starts" :key="start.title">
          <RouterLink :to="start.to" class="surface surface-link group/start flex h-full items-center gap-2.5 p-2.5 sm:items-start sm:gap-3 sm:p-4">
            <IconTile :icon="start.icon" :tone="start.tone" class="max-sm:size-8" />
            <span class="min-w-0 flex-1">
              <span class="flex items-center justify-between gap-2 text-sm font-medium text-foreground">
                {{ start.title }}
                <ArrowRight class="size-4 shrink-0 text-muted-foreground transition-transform max-sm:hidden group-hover/start:translate-x-0.5 group-hover/start:text-primary" aria-hidden="true" />
              </span>
              <span class="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground max-sm:hidden">{{ start.text }}</span>
            </span>
          </RouterLink>
        </li>
      </ul>
      <div class="mt-5 flex flex-wrap items-center gap-2">
        <Button size="sm" @click="$emit('tour')"><Compass class="h-3.5 w-3.5" /> Take the tour</Button>
        <Button variant="outline" size="sm" as-child>
          <RouterLink :to="{ name: 'docs', params: { topic: 'portal-tour' } }"><BookOpen class="h-3.5 w-3.5" /> Open the docs</RouterLink>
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
    <IconButton label="Not now" class="absolute right-3 top-3" @click="$emit('hide')"><X class="h-4 w-4" /></IconButton>
  </section>
</template>
