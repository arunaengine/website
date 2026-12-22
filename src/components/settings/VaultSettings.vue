<script setup lang="ts">
// Your secrets: named ones the realm keeps for workflows, and the passphrase-sealed vault with
// provider keys, key pairs and private secrets. Create, unlock, change, lock or reset the vault.
import { Lock, LockKeyhole, Trash2 } from '@lucide/vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { computed, onMounted, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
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
import VaultCreateForm from './VaultCreateForm.vue'
import VaultRealmNote from './VaultRealmNote.vue'
import VaultRecoveryCode from './VaultRecoveryCode.vue'
import VaultSecrets from './VaultSecrets.vue'
import VaultUnlockForm from './VaultUnlockForm.vue'
import SecretsPanel from '@/components/secrets/SecretsPanel.vue'
import { useUserVault } from '@/composables/useUserVault'
import { MIN_KEY_HOLDER_PASSPHRASE_LENGTH } from '@/lib/vault/crypto'
import { errorMessage } from '@/lib/utils'

const props = withDefaults(defineProps<{ revision?: number }>(), { revision: 0 })
const { state, loaded, loading, error, load, lock, changePassphrase, reset, providers, keypairCount, activeKeyId } = useUserVault()

// The page reads the vault itself, so a reload shows its keys without visiting another page first.
onMounted(() => void load())
watch(() => props.revision, () => void load())
// A lock also hides the values shown in My secrets.
const locks = ref(0)
watch(state, (now, before) => {
  if (before === 'unlocked' && now !== 'unlocked') locks.value++
})

const changing = ref(false)
const resetting = ref(false)
const useRecovery = ref(false)
const current = ref('')
const next = ref('')
const repeat = ref('')
const busy = ref(false)
const failure = ref<string | null>(null)

const canChange = computed(() =>
  current.value.trim().length > 0
  && next.value.length >= MIN_KEY_HOLDER_PASSPHRASE_LENGTH
  && repeat.value === next.value
  && !busy.value)

function openChange() {
  current.value = ''
  next.value = ''
  repeat.value = ''
  useRecovery.value = false
  failure.value = null
  changing.value = true
}

function openReset() {
  failure.value = null
  resetting.value = true
}

async function confirmChange() {
  if (!canChange.value) return
  busy.value = true
  failure.value = null
  try {
    const secret = useRecovery.value ? { recoveryCode: current.value } : { passphrase: current.value }
    await changePassphrase(secret, next.value)
    changing.value = false
  } catch (cause) {
    failure.value = errorMessage(cause)
  } finally {
    busy.value = false
  }
}

