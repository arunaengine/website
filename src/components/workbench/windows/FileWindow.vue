<script setup lang="ts">
// A File view on the Desk: one file of a bucket of the group, named by the file, its line the place
// it is stored. It shows only while its group is the one chosen in the top bar.
import { computed, watch } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { truncateMiddle } from '@/lib/utils'
import { useDeskWindow } from '../frame'
import { fileOf, nameOf, placeOf } from './file'
import FileView from './FileView.vue'

const win = useDeskWindow()
const { myGroups } = useAruna()
const file = computed(() => fileOf(win.spec.value.settings))
const group = computed(() => (typeof win.spec.value.settings.group === 'string' ? win.spec.value.settings.group : null))
const here = computed(() => Boolean(group.value && group.value === win.groupId.value))
const groupName = computed(() => myGroups.value.find((entry) => entry.id === group.value)?.name ?? 'another group')

watch(file, (found) => {
  win.fallback.value = found ? nameOf(found.key) : null
  win.subtitle.value = found ? truncateMiddle(placeOf(found), 16, 16) : null
}, { immediate: true })
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)] px-4 pb-3" data-file-window>
    <p v-if="!file" class="text-sm text-muted-foreground">No file is chosen for this window.</p>
    <p v-else-if="!here" class="text-sm text-muted-foreground" data-file-line="elsewhere">Kept in {{ groupName }}. Choose that group in the top bar to see it.</p>
    <FileView v-else :file="file" :group-id="group!" />
  </div>
</template>
