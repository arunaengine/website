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
import { computed, ref, useId, watch } from 'vue'
import { Cable, CheckCircle2, PlugZap, ShieldAlert, XCircle } from '@lucide/vue'
import { isUnsupportedEndpoint, useAruna } from '@/composables/useAruna'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import type { ConnectorCheckResponse, SourceConnectorKind, SourceConnectorSummary } from '@/lib/api'
import { errorMessage } from '@/lib/utils'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'

const props = defineProps<{
  open: boolean
  groupId: string
  /** The node a new connector is registered on; empty for this node. */
  nodeId?: string | null
  connector?: SourceConnectorSummary | null
}>()
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'saved', connector: SourceConnectorSummary): void
}>()

const { createGroupConnector, replaceGroupConnector, checkConnectorConfig, saving } = useAruna()
const { writesDisabled } = useConnectivity()
const uid = useId()

interface FieldSpec {
  key: string
  label: string
  required?: boolean
  placeholder?: string
}

// A kind's optional boolean public-config key, written as "true" or omitted.
interface ToggleSpec {
  key: string
  label: string
  hint: string
}

// Mirrors the backend allowlists in aruna domain/ops-data/src/connectors/
// validation.rs (rules_for_kind). `aruna_native` and `ftp` are rejected on create;
// `ftp` stays in the schema only so a stored FTP source can still be opened and edited.
const KIND_SCHEMAS: Record<
  Exclude<SourceConnectorKind, 'aruna_native'>,
  { label: string; public: FieldSpec[]; secret: FieldSpec[]; toggle?: ToggleSpec }
> = {
  http: {
    label: 'HTTP(S)',
    public: [
      { key: 'endpoint', label: 'Endpoint', required: true, placeholder: 'https://data.example.org' },
      { key: 'root', label: 'Root path', placeholder: 'datasets/' },
    ],
    secret: [
      { key: 'username', label: 'Username' },
      { key: 'password', label: 'Password' },
      { key: 'token', label: 'Bearer token' },
    ],
  },
  s3: {
    label: 'S3',
    public: [
      { key: 'endpoint', label: 'Endpoint', required: true, placeholder: 'https://s3.example.org' },
      { key: 'bucket', label: 'Bucket', required: true, placeholder: 'my-bucket' },
      { key: 'region', label: 'Region', placeholder: 'eu-central-1' },
      { key: 'root', label: 'Root prefix', placeholder: 'datasets/' },
    ],
    secret: [
      { key: 'access_key_id', label: 'Access key ID', required: true },
      { key: 'secret_access_key', label: 'Secret access key', required: true },
    ],
    // skip_signature="true" sends unsigned requests; the backend rejects it
    // together with any secret credentials.
    toggle: {
      key: 'skip_signature',
      label: 'Public bucket (no authentication)',
      hint: 'Requests are sent unsigned; only works for buckets that allow anonymous access.',
    },
  },
  webdav: {
    label: 'WebDAV',
    public: [
      { key: 'endpoint', label: 'Endpoint', required: true, placeholder: 'https://dav.example.org' },
      { key: 'root', label: 'Root path', placeholder: 'shared/data' },
    ],
    secret: [
      { key: 'username', label: 'Username' },
      { key: 'password', label: 'Password' },
      { key: 'token', label: 'Bearer token' },
    ],
  },
  ftp: {
    label: 'FTP',
    public: [
      { key: 'endpoint', label: 'Endpoint', required: true, placeholder: 'ftp://ftp.example.org:21' },
      { key: 'root', label: 'Root path', placeholder: '/pub/data' },
    ],
    secret: [
      { key: 'user', label: 'User' },
      { key: 'password', label: 'Password' },
    ],
  },
}

type EditableKind = keyof typeof KIND_SCHEMAS

const CREATABLE_KINDS: EditableKind[] = ['http', 's3', 'webdav']
const kindOptions = computed(() => {
  const kinds: EditableKind[] = props.connector?.kind === 'ftp' ? [...CREATABLE_KINDS, 'ftp'] : CREATABLE_KINDS
  return kinds.map((kind) => ({ value: kind, label: KIND_SCHEMAS[kind].label }))
})

const name = ref('')
const kind = ref<EditableKind>('http')
// Flat records shared across kinds so overlapping keys (endpoint, root)
// survive a kind switch; the payload only picks the active schema's keys.
const publicValues = ref<Record<string, string>>({})
const secretValues = ref<Record<string, string>>({})
const toggleOn = ref(false)
const submitError = ref<string | null>(null)

const isEdit = computed(() => Boolean(props.connector))
const schema = computed(() => KIND_SCHEMAS[kind.value])
const toggleSpec = computed(() => schema.value.toggle ?? null)
// An active toggle drops the credentials: the backend rejects the combination.
const toggleActive = computed(() => toggleSpec.value !== null && toggleOn.value)

