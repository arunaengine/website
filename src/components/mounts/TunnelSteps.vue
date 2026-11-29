<script setup lang="ts">
// The steps of `aruna-cli mount`: SMB through the HTTPS tunnel of the node that holds the bucket,
// from any network. The CLI mounts with a temporary key; a long-lived key can start only the tunnel.
import { computed } from 'vue'
import Select from '@/components/ui/Select.vue'
import CommandBox from '@/components/mounts/CommandBox.vue'
import MountStep from '@/components/mounts/MountStep.vue'
import { tunnelLines, type System } from '@/lib/mounts/commands'

const props = defineProps<{
  system: System
  api: string
  nodeId: string
  bucket: string
  prefix: string
  readOnly: boolean
  keyOptions: ReadonlyArray<{ value: string; label: string }>
}>()
const keyId = defineModel<string>('keyId', { default: '' })

const lines = computed(() => tunnelLines(props.system, props.api, props.nodeId, props.bucket, props.prefix, props.readOnly, keyId.value || undefined))
const shell = computed(() => (props.system === 'windows' ? 'PowerShell window' : 'terminal'))
const where = computed(() => ({ windows: 'Your Windows computer, in PowerShell', mac: 'Your Mac, in Terminal', linux: 'Your Linux computer, in a terminal of your desktop session' })[props.system])
const result = computed(() => ({
  windows: `Windows 11 24H2 and later connect the next free drive. Older Windows uses Cloud Files in Aruna\\${props.bucket} in your user folder.`,
  mac: `It mounts at ~/Aruna/${props.bucket}.`,
  linux: 'It mounts with gio, as the file manager does, and prints where.',
})[props.system])
</script>

<template>
  <ol class="space-y-4">
    <MountStep :number="1" title="Sign in once" :where="where" needs="aruna-cli on this computer">
      <CommandBox :text="lines.login" label="Copy the sign-in command" />
      <p class="text-xs text-muted-foreground">Paste a token from Settings, Access, Sign-ins when it asks.</p>
    </MountStep>
    <MountStep :number="2" title="Mount" where="The same computer" needs="Step 1">
      <CommandBox :text="lines.mount" label="Copy the mount command" />
      <p class="text-xs text-muted-foreground">{{ result }} It uses a temporary key for 12 hours and unmounts before the key ends.</p>
    </MountStep>
    <MountStep :number="3" title="Unmount when you are done" :where="`The same ${shell}`">
      <p class="text-xs text-muted-foreground">Press Ctrl+C where the mount command runs. If the folder is busy, press it again within 3 seconds to stop anyway.</p>
    </MountStep>
    <MountStep v-if="keyOptions.length" :number="4" title="Or start only the tunnel" where="The same computer" needs="The secret of a long-lived S3 key, saved when you created it">
      <Select v-model="keyId" :options="[...keyOptions]" aria-label="S3 key for the tunnel" />
      <template v-if="lines.manual">
        <CommandBox :text="lines.manual" label="Copy the tunnel commands" />
        <p class="text-xs text-muted-foreground">Paste the secret of the key when asked. The tunnel then prints the command to mount by hand.</p>
      </template>
    </MountStep>
  </ol>
</template>
