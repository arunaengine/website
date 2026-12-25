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
import Select from '@/components/ui/Select.vue'
import Switch from '@/components/ui/Switch.vue'
import { computed, ref, shallowRef, useId, watch } from 'vue'
import { Lock, HardDrive } from '@lucide/vue'
import { useAruna } from '@/composables/useAruna'
import { useImportRoots } from '@/composables/useImportRoots'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { BACKEND_KINDS, BACKEND_KIND_SCHEMAS, backendSchema, folderProblem, shortError, targetLabel } from '@/lib/storage'
import type { GroupBackendKind, GroupBackendResponse } from '@/lib/api'
import { errorMessage } from '@/lib/utils'
import Notice from '@/components/ui/Notice.vue'
import BucketNamePattern from '@/components/storage/BucketNamePattern.vue'
import Spinner from '@/components/ui/Spinner.vue'

const props = defineProps<{
  open: boolean
  groupId: string
  backend?: GroupBackendResponse | null
  /** The node a new storage goes to; the connected node when absent. */
  nodeId?: string | null
  /** A storage of another node whose name and connection a new one starts from; keys are entered again. */
  prefill?: GroupBackendResponse | null
  /** The S3 bucket template new buckets on that node get once the new storage is saved; a node that
   *  already sends new buckets elsewhere keeps that unless the user chooses to replace it. */
  rule?: string | null
}>()
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'saved', backend?: GroupBackendResponse, ruleError?: string): void
}>()

const {
  createGroupBackend,
  replaceGroupBackend,
  disableGroupBackend,
  enableGroupBackend,
  putGroupRouting,
  getGroupRouting,
  listGroupBackends,
  saving,
} = useAruna()
const { writesDisabled } = useConnectivity()
const uid = useId()

const KIND_OPTIONS = BACKEND_KINDS.map((kind) => ({ value: kind, label: BACKEND_KIND_SCHEMAS[kind].label }))

const name = ref('')
const kind = ref<GroupBackendKind>('s3')
const publicValues = ref<Record<string, string>>({})
const secretValues = ref<Record<string, string>>({})
const toggleOn = ref(false)
const keysOpen = ref(false)
const removing = ref(false)
// The Remove or Enable storage on its way, for the backend it was sent for; saving is set for it too.
const toggling = shallowRef<{ backendId: string; remove: boolean } | null>(null)
const submitError = ref<string | null>(null)

const folderMode = computed(() => kind.value === 'fs')
const { roots, state: rootsState, error: rootsError, load: reloadRoots } = useImportRoots(
  computed(() => props.groupId),
  computed(() => props.open && folderMode.value),
)
const rootChoice = computed(() => roots.value.find((root) => root.name === publicValues.value.root))
// A stored folder keeps its name in the list even when the node no longer approves it.
const rootOptions = computed(() => {
  const list = roots.value.map((root) => ({ value: root.name, label: root.name }))
  const stored = publicValues.value.root
  if (isEdit.value && stored && !rootChoice.value) list.push({ value: stored, label: stored })
  return list
})
const folderError = computed(() => (folderMode.value ? folderProblem(publicValues.value.folder ?? '') : null))

// Where new buckets go on the node a copy is added to, read when the dialog opens with a rule.
const ruleMode = computed(() => Boolean(props.rule && !props.backend))
const ruleRead = ref<'reading' | 'done' | 'failed'>('done')
const ruleCurrent = ref<string | null>(null)
const replaceRule = ref(false)
const setsRule = computed(() => ruleMode.value && ruleRead.value === 'done' && (ruleCurrent.value === null || replaceRule.value))
let ruleRun = 0
async function readRule() {
  const run = ++ruleRun
  ruleRead.value = 'reading'
  ruleCurrent.value = null
  replaceRule.value = false
  try {
    const [routing, list] = await Promise.all([
      getGroupRouting(props.groupId, props.nodeId),
      listGroupBackends(props.groupId, props.nodeId).catch(() => null),
    ])
    if (run !== ruleRun) return
    ruleCurrent.value = routing.default_target ? targetLabel(routing.default_target, list?.backends ?? []) : null
    ruleRead.value = 'done'
  } catch {
    if (run === ruleRun) ruleRead.value = 'failed'
  }
}

