<script setup lang="ts">
// The steps on a Linux computer for one NFS mount: TLS once, then mount, then unmount.
import { computed, ref } from 'vue'
import { ChevronRight } from '@lucide/vue'
import CommandBox from '@/components/mounts/CommandBox.vue'
import MountStep from '@/components/mounts/MountStep.vue'
import type { NfsMount } from '@/lib/api'
import { mountFolder, nfsLines, TLS_SETUP } from '@/lib/mounts/commands'

const props = defineProps<{ server: string; mount: NfsMount }>()
const folder = computed(() => (props.mount.kind === 'job_inputs' ? '/mnt/run-inputs' : mountFolder(props.mount.bucket ?? '', props.mount.prefix)))
const lines = computed(() => nfsLines(props.server, props.mount.mount_id, folder.value))
const atStart = ref(false)
</script>

<template>
  <ol class="space-y-4">
    <MountStep :number="1" title="Set up TLS for NFS, once per computer" where="Your Linux computer, as root" needs="Linux 6.5 or later with ktls-utils (tlshd), and the enrolled certificate and key in /etc/aruna">
      <CommandBox :text="TLS_SETUP" label="Copy the TLS setup" />
    </MountStep>
    <MountStep :number="2" title="Mount" where="The same computer" needs="Step 1">
      <CommandBox :text="lines.mount" label="Copy the mount command" />
      <button type="button" class="flex items-center gap-1 text-xs font-medium text-foreground/80 hover:text-foreground" :aria-expanded="atStart" @click="atStart = !atStart">
        <ChevronRight :class="['h-3.5 w-3.5 transition-transform', atStart && 'rotate-90']" /> Mount at every start
      </button>
      <template v-if="atStart">
        <p class="text-xs text-muted-foreground">Add this line to /etc/fstab.</p>
        <CommandBox :text="lines.fstab" label="Copy the fstab line" />
      </template>
    </MountStep>
    <MountStep :number="3" title="Unmount when you are done" where="The same computer">
      <CommandBox :text="lines.unmount" label="Copy the unmount command" />
    </MountStep>
  </ol>
</template>
