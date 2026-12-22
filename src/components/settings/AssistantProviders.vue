<script setup lang="ts">
// Every configured provider in one list: the keys of this browser session, the
// keys sealed on the node, and the sign-ins the node keeps. Adding and editing
// happen in one dialog; a key can be moved between the session and the node.
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ProviderForm from './ProviderForm.vue'
import ProviderIcon from './ProviderIcon.vue'
import VaultGate from './VaultGate.vue'
import { providerChoice, providerKind, providerStatus } from './providerKinds'
import { useAruna } from '@/composables/useAruna'
import { useAssistantChat } from '@/composables/useAssistantChat'
import { useAssistantProviders, type ProviderStorage } from '@/composables/useAssistantProviders'
import { useUserVault } from '@/composables/useUserVault'
import { apiBaseUrl, authToken } from '@/composables/aruna/state'
import { CENTRAL_PROVIDER_ID, testAssistantProvider, type AssistantProvider } from '@/lib/api'
import { toneVariant } from '@/lib/stateBadge'
import { errorMessage } from '@/lib/utils'
import { Check, HardDrive, Lock, MoreHorizontal, Pencil, Plug2, Plus, Server, Sparkles, Star, Trash2 } from '@lucide/vue'

const props = defineProps<{ revision?: number }>()
const { currentUser, sessionEpoch } = useAruna()
const { providers, loading, error, load, remove, check, direct, storageOf, move } = useAssistantProviders()
const { provider: activeProvider, selectProvider } = useAssistantChat()
const { state: vaultState } = useUserVault()

const dialogOpen = ref(false)
const editingId = ref('')
const removingId = ref('')
const movingId = ref('')
const removeError = ref<string | null>(null)
const moveError = ref<string | null>(null)
const testingId = ref('')
const unlocking = ref(false)
const results = ref<Record<string, { ok: boolean; message: string }>>({})

const editingProvider = computed(() =>
  providers.value.find((provider) => provider.provider_id === editingId.value) ?? null)
const removingProvider = computed(() =>
  providers.value.find((provider) => provider.provider_id === removingId.value) ?? null)
const movingProvider = computed(() =>
  providers.value.find((provider) => provider.provider_id === movingId.value) ?? null)
const defaultId = computed(() => activeProvider.value?.provider_id ?? '')
const nodeKeeps = computed(() => vaultState.value !== 'unsupported')

watch(currentUser, (user) => {
  if (user) void load()
}, { immediate: true })
// The refresh of the page header reads the providers again too.
watch(() => props.revision, () => { if (currentUser.value) void load() })
watch(sessionEpoch, closeAll, { flush: 'sync' })
watch(vaultState, (next) => {
  if (next !== 'locked') unlocking.value = false
})
watch(() => currentUser.value?.id ?? '', closeAll, { flush: 'sync' })

function closeAll() {
  dialogOpen.value = false
  editingId.value = ''
  removingId.value = ''
  movingId.value = ''
  results.value = {}
}

function add() {
  editingId.value = ''
  dialogOpen.value = true
}

function edit(provider: AssistantProvider) {
  editingId.value = provider.provider_id
  dialogOpen.value = true
}

function setDialog(open: boolean) {
  dialogOpen.value = open
  if (!open) editingId.value = ''
}

function choice(provider: AssistantProvider) {
  return providerChoice(provider, direct(provider.provider_id))
}

function status(provider: AssistantProvider) {
  return providerStatus(provider, direct(provider.provider_id))
}

function kindTitle(provider: AssistantProvider): string {
  return providerKind(choice(provider)).title
}

function where(provider: AssistantProvider): string {
  const storage = storageOf(provider.provider_id)
  if (storage === 'session') return 'this browser session'
  if (provider.provider_id === CENTRAL_PROVIDER_ID) return 'realm'
  return storage === 'node' ? 'sealed on this node' : 'node'
}

async function moveTo(providerId: string, storage: ProviderStorage) {
  moveError.value = null
  try {
    await move(providerId, storage)
  } catch (cause) {
    moveError.value = errorMessage(cause)
  }
}

