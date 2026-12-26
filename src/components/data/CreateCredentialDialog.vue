<script setup lang="ts">
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import GroupSelect from '@/components/groups/GroupSelect.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import CreateGroupDialog from '@/components/groups/CreateGroupDialog.vue'
import SecretPanel from '@/components/onboarding/SecretPanel.vue'
import { computed, ref, watch } from 'vue'
import { ChevronDown, Code2, KeyRound, Plus, ShieldAlert, X } from '@lucide/vue'
import { useAruna } from '@/composables/useAruna'
import { useS3 } from '@/composables/useS3'
import { shellQuote } from '@/lib/onboarding-config'
import { useTokenBuckets } from '@/composables/useTokenBuckets'
import { useUserSessions } from '@/composables/useUserSessions'
import { issueKeys } from '@/composables/aruna/groups'
import { errorMessage } from '@/lib/utils'
import { toBase64 } from '@/lib/vault/crypto'
import { importPrivateKey } from '@/lib/vault/hpke'
import { ApiError, ENCRYPTION_CODES, type CreateS3CredentialsResponse, type CreateSessionResponse } from '@/lib/api'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
}>()

const { myGroups, userInfo, saving, createS3Credentials } = useAruna()
const { connectedEndpoint } = useS3()
const { create: createUserSession } = useUserSessions()

type CredentialKind = 's3' | 'bearer'

const KIND_OPTIONS: Array<{ value: CredentialKind; title: string; hint: string; icon: unknown }> = [
  { value: 's3', title: 'S3 access key', hint: 'S3 clients and the TES facade', icon: KeyRound },
  { value: 'bearer', title: 'Bearer token', hint: 'The REST API of this node', icon: Code2 },
]

// The node caps a session at the caller's remaining lifetime and at 24 hours.
const TOKEN_EXPIRY_OPTIONS = [
  { value: '3600', label: '1 hour' },
  { value: '28800', label: '8 hours' },
  { value: '86400', label: '24 hours' },
]

const EXPIRY_OPTIONS = [
  { value: '3600', label: '1 hour' },
  { value: '86400', label: '1 day' },
  { value: '604800', label: '7 days' },
  { value: '2592000', label: '30 days' },
  { value: '31536000', label: '1 year' },
]

const kind = ref<CredentialKind>('s3')
const groupId = ref('')
const expiresIn = ref('2592000')
const submitError = ref<string | null>(null)
const created = ref<CreateS3CredentialsResponse | null>(null)
const createGroupOpen = ref(false)
const tokenLabel = ref('')
const tokenExpiresIn = ref('86400')
const tokenBusy = ref(false)
const createdToken = ref<CreateSessionResponse | null>(null)

interface Restriction {
  pattern: string
  permission: string
}
const restrictions = ref<Restriction[]>([])
const showRestrictions = ref(false)
const showEncrypted = ref(false)
const encryptedBuckets = ref<string[]>([])
/** The hex token key made in this browser, shown once; the node gets only its public key. */
const sessionToken = ref<string | null>(null)
const {
  buckets: tokenChoices,
  state: tokenState,
  error: tokenError,
  unchecked,
  recheck,
  page: tokenPage,
  hasNext: tokenNext,
  hasPrevious: tokenPrevious,
  nextPage: nextTokenPage,
  previousPage: previousTokenPage,
} = useTokenBuckets(groupId, computed(() => props.open && showEncrypted.value))
// Choices on other pages stay chosen; another group starts over.
watch(groupId, () => (encryptedBuckets.value = []))

function toggleBucket(name: string) {
  encryptedBuckets.value = encryptedBuckets.value.includes(name)
    ? encryptedBuckets.value.filter((entry) => entry !== name)
    : [...encryptedBuckets.value, name]
}

const PERMISSION_OPTIONS = [
  { value: 'read', label: 'read' },
  { value: 'write', label: 'write' },
  { value: 'deny', label: 'deny' },
]

function addRestriction() {
  restrictions.value.push({ pattern: '', permission: 'read' })
}

function removeRestriction(index: number) {
  restrictions.value.splice(index, 1)
}

