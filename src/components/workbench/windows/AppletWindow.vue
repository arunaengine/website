<script setup lang="ts">
// An Applet window on the Desk: the applet a person chose, named by it. Its name is kept with the
// window, so it shows while the group's applets are still being listed.
import { computed, watch } from 'vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useHostedApplets } from '@/components/applets/hosted'
import { useAruna } from '@/composables/useAruna'
import { useDeskWindow } from '../frame'
import AppletView from './AppletView.vue'

const win = useDeskWindow()
const { myGroups } = useAruna()
const stored = computed(() => win.spec.value.settings as { applet?: string; name?: string; group?: string })
const here = computed(() => Boolean(stored.value.group && stored.value.group === win.groupId.value))
const hosted = useHostedApplets(computed(() => (here.value ? stored.value.group! : '')))
const applet = computed(() => hosted.items.value.find((entry) => entry.applet_id === stored.value.applet) ?? null)
const name = computed(() => applet.value?.name ?? stored.value.name ?? null)
const groupName = computed(() => myGroups.value.find((entry) => entry.id === stored.value.group)?.name ?? 'another group')
const silent = computed(() => hosted.failed.value.map((node) => node.name).join(', '))

watch(name, (next) => (win.fallback.value = next), { immediate: true })
</script>

<template>
  <div class="h-full min-h-0" data-applet-window>
    <p v-if="!stored.applet" class="px-4 pb-3 text-sm text-muted-foreground">No applet is chosen for this window.</p>
    <p v-else-if="!here" class="px-4 pb-3 text-sm text-muted-foreground" data-applet-line="elsewhere">Kept in {{ groupName }}. Choose that group in the top bar to see it.</p>
    <AppletView v-else-if="applet" :applet="applet" :group-id="stored.group!" />
    <div v-else-if="!hosted.loaded.value" class="px-4 pb-3"><Spinner :label="`Loading ${name ?? 'the applet'}`" show-label /></div>
    <p v-else-if="silent" class="px-4 pb-3 text-sm text-muted-foreground" data-applet-line="unknown">{{ silent }} did not answer, so {{ name ?? 'this applet' }} is not known right now.</p>
    <p v-else class="px-4 pb-3 text-sm text-muted-foreground" data-applet-line="gone">{{ name ?? 'This applet' }} is no longer listed in {{ groupName }}.</p>
  </div>
</template>
