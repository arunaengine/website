<script setup lang="ts">
// Enrolls one Linux computer for NFS on a node, or changes the key of one. The computer makes its own
// key and signs the enrollment text; only the certificate and the signature are pasted here.
import { computed, ref, watch } from 'vue'
import { Copy, KeyRound, Monitor } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Textarea from '@/components/ui/Textarea.vue'
import CommandBox from '@/components/mounts/CommandBox.vue'
import MountStep from '@/components/mounts/MountStep.vue'
import type { ListNode } from '@/components/settings/nodeLists'
import { enrollHost, rotateHost, type NfsHost } from '@/lib/api'
import { keyFingerprint, readPem } from '@/lib/mounts/certificate'
import { enrollLines, ROTATE_FINISH, TLS_SETUP } from '@/lib/mounts/commands'
import { badNetwork, refusal, splitNetworks } from '@/lib/mounts/rules'
import { copyToClipboard, truncateMiddle } from '@/lib/utils'

const props = defineProps<{ open: boolean; node: ListNode | null; userId: string; host?: NfsHost | null }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'done', host: NfsHost): void }>()

const rotate = computed(() => Boolean(props.host))
const lines = computed(() => enrollLines(props.userId, rotate.value))
const pem = ref('')
const proof = ref('')
const networks = ref('')
const pool = ref(false)
const fingerprint = ref('')
const error = ref<string | null>(null)
const busy = ref(false)
const done = ref<NfsHost | null>(null)
let opening = 0

watch(
  () => props.open,
  (open) => {
    opening++
    if (!open) return
    pem.value = ''
    proof.value = ''
    networks.value = ''
    pool.value = false
    fingerprint.value = ''
    error.value = null
    busy.value = false
    done.value = null
  },
  { immediate: true },
)

watch(pem, async (text) => {
  const read = readPem(text)
  const digest = read ? await keyFingerprint(read.spki) : ''
  if (text === pem.value) fingerprint.value = digest
})

async function submit(): Promise<void> {
  const target = props.node
  if (!target || busy.value) return
  const read = readPem(pem.value)
  const list = splitNetworks(networks.value)
  if (!read) return void (error.value = 'Paste the certificate from step 1. It starts with -----BEGIN CERTIFICATE-----.')
  if (!proof.value.trim()) return void (error.value = 'Paste the signature from step 2.')
  if (!rotate.value && !list.length) return void (error.value = 'Add at least one network. Without one the node admits no connection.')
  if (badNetwork(list)) return void (error.value = `${badNetwork(list)} is no network in CIDR notation, such as 10.20.0.0/16.`)
  const mine = opening
  const digest = await keyFingerprint(read.spki)
  const key = read.kind === 'certificate' ? { certificate_pem: pem.value.trim() } : { public_key_pem: pem.value.trim() }
  const request = { fingerprints: [digest], proof: proof.value.trim(), ...key }
  busy.value = true
  error.value = null
  try {
    const host = props.host
      ? await rotateHost(props.host.host_id, request, target.client)
      : await enrollHost({ ...request, allowed_networks: list, worker_pool: pool.value }, target.client)
    if (mine !== opening) return
    done.value = host
    emit('done', host)
  } catch (cause) {
    if (mine !== opening) return
    error.value = refusal(cause, {
      403: 'The signature does not match this certificate. Run step 2 again with the same certificate.',
      404: 'This computer is revoked or gone. Read the list again.',
      409: 'Another change to this computer ran at the same time. Read the list again.',
    })
  } finally {
    if (mine === opening) busy.value = false
  }
}
</script>