function hasWriteAccess(groupId: string): boolean {
  const group = userInfo.value?.groups.find((entry) => entry.group_id === groupId)
  return Boolean(
    group?.roles.some((role) =>
      Object.values(role.permissions).some((permission) => permission.toLowerCase() === 'write'),
    ),
  )
}

const groupOptions = computed(() =>
  myGroups.value.map((group) => ({
    value: group.id,
    label: hasWriteAccess(group.id) ? group.name : `${group.name} (read only)`,
  })),
)

const cliSnippet = computed(() => {
  if (!created.value) return ''
  const endpoint = shellQuote(connectedEndpoint.value ?? '<s3-endpoint>')
  return [
    `export AWS_ACCESS_KEY_ID=${created.value.access_key_id}`,
    `export AWS_SECRET_ACCESS_KEY=${created.value.access_secret}`,
    ...(sessionToken.value ? [`export AWS_SESSION_TOKEN=${sessionToken.value}`] : []),
    `aws s3 ls --endpoint-url ${endpoint}`,
    `s5cmd --endpoint-url ${endpoint} ls`,
  ].join('\n')
})

const dialogTitle = computed(() => (kind.value === 's3' ? 'Create an S3 access key' : 'Create a bearer token'))
const dialogDescription = computed(() =>
  kind.value === 's3'
    ? 'A long-lived, group-scoped key for S3 clients and the TES facade on this node. Portal browsing uses temporary sessions instead.'
    : 'A bearer token for the REST API of this node, listed and revocable under Sessions. It cannot sign S3 requests.',
)

const tokenExpiresAt = computed(() => {
  const at = Date.parse(createdToken.value?.expires_at ?? '')
  return Number.isFinite(at) ? Math.floor(at / 1000) : null
})

// Bumped on every open and close, so an answer for an earlier dialog is dropped.
let openGeneration = 0
let opener: HTMLElement | null = null

function restoreFocus(event: Event) {
  event.preventDefault()
  opener?.focus()
}

watch(
  () => props.open,
  (open) => {
    openGeneration++
    if (open) opener = document.activeElement as HTMLElement | null
    if (!open) {
      created.value = null
      createdToken.value = null
      sessionToken.value = null
      return
    }
    kind.value = 's3'
    groupId.value = ''
    expiresIn.value = '2592000'
    submitError.value = null
    created.value = null
    createdToken.value = null
    tokenLabel.value = ''
    tokenExpiresIn.value = '86400'
    restrictions.value = []
    showRestrictions.value = false
    showEncrypted.value = false
    encryptedBuckets.value = []
    sessionToken.value = null
  },
)