const secretsRequired = computed(() => !toggleActive.value && schema.value.secret.some((field) => field.required))
const missingSecrets = computed(
  () => !toggleActive.value && schema.value.secret.some((field) => field.required && !secretValues.value[field.key]?.trim()),
)
const missingRequired = computed(
  () => schema.value.public.some((field) => field.required && !publicValues.value[field.key]?.trim()) || missingSecrets.value,
)
const submitDisabled = computed(
  () => saving.value || writesDisabled.value || !name.value.trim() || missingRequired.value,
)

const secretsEntered = computed(
  () =>
    !toggleActive.value &&
    schema.value.secret.some((field) => secretValues.value[field.key]?.trim()),
)
// PUT is a full replace: stored secrets cannot be read back, so editing either
// requires re-entering required keys or leaves blank optional fields cleared.
const secretsWillBeRemoved = computed(
  () => isEdit.value && Boolean(props.connector?.has_secret_config) && (secretsRequired.value ? missingSecrets.value : !secretsEntered.value),
)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    const source = props.connector
    name.value = source?.name ?? ''
    kind.value = source && source.kind !== 'aruna_native' ? source.kind : 'http'
    publicValues.value = { ...(source?.public_config ?? {}) }
    secretValues.value = {}
    const toggleKey = KIND_SCHEMAS[kind.value].toggle?.key
    toggleOn.value = toggleKey !== undefined && source?.public_config[toggleKey] === 'true'
    submitError.value = null
    testResult.value = null
    testError.value = null
  },
)

function pick(spec: FieldSpec[], values: Record<string, string>): Record<string, string> {
  const config: Record<string, string> = {}
  for (const field of spec) {
    const value = values[field.key]?.trim()
    if (value) config[field.key] = value
  }
  return config
}

function requestBody() {
  const publicConfig = pick(schema.value.public, publicValues.value)
  const spec = toggleSpec.value
  // PUT replaces the whole config, so an off toggle omits the key instead of
  // sending "false".
  if (spec && toggleOn.value) publicConfig[spec.key] = 'true'
  // Preserve API-set routing weight when the kind still supports it (http, s3, webdav).
  const weight = props.connector?.kind === kind.value && kind.value !== 'ftp' ? publicValues.value.weight?.trim() : ''
  if (weight) publicConfig.weight = weight
  return {
    name: name.value.trim() || 'connection-test',
    kind: kind.value,
    public_config: publicConfig,
    secret_config: toggleActive.value ? {} : pick(schema.value.secret, secretValues.value),
  }
}

// "Test connection" runs the inline-config check BEFORE anything is saved
// (agreed contract: POST /data/groups/{gid}/connectors/check with the current form
// values, secrets included). Older nodes without the endpoint hide the button.
const testing = ref(false)
const testResult = ref<ConnectorCheckResponse | null>(null)
const testError = ref<string | null>(null)
const testUnsupported = ref(false)

async function testConnection() {
  if (testing.value || missingRequired.value) return
  testing.value = true
  testResult.value = null
  testError.value = null
  try {
    testResult.value = await checkConnectorConfig(props.groupId, requestBody(), props.nodeId)
  } catch (err) {
    if (isUnsupportedEndpoint(err)) {
      testUnsupported.value = true
    } else {
      testError.value = errorMessage(err)
    }
  } finally {
    testing.value = false
  }
}

// A stale verdict is worse than none: editing any field clears the result.
watch([kind, publicValues, secretValues, toggleOn], () => {
  testResult.value = null
  testError.value = null
}, { deep: true })

async function submit() {
  if (submitDisabled.value) return
  submitError.value = null
  const body = requestBody()
  body.name = name.value.trim()
  try {
    const saved = props.connector
      ? await replaceGroupConnector(props.groupId, props.connector.connector_id, body)
      : await createGroupConnector(props.groupId, body, props.nodeId)
    emit('saved', saved)
    emit('update:open', false)
  } catch (err) {
    submitError.value = errorMessage(err)
  }
}
</script>

