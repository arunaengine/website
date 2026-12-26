<script setup lang="ts">
// Creates a named secret, edits its description and settings, or gives it a new value. Values
// live only while the dialog is open; edit keeps the use rules as they are.
import { computed, ref, watch } from 'vue'
import { Key, Plus, Trash2 } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Switch from '@/components/ui/Switch.vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { ApiError, apiErrorMessage } from '@/lib/api/client'
import { createSecret, replaceSecret, rotateSecret, type SecretKind, type SecretScope, type SecretView } from '@/lib/api/secrets'
import { emitPortalEvent } from '@/composables/usePortalEvents'
import { KIND_FIELDS, KIND_SETTINGS, MAX_SECRET_DESCRIPTION, SECRET_KINDS, fieldNameProblem, fieldsProblem, nameProblem, ruleText, settingsProblem, type SecretDialogMode } from '@/lib/secretRules'

const props = withDefaults(defineProps<{
  open: boolean
  scope: SecretScope
  groupId?: string
  mode?: SecretDialogMode
  secret?: SecretView | null
  /** Whether a new user secret starts readable. */
  readableDefault?: boolean
}>(), { groupId: '', mode: 'create', secret: null, readableDefault: false })
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'saved', secret: SecretView): void }>()

const KIND_OPTIONS: Array<{ value: SecretKind; label: string }> = SECRET_KINDS.map((kind) => ({
  value: kind,
  label: { fields: 'Value or named fields', bearer: 'Bearer token', basic: 'Username and password', header: 'Header value', hmac: 'HMAC key' }[kind],
}))
const SCOPE_NOTES: Record<SecretScope, string> = {
  user: 'Sealed to the realm. Workflows you start can use it.',
  group: 'Plugins and workflows of this group can use it. The value is never shown again.',
  realm: 'Its use rules name the groups that can use it. The value is never shown again.',
  node: 'Kept on this node only. The value is never shown again.',
}

interface Row {
  name: string
  value: string
}

const name = ref('')
const kind = ref<SecretKind>('fields')
const description = ref('')
const header = ref('')
const prefix = ref('')
const single = ref('')
const multiple = ref(false)
const rows = ref<Row[]>([])
const preset = ref<Record<string, string>>({})
const readable = ref(false)
const busy = ref(false)
const failure = ref<string | null>(null)
const touched = ref(false)

const creating = computed(() => props.mode === 'create')
const withValues = computed(() => props.mode !== 'edit')
const withInfo = computed(() => props.mode !== 'rotate')
const title = computed(() => (creating.value ? 'New secret' : props.mode === 'edit' ? `Edit ${props.secret?.name ?? ''}` : `New value for ${props.secret?.name ?? ''}`))
const presetFields = computed(() => KIND_FIELDS[kind.value] ?? [])
const settingNames = computed(() => [...KIND_SETTINGS[kind.value].required, ...KIND_SETTINGS[kind.value].optional])
const uses = computed(() => props.secret?.uses ?? [])

// The single value that was taken from the first row, so nothing was typed over it.
let taken = ''

function wipe() {
  taken = ''
  single.value = ''
  rows.value = []
  preset.value = {}
}

function reset() {
  const secret = props.secret
  wipe()
  failure.value = null
  touched.value = false
  busy.value = false
  name.value = creating.value ? '' : secret?.name ?? ''
  kind.value = (creating.value ? 'fields' : secret?.kind || 'fields') as SecretKind
  description.value = secret?.description ?? ''
  header.value = secret?.settings.header ?? ''
  prefix.value = secret?.settings.prefix ?? ''
  readable.value = props.readableDefault
  const names = props.mode === 'rotate' && kind.value === 'fields' ? secret?.fields ?? [] : []
  multiple.value = names.length > 0 && !(names.length === 1 && names[0] === 'value')
  rows.value = multiple.value ? names.map((field) => ({ name: field, value: '' })) : [{ name: '', value: '' }]
}

watch(() => props.open, (open) => (open ? reset() : wipe()), { immediate: true })