/** A fresh X25519 token key: its lowercase hex and the padded base64 of its public key. */
async function tokenKey(): Promise<{ token: string; publicKey: string }> {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  try {
    const { publicKey } = await importPrivateKey(raw)
    const token = Array.from(raw, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return { token, publicKey: toBase64(publicKey) }
  } finally {
    raw.fill(0)
  }
}

// The secret comes once with the answer, so nothing is sent twice and the dialog stays until it is there.
const sending = ref(false)
const waiting = computed(() => sending.value || tokenBusy.value)

async function submit() {
  if (!groupId.value || waiting.value) return
  sending.value = true
  try {
    await createKey()
  } finally {
    sending.value = false
  }
}

async function createKey() {
  submitError.value = null
  // Only send restrictions that actually specify a pattern; the backend
  // normalizes and validates them (a 400/403 surfaces via submitError).
  const active = restrictions.value
    .filter((r) => r.pattern.trim())
    .map((r) => ({ pattern: r.pattern.trim(), permission: r.permission }))
  const encrypted = [...encryptedBuckets.value]
  const generation = openGeneration
  try {
    // The node is asked again for each chosen bucket, also those chosen on another page.
    const { gone, unread } = encrypted.length ? await recheck(encrypted) : { gone: [], unread: [] }
    if (generation !== openGeneration) return
    if (gone.length) {
      encryptedBuckets.value = encryptedBuckets.value.filter((name) => !gone.includes(name))
      submitError.value = `${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} no longer encrypted for you, so ${gone.length === 1 ? 'it is' : 'they are'} no longer chosen.`
      return
    }
    if (unread.length) {
      submitError.value = `Whether ${unread.join(', ')} ${unread.length === 1 ? 'is' : 'are'} still encrypted could not be read. No key was created and your choice is kept, so try again.`
      return
    }
    const key = encrypted.length ? await tokenKey() : null
    const response = await createS3Credentials({
      group_id: groupId.value,
      expires_in_seconds: Number(expiresIn.value),
      ...(active.length ? { path_restrictions: active } : {}),
      ...(key ? { encrypted_buckets: encrypted, token_public_key: key.publicKey } : {}),
    })
    if (generation !== openGeneration) return
    sessionToken.value = key?.token ?? null
    created.value = response
    // A key holder with the vault open issues the token's keys now, otherwise at the next opening.
    issueKeys(groupId.value, response.key_requests)
  } catch (err) {
    if (generation !== openGeneration) return
    submitError.value = encrypted.length ? tokenRefusal(err) : errorMessage(err)
  }
}

function tokenRefusal(err: unknown): string {
  if (!(err instanceof ApiError)) return errorMessage(err)
  if (err.status === 400 && err.code === ENCRYPTION_CODES.bucketNotEncrypted) {
    return 'A chosen bucket is not encrypted, so it needs no session token. Leave it out and try again.'
  }
  if (err.status === 404) return 'A chosen bucket does not exist on this node. Leave it out and try again.'
  return errorMessage(err)
}

async function submitToken() {
  const label = tokenLabel.value.trim()
  if (!label || tokenBusy.value) return
  submitError.value = null
  tokenBusy.value = true
  const generation = openGeneration
  try {
    const response = await createUserSession({
      kind: 'api',
      label,
      expires_in_seconds: Number(tokenExpiresIn.value),
    })
    if (generation === openGeneration) createdToken.value = response
  } catch (err) {
    if (generation === openGeneration) submitError.value = errorMessage(err)
  } finally {
    tokenBusy.value = false
  }
}
</script>

<template>
  <Dialog :open="props.open" @update:open="(v: boolean) => (v || !waiting) && emit('update:open', v)">
    <DialogContent class="max-w-md" @close-auto-focus="restoreFocus">
      <DialogHeader>
        <DialogTitle :icon="kind === 's3' ? KeyRound : Code2">{{ dialogTitle }}</DialogTitle>
        <DialogDescription>{{ dialogDescription }}</DialogDescription>
      </DialogHeader>

      <div v-if="!created && !createdToken" class="space-y-3">
        <div class="grid gap-2 sm:grid-cols-2">
          <button
            v-for="option in KIND_OPTIONS"
            :key="option.value"
            type="button"
            class="flex items-start gap-2 rounded-lg border p-3 text-left transition-colors hover:border-primary/40"
            :class="kind === option.value ? 'border-chosen-edge bg-chosen' : 'border-border bg-background'"
            :disabled="waiting"
            @click="((kind = option.value), (submitError = null))"
          >
            <component :is="option.icon" class="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span class="min-w-0">
              <span class="block text-sm font-medium text-foreground">{{ option.title }}</span>
              <span class="block text-xs text-muted-foreground">{{ option.hint }}</span>
            </span>
          </button>
        </div>

        <template v-if="kind === 'bearer'">
          <div>
            <label class="text-xs font-medium text-foreground">Label</label>
            <Input v-model="tokenLabel" class="mt-1" placeholder="What will use this token" />
          </div>
          <div>
            <label class="text-xs font-medium text-foreground">Expires after</label>
            <Select v-model="tokenExpiresIn" :options="TOKEN_EXPIRY_OPTIONS" class="mt-1" />
            <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
              A day is the maximum. The node shortens it further when your own sign-in expires sooner.
            </p>
          </div>
        </template>

        <template v-else>
          <div>
            <label class="text-xs font-medium text-foreground">Group</label>
            <GroupSelect v-model="groupId" :options="groupOptions" placeholder="Select a group" class="mt-1">
              <template #action>
                <Button variant="link" size="sm" class="h-auto p-0 text-xs" @click="createGroupOpen = true">
                  <Plus class="h-3.5 w-3.5" /> New group
                </Button>
              </template>
            </GroupSelect>
          </div>
          <div>
            <label class="text-xs font-medium text-foreground">Expires after</label>
            <Select v-model="expiresIn" :options="EXPIRY_OPTIONS" class="mt-1" />
          </div>
          <div>
            <button
              type="button"
              class="flex w-full items-center justify-between gap-2 py-1 text-left text-sm font-medium text-foreground"
              :aria-expanded="showRestrictions"
              @click="showRestrictions = !showRestrictions"
            >
              Path restrictions
              <ChevronDown class="size-4 shrink-0 transition-transform" :class="showRestrictions ? 'rotate-180' : ''" aria-hidden="true" />
            </button>
            <div v-if="showRestrictions" class="mt-2 space-y-2">
              <div v-for="(restriction, index) in restrictions" :key="index" class="flex items-center gap-2">
                <Input v-model="restriction.pattern" class="font-mono text-xs" placeholder="datasets/** or /abs/path/**" />
                <Select v-model="restriction.permission" :options="PERMISSION_OPTIONS" class="w-28 shrink-0" />
                <Button variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground" aria-label="Remove restriction" @click="removeRestriction(index)">
                  <X class="h-3.5 w-3.5" />
                </Button>
              </div>
              <Button variant="outline" size="sm" @click="addRestriction"><Plus class="h-3.5 w-3.5" /> Add restriction</Button>
              <p class="text-xs leading-relaxed text-muted-foreground">
                Patterns are S3 key paths. Relative patterns are scoped under the group root. Only a trailing <code class="font-mono">/**</code> wildcard is supported; other wildcards are rejected. Without restrictions the key carries your own access in the group, read only included.
              </p>
            </div>
          </div>
          <div>
            <button
              type="button"
              class="flex w-full items-center justify-between gap-2 py-1 text-left text-sm font-medium text-foreground"
              :aria-expanded="showEncrypted"
              @click="showEncrypted = !showEncrypted"
            >
              Encrypted buckets
              <ChevronDown class="size-4 shrink-0 transition-transform" :class="showEncrypted ? 'rotate-180' : ''" aria-hidden="true" />
            </button>
            <div v-if="showEncrypted" class="mt-2 space-y-2">
              <p class="text-xs leading-relaxed text-muted-foreground">
                The key also gets a session token that reads your part of the chosen buckets while they are locked.
                Key holders issue its keys; while a bucket is unlocked, the node issues them at once.
              </p>
              <p v-if="!groupId" class="text-xs text-muted-foreground">Select a group first.</p>
              <Spinner v-else-if="tokenState === 'loading'" show-label label="Checking the buckets of this group" />
              <Notice v-else-if="tokenState === 'refused'" tone="info">
                You may not list the buckets of this group on this node.
              </Notice>
              <Notice v-else-if="tokenState === 'failed'" tone="error">
                The buckets of this group could not be listed: {{ tokenError }}
              </Notice>
              <template v-else-if="tokenState === 'ready'">
                <label v-for="name in tokenChoices" :key="name" class="flex items-center gap-2 text-xs">
                  <input type="checkbox" :checked="encryptedBuckets.includes(name)" @click="toggleBucket(name)" />
                  <span class="break-all font-mono">{{ name }}</span>
                </label>
                <p v-if="!tokenChoices.length" class="text-xs text-muted-foreground">
                  {{ tokenPrevious || tokenNext ? 'No bucket on this page is encrypted.' : 'No bucket of this group on this node is encrypted.' }}
                </p>
                <p v-if="unchecked" class="text-xs text-muted-foreground">
                  {{ unchecked }} {{ unchecked === 1 ? 'bucket' : 'buckets' }} could not be checked and
                  {{ unchecked === 1 ? 'is' : 'are' }} not offered.
                </p>
                <div v-if="tokenPrevious || tokenNext" class="flex items-center justify-end gap-2 text-xs text-muted-foreground">
                  <span>Page {{ tokenPage }}<template v-if="encryptedBuckets.length">, {{ encryptedBuckets.length }} chosen</template></span>
                  <Button variant="outline" size="sm" class="h-6 px-2 text-xs" :disabled="!tokenPrevious" @click="previousTokenPage">Previous</Button>
                  <Button variant="outline" size="sm" class="h-6 px-2 text-xs" :disabled="!tokenNext" @click="nextTokenPage">Next</Button>
                </div>
              </template>
            </div>
          </div>
        </template>

        <Notice v-if="submitError" tone="error">
          {{ submitError }}
        </Notice>
      </div>

      <div v-else-if="created" class="space-y-3">
        <Notice tone="warning" class="flex items-start gap-2" :icon="false">
          <ShieldAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span v-if="sessionToken">
            The secret and the session token are shown once and cannot be retrieved later. The portal never stores or
            uses them.
          </span>
          <span v-else>The secret is shown once and cannot be retrieved later. The portal never stores or uses this key.</span>
        </Notice>
        <div class="space-y-2 text-sm">
          <div class="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
            <div class="min-w-0">
              <div class="text-xs text-muted-foreground">Access key ID</div>
              <div class="break-all font-mono text-xs">{{ created.access_key_id }}</div>
            </div>
            <CopyButton :value="created.access_key_id" label="Copy access key ID" />
          </div>
          <div class="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
            <div class="min-w-0">
              <div class="text-xs text-muted-foreground">Secret access key</div>
              <div class="break-all font-mono text-xs">{{ created.access_secret }}</div>
            </div>
            <CopyButton :value="created.access_secret" label="Copy secret access key" />
          </div>
          <template v-if="sessionToken">
            <div class="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
              <div class="min-w-0">
                <div class="text-xs text-muted-foreground">Session token</div>
                <div class="break-all font-mono text-xs">{{ sessionToken }}</div>
              </div>
              <CopyButton :value="sessionToken" label="Copy session token" />
            </div>
            <p class="text-xs leading-relaxed text-muted-foreground">
              Set it as <code class="font-mono">aws_session_token</code> in your S3 client, or as
              <code class="font-mono">AWS_SESSION_TOKEN</code>, next to the key and secret. Without it the key cannot
              read the chosen buckets while they are locked.
            </p>
          </template>
          <p v-if="sessionToken && created.key_requests?.length" class="text-xs leading-relaxed text-muted-foreground">
            Some keys of the token wait for a key holder. Until they are issued, it cannot read those parts while the
            bucket is locked.
          </p>
          <div class="relative rounded-md border border-border bg-muted/40 px-3 py-2">
            <div class="text-xs text-muted-foreground">CLI usage</div>
            <pre class="mt-1 whitespace-pre-wrap break-all font-mono text-xs leading-5">{{ cliSnippet }}</pre>
            <div class="absolute right-2 top-2"><CopyButton :value="cliSnippet" label="Copy CLI snippet" /></div>
          </div>
        </div>
      </div>

      <div v-else class="space-y-3">
        <SecretPanel
          :secret="createdToken?.token ?? ''"
          secret-label="Bearer token"
          :expires-at="tokenExpiresAt"
          notice="The token is shown once and cannot be retrieved later. The portal never stores it."
        />
        <p class="text-xs leading-relaxed text-muted-foreground">
          Send it as <code class="font-mono">Authorization: Bearer …</code> to the REST API of this node. It does not sign
          S3 requests. The session it belongs to is listed under Sessions, where you can revoke it.
        </p>
      </div>

      <DialogFooter>
        <template v-if="!created && !createdToken">
          <DialogClose as-child><Button variant="outline" :disabled="waiting">Cancel</Button></DialogClose>
          <Button v-if="kind === 's3'" :disabled="saving || waiting || !groupId" @click="submit">{{ saving || sending ? 'Creating…' : 'Create' }}</Button>
          <Button v-else :disabled="tokenBusy || !tokenLabel.trim()" @click="submitToken">{{ tokenBusy ? 'Creating…' : 'Create' }}</Button>
        </template>
        <template v-else>
          <DialogClose as-child><Button>Close</Button></DialogClose>
        </template>
      </DialogFooter>

      <CreateGroupDialog v-model:open="createGroupOpen" @created="(group) => (groupId = group.group_id)" />
    </DialogContent>
  </Dialog>
</template>
