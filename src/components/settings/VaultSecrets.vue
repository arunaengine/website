<script setup lang="ts">
// Private secrets kept only inside the passphrase-sealed vault: the node stores ciphertext and never
// sees them. Shown values hide again after 30 seconds, on lock and when the panel closes.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Ellipsis, Key, Plus } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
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
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import { useUserVault } from '@/composables/useUserVault'
import type { VaultSecretEntry } from '@/lib/vault/crypto'
import { errorMessage, formatDateTime, relativeTime } from '@/lib/utils'

const { state, secrets, payloadBytes, maxPayloadBytes, upsertSecret, deleteSecret } = useUserVault()

const SHOW_MS = 30_000
const kib = (bytes: number) => `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KiB`
const capacity = computed(() => `${kib(payloadBytes.value)} / ${kib(maxPayloadBytes)}`)
const nearlyFull = computed(() => payloadBytes.value > maxPayloadBytes * 0.9)

const sorted = computed(() => [...secrets.value].sort((a, b) => a.name.localeCompare(b.name)))
const page = ref(1)
const pageSize = ref(10)
const shown = computed(() => sorted.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

const visible = ref<string | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
function hide() {
  clearTimeout(timer)
  timer = undefined
  visible.value = null
}
function show(id: string) {
  hide()
  visible.value = id
  timer = setTimeout(hide, SHOW_MS)
}
watch(state, (now) => now !== 'unlocked' && hide())
onBeforeUnmount(hide)

const editing = ref<VaultSecretEntry | null>(null)
const editOpen = ref(false)
const name = ref('')
const value = ref('')
const note = ref('')
const busy = ref(false)
const failure = ref<string | null>(null)

function openEdit(entry: VaultSecretEntry | null) {
  editing.value = entry
  name.value = entry?.name ?? ''
  value.value = entry?.value ?? ''
  note.value = entry?.note ?? ''
  failure.value = null
  editOpen.value = true
}
watch(editOpen, (open) => {
  if (open) return
  value.value = ''
  editing.value = null
})

const canSave = computed(() => Boolean(name.value.trim() && value.value) && !busy.value)

async function save() {
  if (!canSave.value) return
  busy.value = true
  failure.value = null
  try {
    await upsertSecret({ id: editing.value?.id, name: name.value.trim(), value: value.value, note: note.value.trim() || undefined })
    editOpen.value = false
  } catch (cause) {
    failure.value = errorMessage(cause)
  } finally {
    busy.value = false
  }
}

const removing = ref<VaultSecretEntry | null>(null)
const removeError = ref<string | null>(null)
const removeOpen = computed({
  get: () => removing.value !== null,
  set: (open: boolean) => {
    if (!open) removing.value = null
  },
})
async function confirmRemove() {
  const entry = removing.value
  if (!entry) return
  busy.value = true
  removeError.value = null
  try {
    await deleteSecret(entry.id)
    if (visible.value === entry.id) hide()
    removing.value = null
  } catch (cause) {
    removeError.value = errorMessage(cause)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="space-y-3" data-vault-secrets>
    <div class="flex flex-wrap items-center gap-3">
      <div class="min-w-0 flex-1">
        <p class="text-sm font-medium text-foreground">Vault secrets</p>
        <p class="text-xs text-muted-foreground">Sealed with your passphrase only. No node can read them.</p>
      </div>
      <span class="text-xs tabular-nums" :class="nearlyFull ? 'text-status-warn' : 'text-muted-foreground'" data-capacity>{{ capacity }}</span>
      <Button size="sm" variant="outline" data-add-private @click="openEdit(null)"><Plus class="size-3.5" /> Add</Button>
    </div>

    <EmptyState v-if="!sorted.length" compact bare class="px-0!" :icon="Key" title="No vault secrets" />
    <ul v-else class="divide-y divide-border-subtle">
      <li v-for="entry in shown" :key="entry.id" class="py-3" :data-private="entry.name">
        <div class="flex flex-wrap items-center gap-2">
          <IconTile :icon="Key" size="sm" class="mr-1" />
          <div class="min-w-0 flex-1">
            <p class="break-all text-sm font-medium text-foreground">{{ entry.name }}</p>
            <p class="flex flex-wrap gap-x-4 type-secondary"><span v-if="entry.note">{{ entry.note }}</span><span :title="formatDateTime(entry.updatedAt)">Updated {{ relativeTime(entry.updatedAt) }}</span></p>
          </div>
          <Button v-if="visible !== entry.id" variant="outline" size="sm" data-show @click="show(entry.id)">Show value</Button>
          <Button v-else variant="outline" size="sm" data-hide @click="hide">Hide</Button>
          <CopyButton :value="entry.value" :label="`Copy ${entry.name}`" />
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" size="icon-sm" :aria-label="`Actions for ${entry.name}`" :title="`Actions for ${entry.name}`"><Ellipsis class="size-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem @click="openEdit(entry)">Edit</DropdownMenuItem>
              <DropdownMenuItem class="text-destructive focus:text-destructive" @click="removing = entry">Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <p v-if="visible === entry.id" class="mt-2 break-all rounded-md bg-muted/40 px-2.5 py-1.5 font-mono text-xs text-foreground" data-value>{{ entry.value }}</p>
      </li>
    </ul>
    <ListPager v-if="sorted.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="sorted.length" />

    <Dialog :open="editOpen" @update:open="(open: boolean) => (editOpen = open)">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="Key">{{ editing ? `Edit ${editing.name}` : 'Add vault secret' }}</DialogTitle>
          <DialogDescription>Sealed in your vault with your passphrase. Workflows and plugins cannot use it.</DialogDescription>
        </DialogHeader>
        <form class="space-y-3" @submit.prevent="save">
          <div>
            <label class="text-xs font-medium text-foreground" for="private-name">Name</label>
            <Input id="private-name" v-model="name" class="mt-1.5" autocomplete="off" />
          </div>
          <div>
            <label class="text-xs font-medium text-foreground" for="private-value">Value</label>
            <Input id="private-value" v-model="value" type="password" class="mt-1.5 font-mono" autocomplete="new-password" />
          </div>
          <div>
            <label class="text-xs font-medium text-foreground" for="private-note">Note</label>
            <Input id="private-note" v-model="note" class="mt-1.5" autocomplete="off" />
          </div>
          <Notice v-if="failure" tone="error">{{ failure }}</Notice>
        </form>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="editOpen = false">Cancel</Button>
          <Button size="sm" :disabled="!canSave" data-save-private @click="save">{{ busy ? 'Saving' : 'Save' }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDialog
      v-model:open="removeOpen"
      :title="`Delete ${removing?.name ?? ''}`"
      description="It is gone from the vault in every browser."
      confirm-label="Delete"
      :busy="busy"
      :error="removeError"
      @confirm="confirmRemove"
    />
  </div>
</template>