const fields = computed<Record<string, string>>(() => {
  if (kind.value !== 'fields') return Object.fromEntries(presetFields.value.map((field) => [field, preset.value[field] ?? '']))
  if (!multiple.value) return { value: single.value }
  return Object.fromEntries(rows.value.map((row) => [row.name.trim(), row.value]))
})
const settings = computed<Record<string, string>>(() => {
  const out: Record<string, string> = {}
  if (settingNames.value.includes('header')) out.header = header.value.trim()
  if (settingNames.value.includes('prefix') && prefix.value.trim()) out.prefix = prefix.value.trim()
  return out
})

const problem = computed(() => {
  if (creating.value) {
    const bad = nameProblem(name.value.trim())
    if (bad) return bad
  }
  if (withInfo.value) {
    if (description.value.length > MAX_SECRET_DESCRIPTION) return `The description takes up to ${MAX_SECRET_DESCRIPTION} characters.`
    const bad = settingsProblem(kind.value, settings.value)
    if (bad) return bad
  }
  if (withValues.value) {
    if (multiple.value && kind.value === 'fields' && new Set(rows.value.map((row) => row.name.trim())).size !== rows.value.length) return 'Each field needs its own name.'
    return fieldsProblem(kind.value, fields.value)
  }
  return null
})

function toggleMultiple() {
  multiple.value = !multiple.value
  if (!multiple.value) {
    // A value typed for the single field stays, one taken from the first row follows it.
    if (single.value === taken) single.value = taken = rows.value[0]?.value ?? ''
  } else if (rows.value.length < 2 && ['', 'value'].includes(rows.value[0]?.name.trim() ?? '')) {
    // Named fields typed before stay for the way back.
    rows.value = [{ name: 'value', value: single.value }]
    taken = single.value
  }
}

function addRow() {
  rows.value = [...rows.value, { name: '', value: '' }]
}

function removeRow(index: number) {
  rows.value = rows.value.filter((_, at) => at !== index)
}

function refusal(cause: unknown): string {
  if (cause instanceof ApiError && cause.status === 412) return 'The secret changed since you opened it. Close this and open it again.'
  if (cause instanceof ApiError && cause.status === 409 && creating.value) return 'A secret with this name exists already.'
  return apiErrorMessage(cause)
}