const submitSummary = computed(() => (submitError.value ? shortError(submitError.value) : ''))

const isEdit = computed(() => Boolean(props.backend))
const schema = computed(() => BACKEND_KIND_SCHEMAS[kind.value])
// A new S3 storage has no fixed bucket: each rule names its own.
const fields = computed(() =>
  schema.value.public.filter(
    (field) => !(kind.value === 's3' && field.key === 'bucket' && !(props.backend ?? props.prefill)?.public_config.bucket),
  ),
)
// The keys naming the store cannot change: every stored object is stamped with this backend,
// so repointing it would make that data unreadable. A copy for another node keeps the source's,
// or that node would not count it as the same store.
const keepsStore = computed(() => isEdit.value || Boolean(props.prefill))
const fixed = computed(() => (keepsStore.value ? new Set(schema.value.identity) : new Set<string>()))
// A disabled backend refuses a settings change, but its credentials may still
// be replaced so a leaked key can be invalidated.
const settingsLocked = computed(() => Boolean(props.backend?.disabled))

const credentialsEntered = computed(() =>
  schema.value.secret.some((field) => Boolean(secretValues.value[field.key]?.trim())),
)
const credentialsIncomplete = computed(() => {
  const spec = schema.value
  const filled = (key: string) => Boolean(secretValues.value[key]?.trim())
  if (spec.secretOneOf) return !spec.secretOneOf.some(filled)
  return spec.secret.some((field) => field.required && !filled(field.key))
})

const settingsChanged = computed(() => {
  const source = props.backend
  if (!source) return true
  if (name.value.trim() !== source.name) return true
  const toggle = schema.value.toggle
  if (toggle && (source.public_config[toggle.key] === 'true') !== toggleOn.value) return true
  return schema.value.public.some(
    (field) => (publicValues.value[field.key]?.trim() ?? '') !== (source.public_config[field.key] ?? ''),
  )
})

const missingRequired = computed(() =>
  schema.value.public.some((field) => field.required && !publicValues.value[field.key]?.trim()),
)

// An edit without keys keeps the stored ones; keys are needed only to add a storage or replace them.
const needsCredentials = computed(() => !isEdit.value || credentialsEntered.value)
const pathStyleOff = computed(() => kind.value === 's3' && !toggleOn.value)

const submitDisabled = computed(() => {
  if (saving.value || writesDisabled.value || (ruleMode.value && ruleRead.value === 'reading')) return true
  // Nothing typed and nothing changed: there is nothing to save.
  if (isEdit.value && !settingsChanged.value && !credentialsEntered.value) return true
  if (missingRequired.value || !name.value.trim()) return true
  if (folderMode.value && (folderError.value || (!isEdit.value && !rootChoice.value))) return true
  return needsCredentials.value && credentialsIncomplete.value
})

// A root name and an S3 root prefix share a key but mean different things.
function pickKind(next: GroupBackendKind) {
  if ((next === 'fs') !== folderMode.value) {
    delete publicValues.value.root
    delete publicValues.value.folder
  }
  kind.value = next
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    const source = props.backend ?? props.prefill
    name.value = source?.name ?? ''
    const known = source ? backendSchema(source.kind) : null
    kind.value = known && source ? (source.kind as GroupBackendKind) : 's3'
    publicValues.value = { ...(source?.public_config ?? {}) }
    secretValues.value = {}
    const toggleKey = BACKEND_KIND_SCHEMAS[kind.value].toggle?.key
    toggleOn.value = toggleKey !== undefined && source?.public_config[toggleKey] === 'true'
    keysOpen.value = !props.backend
    removing.value = false
    submitError.value = null
    ruleRun++
    if (ruleMode.value) void readRule()
  },
)

