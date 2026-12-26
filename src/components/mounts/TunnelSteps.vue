<script setup lang="ts">
// The steps of `aruna-cli mount`: SMB through the HTTPS tunnel of the node that holds the bucket,
// from any network. The CLI mounts with a temporary key; a long-lived key can start only the tunnel.
// Windows can also sync with Cloud Files, which renews an S3 session and needs no SMB key.
import { computed } from 'vue'
import { Plus } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import CommandBox from '@/components/mounts/CommandBox.vue'
import MountStep from '@/components/mounts/MountStep.vue'
import { tunnelLines, type System } from '@/lib/mounts/commands'

const props = withDefaults(defineProps<{
  system: System
  api: string
  nodeId: string
  bucket: string
  prefix: string
  readOnly: boolean
  /** SMB cannot write even when Cloud Files on Windows can (for example on a vault-locked bucket). */
  smbReadOnly?: boolean
  smbReadOnlyReason?: string | null
  keyOptions: ReadonlyArray<{ value: string; label: string }>
  /** Why the CLI cannot make its own temporary SMB key here; then SMB needs a long-lived key. */
  blocked?: string | null
  /** The person may read the folder, so a Cloud Files session can open it. */
  readable?: boolean
  /** The node takes SMB over its HTTPS tunnel; without it only Cloud Files on Windows is left. */
  smb?: boolean
  /** Whether SMB can be offered is still being read; Cloud Files on Windows shows meanwhile. */
  smbPending?: boolean
  offerKey?: boolean
}>(), { blocked: null, readable: true, smb: true, smbPending: false, offerKey: false, smbReadOnly: false, smbReadOnlyReason: null })
const emit = defineEmits<{ (e: 'create-key'): void }>()
const keyId = defineModel<string>('keyId', { default: '' })

const lines = computed(() => tunnelLines(props.system, props.api, props.nodeId, props.bucket, props.prefix, props.readOnly, keyId.value || undefined, props.readOnly || props.smbReadOnly))
const cloud = computed(() => (props.system === 'windows' && props.readable ? lines.value.cloud : null))
const smbAuto = computed(() => props.smb && !props.blocked)
const steps = computed(() => [
  'login',
  ...(smbAuto.value || cloud.value ? ['mount'] : []),
  ...(props.smb && props.keyOptions.length ? ['manual'] : []),
  'stop',
] as const)
const where = computed(() => ({ windows: 'Your Windows computer, in PowerShell', mac: 'Your Mac, in Terminal', linux: 'Your Linux computer, in a terminal of your desktop session' })[props.system])
const temporary = 'Its temporary key lasts 12 hours, and the CLI unmounts before it ends.'
const result = computed(() => ({
  windows: `Windows 11 24H2 and later connect the next free drive over SMB. ${temporary}`,
  mac: `It mounts at ~/Aruna/${props.bucket}. ${temporary}`,
  linux: `It mounts with gio, as the file manager does, and prints where. ${temporary}`,
})[props.system])
const stop = computed(() => (!props.smb ? 'Press Ctrl+C where the command runs.' : props.system === 'windows'
  ? 'Press Ctrl+C where the command runs. If an SMB drive is busy, press it again within 3 seconds to stop anyway.'
  : 'Press Ctrl+C where the command runs. If the folder is busy, press it again within 3 seconds to stop anyway.'))
const keyNeeds = computed(() => `The secret of a long-lived S3 key, saved when you created it${props.system === 'windows' ? ', and Windows 11 24H2 or later for SMB on a custom port' : ''}`)
const fallback = computed(() => {
  if (cloud.value) return props.keyOptions.length ? 'Cloud Files still works, or start the SMB tunnel with a long-lived S3 key.' : 'Cloud Files still works.'
  return props.keyOptions.length ? 'Start the tunnel with a long-lived S3 key instead.' : 'Only a long-lived S3 key of yours on this node works here.'
})
</script>

<template>
  <div class="space-y-4">
    <p v-if="!smb && smbPending" class="text-xs text-muted-foreground">Checking SMB over HTTPS on this node. Cloud Files works without it.</p>
    <Notice v-else-if="!smb" tone="info">SMB over HTTPS is not on or not confirmed for this node. Cloud Files works without it.</Notice>
    <Notice v-else-if="blocked" tone="warning">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span>{{ blocked }} {{ fallback }}</span>
        <Button v-if="!keyOptions.length && offerKey" variant="outline" size="sm" @click="emit('create-key')"><Plus class="h-3.5 w-3.5" /> New key</Button>
      </div>
    </Notice>
    <ol v-if="steps.length > 2" class="space-y-4">
      <template v-for="(kind, index) in steps" :key="kind">
        <MountStep v-if="kind === 'login'" :number="index + 1" title="Sign in once" :where="where" needs="aruna-cli on this computer">
          <CommandBox :text="lines.login" label="Copy the sign-in command" />
          <p class="text-xs text-muted-foreground">Paste a token from Settings, Access, Sign-ins when it asks.</p>
        </MountStep>
        <MountStep v-else-if="kind === 'mount'" :number="index + 1" :title="smbAuto ? 'Mount' : 'Mount with Cloud Files'" where="The same computer" needs="Step 1">
          <template v-if="smbAuto">
            <CommandBox :text="lines.mount" label="Copy the mount command" />
            <p class="text-xs text-muted-foreground">{{ result }}</p>
            <p v-if="smbReadOnly && !readOnly && smbReadOnlyReason" class="text-xs text-muted-foreground">{{ smbReadOnlyReason }}</p>
          </template>
          <template v-if="cloud">
            <CommandBox :text="cloud" label="Copy the Cloud Files command" />
            <p class="text-xs text-muted-foreground">Any Windows: Cloud Files syncs Aruna\{{ bucket }} in your user folder, on a session the CLI renews.</p>
          </template>
        </MountStep>
        <MountStep v-else-if="kind === 'manual'" :number="index + 1" :title="steps.includes('mount') ? 'Or start only the tunnel' : 'Start the tunnel with a long-lived key'" where="The same computer" :needs="keyNeeds">
          <Select v-model="keyId" :options="[...keyOptions]" aria-label="S3 key for the tunnel" />
          <template v-if="lines.manual">
            <CommandBox :text="lines.manual" label="Copy the tunnel commands" />
            <p class="text-xs text-muted-foreground">Paste the secret of the key when asked. The key stays only in this one run. The tunnel then prints the command to mount by hand.</p>
          </template>
        </MountStep>
        <MountStep v-else :number="index + 1" title="Unmount when you are done" where="The same computer">
          <p class="text-xs text-muted-foreground">{{ stop }}</p>
        </MountStep>
      </template>
    </ol>
  </div>
</template>
