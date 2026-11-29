<script setup lang="ts">
// Jupyter in "Mount as folder": the folder is mounted where Jupyter runs and opened from a notebook cell.
import { computed, ref } from 'vue'
import { Plus } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import CommandBox from '@/components/mounts/CommandBox.vue'
import MountStep from '@/components/mounts/MountStep.vue'
import { hubVolume, mountFolder, notebookCell, type System } from '@/lib/mounts/commands'

const props = defineProps<{ bucket: string; prefix: string; nodeName: string; access: { readOnly: boolean; reason: string | null }; offerKey?: boolean }>()
const emit = defineEmits<{ (e: 'system', value: System): void; (e: 'create-key'): void }>()

const hub = ref<'local' | 'hub'>('local')
const jupyterSystems: Array<{ value: System; label: string }> = [
  { value: 'windows', label: 'Windows' },
  { value: 'mac', label: 'macOS' },
  { value: 'linux', label: 'Linux' },
]
const hubFolder = computed(() => mountFolder(props.bucket, props.prefix))
</script>

<template>
  <div class="space-y-5">
    <div class="space-y-1.5">
      <p class="text-xs font-medium text-foreground">Jupyter runs on</p>
      <OptionToggle v-model="hub" :options="[{ value: 'local', label: 'Your computer' }, { value: 'hub', label: 'A JupyterHub server' }]" aria-label="Jupyter runs on" />
    </div>
    <ol v-if="hub === 'local'" class="space-y-4">
      <MountStep :number="1" title="Mount the folder" where="The computer that runs Jupyter">
        <p class="text-xs text-muted-foreground">Pick its system and follow the steps there.</p>
        <div class="flex flex-wrap gap-2">
          <Button v-for="entry in jupyterSystems" :key="entry.value" variant="outline" size="sm" @click="emit('system', entry.value)">{{ entry.label }}</Button>
        </div>
      </MountStep>
      <MountStep :number="2" title="Open it in a notebook" where="A notebook cell" needs="Step 1">
        <CommandBox :text="notebookCell(null, props.bucket)" label="Copy the notebook cell" />
        <p class="text-xs text-muted-foreground">Files you save there become new versions in the bucket, if the mount may write.</p>
      </MountStep>
    </ol>
    <template v-else>
      <p class="text-xs text-muted-foreground">An administrator of the hub does steps 1 and 2 once. Then every notebook on the hub has the folder.</p>
      <ol class="space-y-4">
        <MountStep :number="1" title="Mount the folder on the hub server" :where="`The JupyterHub server, inside the network of ${props.nodeName}`" needs="The server enrolled once for Direct NFS">
          <p class="text-xs text-muted-foreground">Mount it as on any Linux server, with Direct NFS, at {{ hubFolder }}.</p>
          <Button variant="outline" size="sm" @click="emit('system', 'linux')">Mount on the hub server</Button>
        </MountStep>
        <MountStep :number="2" title="Give each user's server the folder" where="jupyterhub_config.py on the hub server" needs="Step 1">
          <CommandBox :text="hubVolume(hubFolder, props.bucket, props.access.readOnly)" label="Copy the volume setting" />
          <p class="text-xs text-muted-foreground">This is for DockerSpawner. {{ props.access.readOnly ? props.access.reason : 'Use "rw" to let notebooks save new versions.' }} Restart JupyterHub to apply it.</p>
        </MountStep>
        <MountStep :number="3" title="Open it in a notebook" where="A notebook cell on the hub" needs="Steps 1 and 2">
          <CommandBox :text="notebookCell(`/home/jovyan/aruna/${props.bucket}`, props.bucket)" label="Copy the notebook cell" />
        </MountStep>
      </ol>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="min-w-0 flex-1 text-xs text-muted-foreground">
          If you do not run the hub, ask its administrator for steps 1 and 2. Until then, open the bucket from your notebook with an S3 client and an S3 key of {{ props.nodeName }}.
        </p>
        <Button v-if="props.offerKey" variant="outline" size="sm" @click="emit('create-key')"><Plus class="h-3.5 w-3.5" /> Create a key</Button>
      </div>
    </template>
  </div>
</template>
