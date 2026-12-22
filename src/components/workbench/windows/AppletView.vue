<script setup lang="ts">
// One applet of the group: live in a labeled, sandboxed frame of its own host, or a card with its name
// and state where the node would refuse the frame. The portal sends no message to the frame and
// listens to none from it.
import { computed, ref, watch } from 'vue'
import { CircleCheck } from '@lucide/vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { sessionEpoch } from '@/composables/aruna/state'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { Applet, AppletSettings } from '@/lib/api/applets'
import { appletState } from '@/lib/applets/states'
import { isDesktop } from '@/lib/desktop'
import { truncateMiddle } from '@/lib/utils'
import { APPLET_SANDBOX, appletShow, hostSettings, type CardReason } from './applet'

const props = defineProps<{ applet: Applet; groupId: string }>()

const { displayName } = useRealmNodes()
const settings = ref<AppletSettings | null>(null)
const read = ref<'reading' | 'read' | 'failed'>('reading')
let generation = 0

watch([() => props.applet.host_node, () => props.groupId, sessionEpoch], async ([node, group]) => {
  const run = ++generation
  read.value = 'reading'
  settings.value = null
  try {
    const found = await hostSettings(group, node)
    if (run !== generation) return
    settings.value = found
    read.value = 'read'
  } catch {
    if (run === generation) read.value = 'failed'
  }
}, { immediate: true })

const shown = computed(() => appletShow(props.applet, settings.value, window.location.origin, isDesktop()))
const state = computed(() => appletState(props.applet))
const LINES: Record<CardReason, string> = {
  paused: 'It is paused and serves nothing until a group admin resumes it.',
  private: 'It is private. It shows here once a version is approved.',
  waiting: 'It waits for approval. It shows here once a group admin approves it.',
  taken_down: 'It is taken down. Nobody can use it any more.',
  off: 'Applets are off for this group.',
  unhosted: 'Its node serves no applets now.',
  desktop: 'Inside Aruna Desktop it opens in its own tab.',
  origin: 'Its node does not let this portal show it here.',
  unknown: '',
}
const line = computed(() => {
  if (shown.value.kind !== 'card') return ''
  if (shown.value.reason === 'unknown') return `${displayName(props.applet.host_node)} does not answer, so whether it may show here is not known.`
  return LINES[shown.value.reason]
})
</script>

<template>
  <Spinner v-if="read === 'reading' && shown.kind === 'card' && shown.reason === 'unknown'" label="Loading the applet" show-label />
  <div v-else-if="shown.kind === 'frame'" class="flex h-full min-h-0 flex-col" data-applet-frame>
    <div class="flex min-w-0 shrink-0 items-center gap-2 border-b border-border-subtle px-4 py-1.5 text-xs text-muted-foreground" data-applet-bar>
      <StatusPill state="Live" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
      <span class="min-w-0 truncate font-mono" :title="applet.host" data-applet-host>{{ truncateMiddle(applet.host, 16, 18) }}</span>
      <span class="grow" />
      <a :href="shown.address" target="_blank" rel="noopener noreferrer" class="shrink-0 whitespace-nowrap text-primary hover:underline" data-applet-open>Open in new tab</a>
    </div>
    <!-- Scripts, its own origin, forms and the sign-in pop-up: what a live applet's page needs. -->
    <iframe
      :src="shown.address"
      :sandbox="APPLET_SANDBOX"
      :title="`${applet.name}, live applet`"
      referrerpolicy="no-referrer"
      class="min-h-0 w-full flex-1 border-0 bg-white"
    />
  </div>
  <div v-else class="grid gap-2 px-4 pb-3" data-applet-card>
    <div class="flex flex-wrap items-center gap-2">
      <p class="min-w-0 text-sm font-medium text-foreground">{{ applet.name }}</p>
      <StatusPill v-if="state.tone === 'done'" :state="state.label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
      <StatusPill v-else :state="state.label" :tone="state.tone" />
    </div>
    <p class="text-sm text-muted-foreground" :data-applet-reason="shown.reason">{{ line }}</p>
    <a v-if="shown.open" :href="shown.open" target="_blank" rel="noopener noreferrer" class="text-sm text-primary hover:underline" data-applet-open>Open in new tab</a>
  </div>
</template>