async function confirmReset() {
  busy.value = true
  failure.value = null
  try {
    await reset()
    resetting.value = false
  } catch (cause) {
    failure.value = errorMessage(cause)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="space-y-8">
  <SecretsPanel
    scope="user"
    :can-write="true"
    :revision="revision"
    :wipe-key="locks"
    readable-default
    title="My secrets"
    description="Named secrets your workflows can use, stored sealed on the realm. Readable ones can be shown again."
  />
  <section data-tour="vault-settings" aria-labelledby="vault-heading">
    <SectionHeading id="vault-heading" title="Passphrase-sealed vault" :icon="Lock" :level="3" info="Holds your assistant provider keys, your key pairs and private secrets, sealed with a passphrase only you know. Lock it when you are done." />
    <div class="surface overflow-hidden">
    <div class="px-5 py-4">
      <VaultRecoveryCode class="mb-4" />
      <Spinner v-if="loading && !loaded" label="Reading your vault" show-label />
      <Notice v-else-if="error" tone="error">The vault on this node could not be read: {{ error }}</Notice>
      <p v-else-if="state === 'unsupported'" class="text-xs text-muted-foreground">
        This node cannot keep a vault. Provider keys stay in this browser session.
      </p>
      <template v-else-if="state === 'absent'">
        <p class="text-xs text-muted-foreground">
          Choose a passphrase to start. A recovery code is shown once; it opens the vault if you forget the passphrase.
        </p>
        <VaultCreateForm class="mt-3" />
      </template>
      <template v-else-if="state === 'locked'">
        <p class="text-sm font-medium text-foreground">Locked</p>
        <p class="mt-0.5 text-xs text-muted-foreground">
          Its keys and private secrets are sealed with your passphrase. Unlock it to use them in this browser.
        </p>
        <VaultUnlockForm class="mt-3" />
      </template>
      <template v-else>
      <div class="flex flex-wrap items-center gap-3">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="text-sm font-medium text-foreground">Vault on this node</span>
            <Badge state size="sm" variant="success">Unlocked</Badge>
          </div>
          <p class="mt-0.5 text-xs text-muted-foreground">
            It stays unlocked in this browser until you lock it or sign out.
          </p>
        </div>
        <div class="flex shrink-0 flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" @click="openChange">Change passphrase</Button>
          <Button variant="outline" size="sm" @click="lock">Lock</Button>
          <Button variant="ghost" size="sm" class="text-destructive" @click="openReset">Reset</Button>
        </div>
      </div>
      <dl class="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3" data-inventory>
        <div>
          <dt class="text-xs text-muted-foreground">Assistant provider keys</dt>
          <dd class="tabular-nums">{{ providers.length }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">Key pairs</dt>
          <dd class="tabular-nums">{{ keypairCount }}</dd>
        </div>
        <div class="min-w-0">
          <dt class="text-xs text-muted-foreground">Active key</dt>
          <dd class="truncate font-mono text-xs" :title="activeKeyId ?? undefined">{{ activeKeyId ?? 'None' }}</dd>
        </div>
      </dl>
      <VaultSecrets class="mt-4 border-t border-border-subtle pt-4" />
      </template>
    </div>

    <Dialog :open="changing" @update:open="(open: boolean) => (changing = open)">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="LockKeyhole">Change passphrase</DialogTitle>
          <DialogDescription>
            The vault on the node is sealed again with the new passphrase. The recovery code stays valid.
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-3">
          <VaultRealmNote action="change" />
          <div>
            <label class="text-xs font-medium text-foreground" for="vault-current">
              {{ useRecovery ? 'Recovery code' : 'Current passphrase' }}
            </label>
            <Input
              id="vault-current"
              v-model="current"
              :type="useRecovery ? 'text' : 'password'"
              class="mt-1.5"
              :autocomplete="useRecovery ? 'off' : 'current-password'"
            />
            <button type="button" class="mt-1 text-xs text-primary hover:underline" @click="useRecovery = !useRecovery">
              {{ useRecovery ? 'Use the current passphrase' : 'Use the recovery code' }}
            </button>
          </div>
          <div>
            <label class="text-xs font-medium text-foreground" for="vault-next">New passphrase</label>
            <Input
              id="vault-next"
              v-model="next"
              type="password"
              class="mt-1.5"
              autocomplete="new-password"
              :placeholder="`At least ${MIN_KEY_HOLDER_PASSPHRASE_LENGTH} characters`"
            />
          </div>
          <div>
            <label class="text-xs font-medium text-foreground" for="vault-next-repeat">Repeat new passphrase</label>
            <Input
              id="vault-next-repeat"
              v-model="repeat"
              type="password"
              class="mt-1.5"
              autocomplete="new-password"
              :invalid="repeat && repeat !== next ? 'error' : undefined"
            />
          </div>
          <Notice v-if="failure" tone="error">{{ failure }}</Notice>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="changing = false">Cancel</Button>
          <Button size="sm" :disabled="!canChange" @click="confirmChange">{{ busy ? 'Changing' : 'Change passphrase' }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog :open="resetting" @update:open="(open: boolean) => (resetting = open)">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="Trash2" danger>Reset your vault?</DialogTitle>
          <DialogDescription>
            This deletes the sealed vault from this node. Every provider key, key pair and private secret kept there
            is lost, in every browser, and the recovery code stops working. Keys in this browser session and a
            ChatGPT sign-in are kept. My secrets stay.
          </DialogDescription>
        </DialogHeader>
        <Notice v-if="failure" tone="error">{{ failure }}</Notice>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="resetting = false">Cancel</Button>
          <Button variant="destructive" size="sm" :disabled="busy" @click="confirmReset">Reset</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </div>
  </section>
  </div>
</template>