function credentials(): Record<string, string> {
  const config: Record<string, string> = {}
  for (const field of schema.value.secret) {
    const value = secretValues.value[field.key]?.trim()
    if (value) config[field.key] = value
  }
  return config
}

function fullBody() {
  const publicConfig: Record<string, string> = {}
  for (const field of schema.value.public) {
    const value = publicValues.value[field.key]?.trim()
    if (value) publicConfig[field.key] = value
  }
  const toggle = schema.value.toggle
  if (toggle && toggleOn.value) publicConfig[toggle.key] = 'true'
  // Preserve API-set bucket_delete on bucketless S3 backends (edit and node copy).
  const bucketDelete = kind.value === 's3' && !publicConfig.bucket ? publicValues.value.bucket_delete?.trim() : ''
  if (bucketDelete) publicConfig.bucket_delete = bucketDelete
  const cleanup = props.backend?.cleanup
  return {
    name: name.value.trim(),
    kind: kind.value,
    public_config: publicConfig,
    secret_config: credentials(),
    ...(cleanup ? { cleanup } : {}),
  }
}

async function submit() {
  if (submitDisabled.value) return
  submitError.value = null
  const existing = props.backend
  try {
    let saved: GroupBackendResponse
    if (existing) {
      saved = await replaceGroupBackend(props.groupId, existing.backend_id, fullBody())
    } else {
      saved = await createGroupBackend(props.groupId, fullBody(), props.nodeId)
    }
    let ruleError: string | undefined
    if (!existing && props.rule && setsRule.value) {
      // The storage exists now; a failed rule must not lead to a second one.
      await putGroupRouting(props.groupId, { backend_id: saved.backend_id }, undefined, props.rule, props.nodeId).catch((err) => {
        ruleError = `Storage added, but new buckets on this node do not get their own S3 bucket: ${errorMessage(err)}`
      })
    }
    emit('saved', saved, ruleError)
    emit('update:open', false)
  } catch (err) {
    submitError.value = errorMessage(err)
  }
}

async function setRemoved(remove: boolean) {
  const existing = props.backend
  if (!existing || writesDisabled.value || saving.value) return
  submitError.value = null
  const asked = { backendId: existing.backend_id, remove }
  toggling.value = asked
  // A dialog opened meanwhile for another backend stays as it is.
  const shown = () => props.open && props.backend?.backend_id === asked.backendId
  try {
    if (remove) await disableGroupBackend(props.groupId, existing.backend_id)
    else await enableGroupBackend(props.groupId, existing.backend_id)
    emit('saved')
    if (shown()) emit('update:open', false)
  } catch (err) {
    if (shown()) submitError.value = errorMessage(err)
  } finally {
    if (toggling.value === asked) toggling.value = null
  }
}
</script>