async function save() {
  touched.value = true
  if (problem.value || busy.value) return
  busy.value = true
  failure.value = null
  try {
    const client = await nodeClientReady(null, sessionEpoch.value)
    const secret = props.secret
    let saved: SecretView
    if (creating.value) {
      saved = await createSecret(props.scope, {
        name: name.value.trim(),
        kind: kind.value,
        description: description.value.trim(),
        settings: settings.value,
        fields: fields.value,
        ...(props.scope === 'user' ? { readable: readable.value } : {}),
      }, client, props.groupId)
    } else if (props.mode === 'edit' && secret) {
      saved = await replaceSecret(props.scope, secret.name, { description: description.value.trim(), settings: settings.value, uses: secret.uses }, secret.revision, client, props.groupId)
    } else if (secret) {
      saved = await rotateSecret(props.scope, secret.name, { fields: fields.value }, secret.revision, client, props.groupId)
    } else {
      return
    }
    wipe()
    emitPortalEvent('secrets', { scope: props.scope, groupId: props.groupId ?? '' })
    emit('saved', saved)
    emit('update:open', false)
  } catch (cause) {
    failure.value = refusal(cause)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="Key">{{ title }}</DialogTitle>
        <DialogDescription>{{ withValues ? SCOPE_NOTES[scope] : 'The value and the kind stay as they are.' }}</DialogDescription>
      </DialogHeader>

      <form class="space-y-4" data-secret-form @submit.prevent="save">
        <div v-if="creating" class="grid gap-3 sm:grid-cols-2">
          <div>
            <label class="text-xs font-medium text-foreground" for="secret-name">Name</label>
            <Input id="secret-name" v-model="name" class="mt-1.5 font-mono" autocomplete="off" placeholder="such as orcid-token" :invalid="touched && nameProblem(name.trim()) ? 'error' : undefined" />
          </div>
          <div>
            <label class="text-xs font-medium text-foreground" for="secret-kind">Kind</label>
            <Select id="secret-kind" :model-value="kind" :options="KIND_OPTIONS" aria-label="Kind" class="mt-1.5" @update:model-value="(value: string) => { kind = value as SecretKind; preset = {} }" />
          </div>
        </div>

        <div v-if="withInfo">
          <label class="text-xs font-medium text-foreground" for="secret-description">Description</label>
          <Input id="secret-description" v-model="description" class="mt-1.5" autocomplete="off" placeholder="What it opens" />
        </div>

        <div v-if="withInfo && settingNames.length" class="grid gap-3 sm:grid-cols-2">
          <div>
            <label class="text-xs font-medium text-foreground" for="secret-header">Header</label>
            <Input id="secret-header" v-model="header" class="mt-1.5 font-mono" autocomplete="off" placeholder="such as X-Api-Key" />
          </div>
          <div v-if="settingNames.includes('prefix')">
            <label class="text-xs font-medium text-foreground" for="secret-prefix">Text before the signature, optional</label>
            <Input id="secret-prefix" v-model="prefix" class="mt-1.5 font-mono" autocomplete="off" placeholder="such as sha256=" />
          </div>
        </div>

        <template v-if="withValues">
          <div v-if="kind !== 'fields'" class="space-y-3">
            <div v-for="field in presetFields" :key="field">
              <label class="text-xs font-medium text-foreground" :for="`secret-field-${field}`">{{ field }}</label>
              <Input
                :id="`secret-field-${field}`"
                :model-value="preset[field] ?? ''"
                :type="field === 'username' ? 'text' : 'password'"
                class="mt-1.5 font-mono"
                autocomplete="new-password"
                @update:model-value="(value: string | number) => (preset = { ...preset, [field]: String(value) })"
              />
            </div>
          </div>
          <div v-else-if="!multiple">
            <label class="text-xs font-medium text-foreground" for="secret-value">Value</label>
            <Input id="secret-value" v-model="single" type="password" class="mt-1.5 font-mono" autocomplete="new-password" />
            <button type="button" class="mt-1 text-xs text-primary hover:underline" data-several @click="toggleMultiple">Use several named fields</button>
          </div>
          <div v-else class="space-y-2">
            <p class="text-xs font-medium text-foreground">Fields</p>
            <div v-for="(row, index) in rows" :key="index" class="flex items-start gap-2">
              <Input v-model="row.name" class="w-40 shrink-0 font-mono" autocomplete="off" placeholder="name" :aria-label="`Field ${index + 1} name`" :invalid="touched && fieldNameProblem(row.name.trim()) ? 'error' : undefined" />
              <Input v-model="row.value" type="password" class="min-w-0 flex-1 font-mono" autocomplete="new-password" :aria-label="`Field ${index + 1} value`" />
              <IconButton v-if="rows.length > 1" label="Remove field" @click="removeRow(index)"><Trash2 class="size-3.5" /></IconButton>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <Button type="button" variant="outline" size="sm" @click="addRow"><Plus class="size-3.5" /> Add field</Button>
              <button type="button" class="text-xs text-primary hover:underline" @click="toggleMultiple">Use one value</button>
            </div>
          </div>
        </template>

        <div v-if="creating && scope === 'user'" class="flex items-start gap-3 rounded-md border border-border px-3 py-2.5">
          <Switch id="secret-readable" :checked="readable" @update:checked="(value: boolean) => (readable = value)" />
          <div class="min-w-0">
            <label class="text-sm text-foreground" for="secret-readable">Allow reading value back later</label>
            <p class="text-xs text-muted-foreground">Each read is audited. This is fixed once the secret exists.</p>
          </div>
        </div>

        <div v-if="mode === 'edit' && scope !== 'user'" class="space-y-1.5" data-uses>
          <p class="text-xs font-medium text-foreground">Use rules</p>
          <ul v-if="uses.length" class="space-y-1 text-xs text-muted-foreground">
            <li v-for="(rule, index) in uses" :key="index" class="rounded-md bg-muted/50 px-2.5 py-1.5">{{ ruleText(rule) }}</li>
          </ul>
          <p v-else class="text-xs text-muted-foreground">None yet.</p>
          <p class="text-xs text-muted-foreground">They stay as they are.</p>
        </div>

        <Notice v-if="touched && problem" tone="error" data-problem>{{ problem }}</Notice>
        <Notice v-if="failure" tone="error" data-failure>{{ failure }}</Notice>
      </form>

      <DialogFooter>
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Cancel</Button>
        <Button size="sm" :disabled="busy" data-save @click="save">{{ busy ? 'Saving' : creating ? 'Create' : 'Save' }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