<template>
  <Dialog :open="props.open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <component :is="rotate ? KeyRound : Monitor" class="h-4 w-4 text-primary" />
          {{ done ? (rotate ? 'Key changed' : 'Computer enrolled') : rotate ? 'Change the key of this computer' : 'Enroll a computer' }}
        </DialogTitle>
        <DialogDescription v-if="!done">
          {{ rotate ? `Computer ${props.host?.host_id} on ${props.node?.label}.` : `Lets one Linux computer mount from ${props.node?.label} over NFS with TLS.` }}
        </DialogDescription>
      </DialogHeader>

      <div v-if="done" class="space-y-4">
        <Notice tone="success">{{ rotate ? 'Key changed. Open connections of this computer were closed.' : `Computer enrolled on ${props.node?.label}.` }}</Notice>
        <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div><dt class="text-xs text-muted-foreground">Computer ID</dt><dd class="font-mono text-xs">{{ done.host_id }}</dd></div>
          <div><dt class="text-xs text-muted-foreground">Key fingerprint</dt><dd class="font-mono text-xs [overflow-wrap:anywhere]">{{ done.fingerprints[0] }}</dd></div>
        </dl>
        <ol class="space-y-4">
          <MountStep v-if="rotate" :number="1" title="Put the new key in place" where="The same Linux computer, as root">
            <CommandBox :text="ROTATE_FINISH" label="Copy the commands" />
            <p class="text-xs text-muted-foreground">Mounts of this computer connect again with the new key.</p>
          </MountStep>
          <MountStep v-else :number="1" title="Set up TLS for NFS" where="The enrolled computer, as root" needs="Linux 6.5 or later with ktls-utils (tlshd)">
            <CommandBox :text="TLS_SETUP" label="Copy the TLS setup" />
            <p class="text-xs text-muted-foreground">Next, mount a bucket or folder for this computer.</p>
          </MountStep>
        </ol>
      </div>

      <div v-else class="space-y-4">
        <Notice v-if="rotate" tone="warning">
          Every open connection of this computer closes when the key changes. Its mounts stay and work again with the new key.
        </Notice>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs text-muted-foreground">Steps 1 and 2 as one script for the computer.</p>
          <Button variant="outline" size="sm" @click="copyToClipboard(`${lines.make}\n${lines.sign}`)"><Copy class="h-3.5 w-3.5" /> Copy both steps</Button>
        </div>
        <ol class="space-y-4">
          <MountStep :number="1" :title="rotate ? 'Make a new key and certificate' : 'Make a key and certificate'" where="The Linux computer you want to enroll, as root" needs="OpenSSL 3">
            <CommandBox :text="lines.make" label="Copy the key commands" />
            <p class="text-xs text-muted-foreground">The last command prints the certificate. The key never leaves the computer.</p>
          </MountStep>
          <MountStep :number="2" title="Sign the enrollment text" where="The same computer" needs="Step 1">
            <CommandBox :text="lines.sign" label="Copy the signing command" />
            <p class="text-xs text-muted-foreground">It prints one line: the signature.</p>
          </MountStep>
          <MountStep :number="3" title="Paste both here" where="This page">
            <label class="block space-y-1">
              <span class="text-xs font-medium text-foreground">Certificate</span>
              <Textarea v-model="pem" rows="4" placeholder="-----BEGIN CERTIFICATE-----" spellcheck="false" aria-label="Certificate" />
              <span class="block text-xs text-muted-foreground">
                {{ fingerprint ? `Key fingerprint ${truncateMiddle(fingerprint, 10, 6)}` : 'The key fingerprint shows here once the certificate is pasted.' }}
              </span>
            </label>
            <label class="block space-y-1">
              <span class="text-xs font-medium text-foreground">Signature</span>
              <Input v-model="proof" class="font-mono" autocomplete="off" spellcheck="false" placeholder="The line from step 2" aria-label="Signature" />
            </label>
            <template v-if="!rotate">
              <label class="block space-y-1">
                <span class="text-xs font-medium text-foreground">Networks the computer connects from</span>
                <Input v-model="networks" placeholder="10.20.0.0/16" spellcheck="false" aria-label="Networks the computer connects from" />
                <span class="block text-xs text-muted-foreground">CIDR notation such as 10.20.0.0/16, separated by commas. The node admits no other source address.</span>
              </label>
              <label class="flex items-center gap-2 text-sm text-foreground">
                <input v-model="pool" type="checkbox" /> A worker pool that runs System jobs, not a personal computer
              </label>
            </template>
          </MountStep>
        </ol>
        <Notice v-if="error" tone="error">{{ error }}</Notice>
      </div>

      <DialogFooter>
        <template v-if="done">
          <Button @click="emit('update:open', false)">Close</Button>
        </template>
        <template v-else>
          <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
          <Button :disabled="busy || !props.node" @click="submit"><Spinner v-if="busy" label="Sending" class="text-current" /> {{ rotate ? 'Change key' : 'Enroll' }}</Button>
        </template>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