<template>
  <Dialog :open="props.open" @update:open="(v: boolean) => emit('update:open', v)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="HardDrive">{{ backend ? backend.name : 'Add storage' }}
        </DialogTitle>
        <DialogDescription>
          {{
            schema.keyless
              ? 'A folder on the node that the node operator approved for your group.'
              : isEdit
                ? 'Keys saved.'
                : 'Storage your group runs, like your own S3.'
          }}
        </DialogDescription>
      </DialogHeader>

      <form class="space-y-3" @submit.prevent="submit">
        <div class="max-h-[65vh] space-y-3 overflow-y-auto px-1 scrollbar-thin">
          <p
            v-if="settingsLocked"
            class="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
          >
            This storage is removed. You can still change its keys; other settings change only after
            you enable it again.
          </p>

          <div class="grid gap-3 sm:grid-cols-2">
            <div>
              <label :for="`${uid}-name`" class="text-xs font-medium text-foreground">Name</label>
              <Input
                :id="`${uid}-name`"
                v-model="name"
                class="mt-1"
                placeholder="lab-object-store"
                :disabled="settingsLocked"
              />
            </div>
            <div>
              <label class="text-xs font-medium text-foreground">Type</label>
              <Select
                :model-value="kind"
                :options="KIND_OPTIONS"
                :disabled="keepsStore"
                aria-label="Type"
                class="mt-1"
                @update:model-value="(v: string) => pickKind(v as GroupBackendKind)"
              />
            </div>
          </div>

          <p v-if="isEdit" class="flex items-start gap-2 text-xs text-muted-foreground">
            <Lock
              class="mt-0.5 h-3 w-3 shrink-0"
              aria-label="Locked"
              title="Files already stored here are recorded against this type and address; pointing the entry elsewhere would make them unreadable."
            />
            <span>To use another address, add a new storage.</span>
          </p>

          <div class="grid gap-3 sm:grid-cols-2">
            <div v-for="field in fields" :key="field.key">
              <label :for="`${uid}-pub-${field.key}`" class="text-xs font-medium text-foreground">
                {{ field.label }}<span v-if="field.required" class="font-normal text-muted-foreground"> Required</span>
              </label>
              <template v-if="folderMode && field.key === 'root'">
                <Select
                  :model-value="publicValues.root ?? ''"
                  :options="rootOptions"
                  :disabled="fixed.has('root') || settingsLocked || rootsState === 'loading'"
                  placeholder="Pick a folder"
                  aria-label="Approved folder"
                  class="mt-1"
                  @update:model-value="(v: string) => (publicValues.root = v)"
                />
                <p v-if="rootsState === 'loading'" class="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Spinner label="Loading approved folders" /> Loading approved folders…
                </p>
                <Notice v-else-if="rootsState === 'failed'" tone="error" class="mt-1">
                  {{ rootsError }}
                  <button type="button" class="ml-1 underline" @click="reloadRoots">Try again</button>
                </Notice>
                <p v-else-if="rootsState === 'ready' && !roots.length" class="mt-1 text-[11px] text-muted-foreground">
                  The node operator has not approved any folders for this group.
                </p>
                <p v-else-if="rootChoice" class="mt-1 text-[11px] text-muted-foreground">
                  {{ rootChoice.writable ? 'Writable: Aruna can read and write files here.' : 'Read-only: Aruna can read files here but not write them.' }}
                </p>
              </template>
              <Input
                v-else
                :id="`${uid}-pub-${field.key}`"
                :model-value="publicValues[field.key] ?? ''"
                class="mt-1 font-mono text-xs"
                :placeholder="field.placeholder"
                :required="field.required"
                :invalid="folderMode && field.key === 'folder' && folderError ? 'error' : undefined"
                :disabled="fixed.has(field.key) || settingsLocked"
                @update:model-value="(v: string | number) => (publicValues[field.key] = String(v))"
              />
              <p v-if="folderMode && field.key === 'folder' && folderError" class="mt-1 text-[11px] text-destructive">
                {{ folderError }}
              </p>
            </div>
          </div>

          <template v-if="ruleMode">
            <p v-if="ruleRead === 'reading'" class="text-xs text-muted-foreground">Checking where new buckets go on this node…</p>
            <p v-else-if="ruleRead === 'failed'" class="text-xs text-muted-foreground">
              Could not read where new buckets go on this node, so that stays as it is.
            </p>
            <p v-else-if="ruleCurrent === null" class="text-xs text-muted-foreground">
              New buckets on this node get their own S3 bucket <BucketNamePattern :template="rule!" />.
            </p>
            <label v-else class="flex items-start gap-2 text-xs text-muted-foreground">
              <input type="checkbox" class="mt-0.5 accent-primary" :checked="replaceRule" @change="replaceRule = !replaceRule" />
              <span>
                Send new buckets on this node to {{ name.trim() || 'this storage' }} instead of {{ ruleCurrent }}, each in its own
                S3 bucket <BucketNamePattern :template="rule!" />
              </span>
            </label>
          </template>

          <label v-if="schema.toggle" class="flex items-center justify-between gap-3 text-xs">
            <span>
              <span class="font-medium text-foreground">{{ schema.toggle.label }}</span>
              <span class="block text-xs text-muted-foreground">{{ schema.toggle.hint }}</span>
            </span>
            <Switch
              :checked="toggleOn"
              :disabled="settingsLocked"
              :aria-label="schema.toggle.label"
              @update:checked="(v: boolean) => (toggleOn = v)"
            />
          </label>

          <Notice v-if="pathStyleOff" tone="warning">
            Most self-hosted S3 fails without path-style. Aruna tests before saving.
          </Notice>

          <button
            v-if="!schema.keyless && isEdit && !keysOpen"
            type="button"
            class="text-xs text-muted-foreground hover:text-foreground"
            @click="keysOpen = true"
          >
            Replace keys
          </button>
          <fieldset v-else-if="!schema.keyless" class="space-y-3 rounded-md border border-border p-3">
            <legend class="px-1 text-xs font-semibold text-foreground">{{ isEdit ? 'Replace keys' : 'Credentials' }}</legend>
            <p class="text-xs text-muted-foreground">
              Stored write-only: the node never shows them again.
              <template v-if="schema.secretOneOf">One of the two is enough.</template>
              <template v-if="isEdit"> Leave blank to keep the current ones.</template>
            </p>
            <div v-for="field in schema.secret" :key="field.key">
              <label :for="`${uid}-sec-${field.key}`" class="text-xs font-medium text-foreground">{{ field.label }}</label>
              <Input
                :id="`${uid}-sec-${field.key}`"
                :model-value="secretValues[field.key] ?? ''"
                type="password"
                autocomplete="new-password"
                class="mt-1 font-mono text-xs"
                @update:model-value="(v: string | number) => (secretValues[field.key] = String(v))"
              />
            </div>
          </fieldset>

          <Notice v-if="submitError" tone="error">
            {{ submitSummary }}
            <details v-if="submitSummary !== submitError.trim()" class="mt-1">
              <summary class="cursor-pointer text-xs">Details</summary>
              <p class="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-mono text-xs">{{ submitError }}</p>
            </details>
          </Notice>
          <p v-if="!schema.keyless" class="text-xs text-muted-foreground">
            Aruna checks the keys before it saves them.
          </p>
        </div>

        <DialogFooter>
          <template v-if="backend">
            <template v-if="removing">
              <span class="mr-auto self-center text-xs text-foreground">
                Remove? New uploads stop going here. Files stay readable.
              </span>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                :disabled="saving || writesDisabled"
                :aria-busy="toggling?.backendId === backend.backend_id && toggling.remove"
                @click="setRemoved(true)"
              >
                <Spinner
                  v-if="toggling?.backendId === backend.backend_id && toggling.remove"
                  label="Removing the storage"
                  class="text-current"
                />
                Remove
              </Button>
              <Button type="button" variant="ghost" size="sm" @click="removing = false">Keep</Button>
            </template>
            <Button
              v-else-if="backend.disabled"
              type="button"
              variant="ghost"
              size="sm"
              class="mr-auto"
              :disabled="saving || writesDisabled"
              :aria-busy="toggling?.backendId === backend.backend_id && !toggling.remove"
              @click="setRemoved(false)"
            >
              <Spinner
                v-if="toggling?.backendId === backend.backend_id && !toggling.remove"
                label="Enabling the storage"
                class="text-current"
              />
              Enable storage
            </Button>
            <Button
              v-else
              type="button"
              variant="ghost"
              size="sm"
              class="mr-auto text-destructive"
              :disabled="saving || writesDisabled"
              @click="removing = true"
            >
              Remove storage…
            </Button>
          </template>
          <DialogClose as-child><Button type="button" variant="outline">Cancel</Button></DialogClose>
          <Button type="submit" :disabled="submitDisabled" :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined">
            {{ saving && toggling === null ? 'Saving…' : isEdit ? 'Save' : 'Add storage' }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