<template>
  <Dialog :open="props.open" @update:open="(v: boolean) => emit('update:open', v)">
    <DialogContent>
      <DialogHeader>
        <DialogTitle :icon="Cable">{{ isEdit ? 'Edit data source' : 'Add data source' }}
        </DialogTitle>
        <DialogDescription>
          The node pulls data from this source when you ingest it into a bucket.
        </DialogDescription>
      </DialogHeader>

      <form class="space-y-3" @submit.prevent="submit">
        <div class="max-h-[65vh] space-y-3 overflow-y-auto px-1 scrollbar-thin">
          <div class="grid gap-3 sm:grid-cols-2">
            <div>
              <label :for="`${uid}-name`" class="text-xs font-medium text-foreground">Name</label>
              <Input :id="`${uid}-name`" v-model="name" class="mt-1" placeholder="reference-data" />
            </div>
            <div>
              <label class="text-xs font-medium text-foreground">Kind</label>
              <Select
                :model-value="kind"
                :options="kindOptions"
                aria-label="Kind"
                class="mt-1"
                @update:model-value="(v: string) => (kind = v as EditableKind)"
              />
            </div>
          </div>

          <div v-for="field in schema.public" :key="field.key">
            <label :for="`${uid}-pub-${field.key}`" class="text-xs font-medium text-foreground">
              {{ field.label }}<span v-if="field.required" class="font-normal text-muted-foreground"> Required</span>
            </label>
            <Input
              :id="`${uid}-pub-${field.key}`"
              :model-value="publicValues[field.key] ?? ''"
              class="mt-1 font-mono text-xs"
              :placeholder="field.placeholder"
              :required="field.required"
              @update:model-value="(v: string | number) => (publicValues[field.key] = String(v))"
            />
          </div>

          <label v-if="schema.toggle" class="flex items-center justify-between gap-3 text-xs">
            <span>
              <span class="font-medium text-foreground">{{ schema.toggle.label }}</span>
              <span class="block text-xs text-muted-foreground">{{ schema.toggle.hint }}</span>
            </span>
            <Switch
              :checked="toggleOn"
              :aria-label="schema.toggle.label"
              @update:checked="(v: boolean) => (toggleOn = v)"
            />
          </label>

          <fieldset class="space-y-3 rounded-md border border-border p-3">
            <legend class="px-1 text-xs font-semibold text-foreground">Credentials</legend>
            <p v-if="toggleActive" class="text-xs text-muted-foreground">
              A public bucket is read anonymously, so no credentials are sent.
            </p>
            <template v-else>
              <p class="text-xs text-muted-foreground">
                Stored write-only, the node never returns them.
              </p>
              <div v-for="field in schema.secret" :key="field.key">
                <label :for="`${uid}-sec-${field.key}`" class="text-xs font-medium text-foreground">
                  {{ field.label }}<span v-if="field.required" class="font-normal text-muted-foreground"> Required</span>
                </label>
                <Input
                  :id="`${uid}-sec-${field.key}`"
                  :model-value="secretValues[field.key] ?? ''"
                  type="password"
                  autocomplete="new-password"
                  class="mt-1 font-mono text-xs"
                  :required="field.required"
                  @update:model-value="(v: string | number) => (secretValues[field.key] = String(v))"
                />
              </div>
            </template>
            <Notice v-if="secretsWillBeRemoved" tone="warning" class="flex items-start gap-2" :icon="false">
              <ShieldAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span v-if="toggleActive">
                This data source has stored credentials that cannot be shown. Saving it as a public
                bucket removes them.
              </span>
              <span v-else-if="secretsRequired">
                This data source has stored credentials that cannot be shown. Saving replaces the whole
                secret configuration, re-enter both keys to save changes, or turn on Public bucket to remove them.
              </span>
              <span v-else>
                This data source has stored credentials that cannot be shown. Saving replaces the whole
                secret configuration, leave the fields blank to remove them, or re-enter values to keep
                credentials on the data source.
              </span>
            </Notice>
          </fieldset>

          <!-- Inline-config connection test result (before saving). -->
          <p
            v-if="testResult && testResult.ok"
            class="flex items-center gap-2 rounded-md border border-status-ok-edge bg-status-ok-ground px-3 py-2 text-xs text-status-ok"
          >
            <CheckCircle2 class="h-3.5 w-3.5 shrink-0" />
            Connection OK{{ testResult.latency_ms !== undefined ? `, ${testResult.latency_ms} ms` : '' }}.
          </p>
          <Notice v-else-if="testResult" tone="error" class="flex items-start gap-2">
            <XCircle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>Connection failed{{ testResult.error ? `: ${testResult.error}` : '.' }}</span>
          </Notice>
          <Notice v-else-if="testError" tone="error">Connection test failed: {{ testError }}</Notice>
          <p v-if="testUnsupported" class="text-xs text-muted-foreground">
            Connection tests are not supported by this node yet.
          </p>

          <Notice v-if="submitError" tone="error">{{ submitError }}</Notice>
          <Notice v-if="writesDisabled" tone="warning">This computer has no connection, saving a data source needs connectivity.</Notice>
        </div>

        <DialogFooter class="sm:justify-between">
          <Button
            v-if="!testUnsupported"
            type="button"
            variant="outline"
            :disabled="testing || missingRequired || writesDisabled"
            :title="writesDisabled ? OFFLINE_WRITE_HINT : 'Checks the connection with these settings before saving'"
            @click="testConnection"
          >
            <Spinner v-if="testing" />
            <PlugZap v-else class="h-3.5 w-3.5" />
            {{ testing ? 'Testing…' : 'Test connection' }}
          </Button>
          <span v-else />
          <div class="flex items-center gap-2">
            <DialogClose as-child><Button type="button" variant="outline">Cancel</Button></DialogClose>
            <Button type="submit" :disabled="submitDisabled" :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined">
              {{ saving ? 'Saving…' : isEdit ? 'Save changes' : 'Add data source' }}
            </Button>
          </div>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