// Moving a key to the node needs the keys there unlocked; the gate asks for
// the passphrase first, or for a new one when there is none yet.
function moveToNode(provider: AssistantProvider) {
  if (vaultState.value === 'unlocked') void moveTo(provider.provider_id, 'node')
  else movingId.value = provider.provider_id
}

async function finishMove() {
  const providerId = movingId.value
  movingId.value = ''
  await moveTo(providerId, 'node')
}

// The assistant's provider choice is the default; switching it starts a new chat.
function makeDefault(provider: AssistantProvider) {
  selectProvider(provider.provider_id)
}

async function test(provider: AssistantProvider) {
  const local = direct(provider.provider_id)
  testingId.value = provider.provider_id
  try {
    const result = local
      ? await check(local)
      : await testAssistantProvider(provider.provider_id, { baseUrl: apiBaseUrl.value, token: authToken.value })
    results.value = { ...results.value, [provider.provider_id]: result }
  } catch (cause) {
    results.value = { ...results.value, [provider.provider_id]: { ok: false, message: errorMessage(cause) } }
  } finally {
    testingId.value = ''
  }
}

async function confirmRemove() {
  const providerId = removingId.value
  removingId.value = ''
  removeError.value = null
  try {
    await remove(providerId)
  } catch (cause) {
    removeError.value = errorMessage(cause)
  }
}
</script>

