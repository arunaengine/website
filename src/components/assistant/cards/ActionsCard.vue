<script setup lang="ts">
// Next steps the assistant offers as rows. Each opens a named place of this portal; the actions are
// checked against the allow-list again here, so a stored or changed card never leads anywhere else.
import { computed, type Component } from 'vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import ThingLink from '@/components/assistant/ThingLink.vue'
import IconTile from '@/components/ui/IconTile.vue'
import { safeActions, type PortalAction } from '@/lib/assistant/actions'
import type { ActionsView } from '@/lib/assistant/types'
import { AppWindow, ArrowRight, Compass, FileJson2, GitBranch, KeyRound, NotebookPen, Package, Settings, Workflow, Wrench } from '@lucide/vue'

const props = defineProps<{ view: ActionsView }>()

const actions = computed(() => safeActions(props.view.actions))

// The icon of the place an action opens, the same as in the navigation and on that page.
const ICONS: Record<string, Component> = {
  compute: Workflow, 'compute-new': Wrench, notebook: NotebookPen, 'workflow-new': GitBranch, 'workflow-detail': GitBranch, 'workflow-launch': GitBranch, 'workflow-run': Workflow,
  'applet-new': AppWindow, applet: AppWindow, datasets: FileJson2, 'dataset-new': FileJson2, dataset: FileJson2, buckets: Package, bucket: Package, settings: Settings,
}
const iconOf = (action: PortalAction) => (action.route === 'settings' && action.query?.tab === 'keys' ? KeyRound : (ICONS[action.route] ?? Compass))
</script>

<template>
  <CardFrame v-if="actions.length" :icon="Compass" :title="view.title" data-actions-card>
    <ul class="divide-y divide-border-subtle">
      <li v-for="(action, index) in actions" :key="index">
        <ThingLink
          :to="{ name: action.route, params: action.params ?? {}, query: action.query ?? {} }"
          class="group flex min-h-12 items-center gap-3 px-3 py-2 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          data-action
        >
          <IconTile :icon="iconOf(action)" size="xs" />
          <span class="min-w-0 flex-1">
            <span class="block break-words font-medium text-foreground group-hover:text-primary">{{ action.label }}</span>
            <span v-if="action.hint" class="block break-words text-xs text-muted-foreground">{{ action.hint }}</span>
          </span>
          <ArrowRight class="size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
        </ThingLink>
      </li>
    </ul>
  </CardFrame>
</template>