<template>
  <section data-tour="assistant-providers" aria-labelledby="providers-heading">
    <SectionHeading
      id="providers-heading"
      title="Providers"
      :icon="Sparkles"
      :level="3"
      :info="nodeKeeps
        ? 'API keys stay in this browser session, or on this node sealed with your passphrase. A ChatGPT sign-in is kept by the node.'
        : 'API keys stay in this browser tab and are never sent to Aruna; a ChatGPT sign-in is kept by the node.'"
    >
      <template #actions>
        <!-- Where the sections stand at the side, the vault is one of them. -->
        <Button v-if="nodeKeeps" variant="outline" size="sm" class="max-sm:px-2 lg:hidden" as-child>
          <RouterLink :to="{ name: 'settings', query: { tab: 'keys' } }"><Lock class="size-3.5" /> <span class="max-sm:sr-only">Vault</span></RouterLink>
        </Button>
        <Button size="sm" :disabled="!currentUser" @click="add">
          <Plus class="size-3.5" /> Add provider
        </Button>
      </template>
    </SectionHeading>
    <div class="surface overflow-hidden">

    <EmptyState v-if="!currentUser" compact bare :icon="Sparkles" title="Sign in to add providers" />
    <template v-else>
      <Notice v-if="error" tone="error" class="mx-5 mt-4">{{ error }}</Notice>
      <Notice v-if="removeError" tone="error" class="mx-5 mt-4">{{ removeError }}</Notice>
      <Notice v-if="moveError" tone="error" class="mx-5 mt-4">{{ moveError }}</Notice>
      <div v-if="vaultState === 'locked'" class="mx-5 mt-4 space-y-3">
        <Notice>
          <div class="flex flex-wrap items-center gap-2">
            <span class="min-w-0 flex-1">Unlock vault to view providers</span>
            <Button v-if="!unlocking" variant="outline" size="sm" @click="unlocking = true">Unlock</Button>
          </div>
        </Notice>
        <VaultGate v-if="unlocking" @done="unlocking = false" />
      </div>

      <EmptyState
        v-if="!providers.length"
        compact
        bare
        :icon="Sparkles"
        title="No providers"
      />

      <ul v-else class="divide-y divide-border-subtle">
        <li v-for="provider in providers" :key="provider.provider_id" class="px-5 py-3">
          <!-- On a phone the state stands below the name, which then keeps the width. -->
          <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
            <ProviderIcon :choice="choice(provider)" :title="kindTitle(provider)" />
            <div class="min-w-0">
              <div class="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <span class="min-w-0 text-sm font-medium text-foreground">{{ provider.label }}</span>
                <span v-if="provider.provider_id === defaultId" class="text-xs text-muted-foreground">Default</span>
              </div>
              <p class="flex flex-wrap gap-x-4 type-secondary">
                <span>Model: {{ provider.default_model || 'None chosen' }}</span><span>Key: {{ where(provider) }}</span>
              </p>
            </div>
            <Spinner v-if="testingId === provider.provider_id" label="Testing the provider" class="max-sm:order-last max-sm:col-start-2" />
            <Badge state v-else size="sm" :variant="toneVariant(status(provider).tone)" class="max-sm:order-last max-sm:col-start-2 max-sm:w-fit">
              {{ status(provider).label }}
            </Badge>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <Button variant="ghost" size="icon-sm" :aria-label="`Actions for ${provider.label}`">
                  <MoreHorizontal class="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" class="w-52">
                <DropdownMenuItem
                  :disabled="provider.provider_id === defaultId || status(provider).tone !== 'done'"
                  @click="makeDefault(provider)"
                >
                  <Star class="size-3.5" /> Set as default
                </DropdownMenuItem>
                <DropdownMenuItem v-if="direct(provider.provider_id)" @click="edit(provider)">
                  <Pencil class="size-3.5" /> Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="nodeKeeps && storageOf(provider.provider_id) === 'session'"
                  @click="moveToNode(provider)"
                >
                  <HardDrive class="size-3.5" /> Move to this node
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="storageOf(provider.provider_id) === 'node'"
                  @click="moveTo(provider.provider_id, 'session')"
                >
                  <HardDrive class="size-3.5" /> Move to this browser session
                </DropdownMenuItem>
                <DropdownMenuItem v-if="provider.provider_id !== CENTRAL_PROVIDER_ID" :disabled="Boolean(testingId)" @click="test(provider)">
                  <Plug2 class="size-3.5" /> Test connection
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="provider.provider_id !== CENTRAL_PROVIDER_ID"
                  class="text-destructive"
                  @click="removingId = provider.provider_id"
                >
                  <Trash2 class="size-3.5" /> Remove
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <p
            v-if="results[provider.provider_id]"
            class="mt-1.5 pl-12 text-xs"
            :class="results[provider.provider_id].ok ? 'text-status-ok' : 'text-destructive'"
          >
            <Check v-if="results[provider.provider_id].ok" class="mr-1 inline size-3.5" />
            {{ results[provider.provider_id].message }}
          </p>
        </li>
      </ul>
    </template>

    <Dialog :open="dialogOpen" @update:open="setDialog">
      <DialogContent class="max-w-2xl">
        <DialogHeader>
          <DialogTitle :icon="Sparkles">{{ editingProvider ? 'Edit provider' : 'Add provider' }}</DialogTitle>
          <DialogDescription>
            The assistant talks to this provider from your browser unless the node holds the credential.
          </DialogDescription>
        </DialogHeader>
        <ProviderForm
          :key="editingId || 'new'"
          :provider="editingProvider"
          @done="setDialog(false)"
          @cancel="setDialog(false)"
        />
      </DialogContent>
    </Dialog>

    <Dialog :open="Boolean(removingProvider)" @update:open="(open: boolean) => { if (!open) removingId = '' }">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="Trash2" danger>Remove {{ removingProvider?.label }}?</DialogTitle>
          <DialogDescription>
            The assistant stops using it. A key is removed from where it is kept; a node sign-in is revoked.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="removingId = ''">Cancel</Button>
          <Button variant="destructive" size="sm" @click="confirmRemove">Remove</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog :open="Boolean(movingProvider)" @update:open="(open: boolean) => { if (!open) movingId = '' }">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="Server">Move {{ movingProvider?.label }} to this node</DialogTitle>
          <DialogDescription>
            The key is sealed with your passphrase before it reaches the node, and follows you to other browsers.
          </DialogDescription>
        </DialogHeader>
        <VaultGate @done="finishMove" />
      </DialogContent>
    </Dialog>
    </div>
  </section>
</template>
