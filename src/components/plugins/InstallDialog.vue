<script setup lang="ts">
// Installs a published plugin in a group, or resumes an install that stopped at a step. Check asks
// the node what the plugin may do and writes nothing; Install then sends exactly that request once.
import { computed, ref, watch } from 'vue'
import { Lock, Plus, Settings2, ShieldCheck } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import RightsFields from './RightsFields.vue'
import SummaryView from './SummaryView.vue'
import SecretDialog from '@/components/secrets/SecretDialog.vue'
import { pluginClient } from './usePlugins'
import { ApiError } from '@/lib/api/client'
import { installPlugin, listGroupSecrets, previewInstall, type GroupSecret, type InstallBody, type InstallSummary, type InstallView, type PluginView } from '@/lib/api/plugins'
import { byPlugin, partsGrants, partsProblem, settingValue, startParts } from '@/lib/plugins/rules'
import { badField, refusalText, secretKind, settingRefusal, slotName, uncertain } from '@/lib/plugins/words'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { sessionEpoch } from '@/composables/aruna/state'

const props = defineProps<{
  open: boolean
  groupId: string
  groupName: string
  group: string
  plugins: PluginView[]
  /** Plugins the group has installed already; they are not offered. */
  installed: string[]
  pick?: string | null
  resume?: InstallView | null
}>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'done', tone: 'success' | 'warning', text: string): void }>()
const { displayName } = useRealmNodes()

interface Field {
  name: string
  text: string
  asText: boolean
}

const versions = computed(() => byPlugin(props.plugins))
const names = computed(() => (props.resume ? [props.resume.plugin] : [...versions.value.keys()].filter((name) => !props.installed.includes(name))))
const pluginOptions = computed(() => names.value.map((name) => ({ value: name, label: versions.value.get(name)?.[0]?.title || name })))
const name = ref('')
const digest = ref('')
const versionOptions = computed(() => (versions.value.get(name.value) ?? []).map((entry, index) => ({ value: entry.digest, label: index ? entry.version : `${entry.version} (newest)` })))

const fields = ref<Field[]>([])
const parts = ref<Record<string, string>>({})
const chosen = ref<Record<string, string>>({})
const slots = ref<Record<string, string>>({})
const secrets = ref<GroupSecret[] | null>(null)
const secretsUnread = ref(false)
const secretOpen = ref(false)
const checked = ref<InstallSummary | null>(null)
const problem = ref('')
const bad = ref<string | null>(null)
const busy = ref(false)
const unconfirmed = ref(false)
let round = 0
let opened = 0

const lines = computed(() => checked.value?.permissions ?? lastLines.value)
const lastLines = ref<InstallSummary['permissions']>([])

watch(() => props.open, (open) => {
  if (!open) return
  opened++
  name.value = props.resume?.plugin ?? (names.value.includes(props.pick ?? '') ? props.pick! : names.value[0] ?? '')
  digest.value = props.resume?.digest ?? ''
  start()
  void readSecrets()
}, { immediate: true })

function start() {
  const resume = props.resume
  fields.value = resume ? Object.entries(resume.settings ?? {}).map(([key, value]) => ({ name: key, text: String(value ?? ''), asText: typeof value === 'string' })) : []
  parts.value = resume ? startParts(resume.summary.permissions, props.group) : {}
  lastLines.value = resume?.summary.permissions ?? []
  chosen.value = resume ? Object.fromEntries(resume.summary.secrets.map((line) => [line.slot, line.secret])) : {}
  slots.value = resume ? Object.fromEntries(resume.summary.secrets.map((line) => [line.slot, line.kind])) : {}
  digest.value ||= versions.value.get(name.value)?.[0]?.digest ?? ''
  reset()
  void check(true)
}

async function readSecrets() {
  const mine = opened
  secrets.value = null
  secretsUnread.value = false
  try {
    const found = await listGroupSecrets(props.groupId, await pluginClient())
    if (mine === opened) secrets.value = found
  } catch {
    if (mine === opened) secretsUnread.value = true
  }
}

function reset() {
  checked.value = null
  problem.value = ''
  bad.value = null
  unconfirmed.value = false
}

function pickPlugin(value: string) {
  name.value = value
  digest.value = versions.value.get(value)?.[0]?.digest ?? ''
  fields.value = []
  parts.value = {}
  lastLines.value = []
  chosen.value = {}
  slots.value = {}
  reset()
  void check(true)
}

function pickVersion(value: string) {
  digest.value = value
  reset()
  void check(true)
}

function body(): InstallBody {
  const settings = Object.fromEntries(fields.value.map((field) => [field.name, settingValue(field.text, field.asText)]))
  const bound = Object.fromEntries(Object.entries(chosen.value).filter(([, value]) => value))
  return { group: props.groupId, version: digest.value, settings, grants: partsGrants(parts.value, props.group), secrets: bound, id: props.resume?.id }
}

/** A secret slot whose fitting secret is missing: the field stays empty with one line. */
const secretFields = computed(() => Object.entries(slots.value).map(([slot, kind]) => {
  const fitting = (secrets.value ?? []).filter((secret) => secret.kind === kind && !secret.incomplete).map((secret) => ({ value: `group:${secret.name}`, label: secret.name }))
  const value = chosen.value[slot] ?? ''
  const named = `group:${slot.replace(/_/g, '-')}`
  let help = `${secretKind(kind)}.`
  if (secretsUnread.value) help = `The secrets of ${props.groupName} could not be read, so none is offered here. The node binds the secret named for this slot.`
  else if (secrets.value === null) help = 'Reading the secrets of the group.'
  else if (!fitting.length) help = `${props.groupName} has no secret for this yet. It needs ${secretKind(kind).toLowerCase()}. Create one with New group secret.`
  else if (!value) help = `${props.groupName} has no secret named ${named.slice(6)} yet. Pick another one only if it is meant for this.`
  return { slot, kind, fitting, value, help, missing: secrets.value !== null && !fitting.length }
}))

/** `quiet`: the check on opening only reveals the fields the node asks for, without an error. */
async function check(quiet = false) {
  const mine = ++round
  const epoch = sessionEpoch.value
  if (!name.value || !digest.value) return
  const local = partsProblem(parts.value)
  if (local) {
    problem.value = local.text
    bad.value = local.permission
    return
  }
  busy.value = true
  try {
    const summary = await previewInstall(name.value, body(), await pluginClient())
    if (mine !== round || epoch !== sessionEpoch.value) return
    checked.value = summary
    lastLines.value = summary.permissions
    if (!Object.keys(parts.value).length) parts.value = startParts(summary.permissions, props.group)
    for (const line of summary.secrets) {
      slots.value = { ...slots.value, [line.slot]: line.kind }
      if (!chosen.value[line.slot]) chosen.value = { ...chosen.value, [line.slot]: line.secret }
    }
  } catch (cause) {
    if (mine !== round || epoch !== sessionEpoch.value) return
    if (refuseSetting(cause)) return void check(quiet)
    if (quiet && settingRefusal(cause)?.why === 'missing') return
    bad.value = badField(cause)
    // A slot without its secret says so once, under its field.
    const unbound = bad.value !== null && bad.value in slots.value && !chosen.value[bad.value]
    problem.value = unbound ? '' : refusalText(cause, slotName)
  } finally {
    if (mine === round) busy.value = false
  }
}

/** Adds the field a refusal names; a number refused as the wrong type is tried once as text. */
function refuseSetting(cause: unknown): boolean {
  const refused = settingRefusal(cause)
  const secret = cause instanceof ApiError ? /^no (\w+) secret `[^`]+` for `([^`]+)`$/.exec(cause.message) : null
  if (secret && !(secret[2]! in slots.value)) {
    slots.value = { ...slots.value, [secret[2]!]: secret[1]! }
    chosen.value = { ...chosen.value, [secret[2]!]: '' }
    return false
  }
  if (!refused) return false
  const field = fields.value.find((entry) => entry.name === refused.name)
  if (refused.why === 'missing' && !field) fields.value = [...fields.value, { name: refused.name, text: '', asText: false }]
  if (refused.why === 'unknown' && field) {
    fields.value = fields.value.filter((entry) => entry !== field)
    return true
  }
  if (refused.why === 'invalid' && field && !field.asText && typeof settingValue(field.text, false) !== 'string') {
    field.asText = true
    return true
  }
  return false
}

const canInstall = computed(() => Boolean(checked.value) && !busy.value && !unconfirmed.value && (secretsUnread.value || !secretFields.value.some((field) => !field.value)))

async function install() {
  const summary = checked.value
  if (!summary) return
  busy.value = true
  const epoch = sessionEpoch.value
  try {
    const done = await installPlugin(name.value, { ...body(), id: summary.id, version: summary.digest }, await pluginClient())
    if (epoch !== sessionEpoch.value) return
    emit('done', 'success', `Installed ${done.summary.title || done.plugin} ${done.version}. It runs on ${displayName(done.receiver)}.`)
    emit('update:open', false)
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    if (uncertain(cause)) {
      unconfirmed.value = true
      return
    }
    if (cause instanceof ApiError && /stopped at step/.test(cause.message)) {
      emit('done', 'warning', `${checked.value?.title || name.value} stopped before it finished. It needs attention: resume the install from its menu.`)
      emit('update:open', false)
      return
    }
    checked.value = null
    problem.value = refusalText(cause, slotName)
    bad.value = badField(cause)
  } finally {
    busy.value = false
  }
}

function edit(update: () => void) {
  update()
  if (checked.value || problem.value) reset()
}

function readAgain() {
  emit('done', 'warning', 'The node did not confirm the install. The list shows what is installed now.')
  emit('update:open', false)
}
</script>

<template>
  <DetailDialog :open="open" fit content-class="max-w-3xl" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <h2 class="text-base font-semibold text-foreground">{{ resume ? 'Resume the install' : 'Install a plugin' }}</h2>
      <p class="mt-0.5 text-xs text-muted-foreground">The plugin acts in {{ groupName }} as its own account. Check what it may do, then install it.</p>
    </template>
    <div class="space-y-5 text-sm">
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="space-y-1 text-xs font-medium text-foreground">Plugin
          <Select :model-value="name" :options="pluginOptions" aria-label="Plugin" :disabled="Boolean(resume)" @update:model-value="pickPlugin" />
        </label>
        <label class="space-y-1 text-xs font-medium text-foreground">Version
          <Select :model-value="digest" :options="versionOptions" aria-label="Version" :disabled="Boolean(resume)" @update:model-value="pickVersion" />
        </label>
      </div>

      <section v-if="fields.length" class="space-y-2" aria-label="Settings">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold text-foreground"><Settings2 class="size-4 text-muted-foreground" aria-hidden="true" />Settings</h3>
        <label v-for="field in fields" :key="field.name" class="block space-y-1 text-xs font-medium text-foreground">{{ slotName(field.name) }}
          <Input :model-value="field.text" :invalid="bad === field.name ? 'error' : undefined" :data-setting="field.name" @update:model-value="(value: string | number) => edit(() => (field.text = String(value)))" />
        </label>
        <p class="text-xs text-muted-foreground">The node names the settings that need a value. Others keep their defaults; change them after the install.</p>
      </section>

      <section v-if="lines.length" class="space-y-2" aria-label="Rights">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold text-foreground"><ShieldCheck class="size-4 text-muted-foreground" aria-hidden="true" />Rights</h3>
        <RightsFields :model-value="parts" :lines="lines" :group="group" :group-name="groupName" :bad="bad" @update:model-value="(value) => edit(() => (parts = value))" />
      </section>

      <section v-if="secretFields.length" class="space-y-2" aria-label="Secrets">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold text-foreground"><Lock class="size-4 text-muted-foreground" aria-hidden="true" />Secrets</h3>
        <label v-for="field in secretFields" :key="field.slot" class="block space-y-1 text-xs font-medium text-foreground">{{ slotName(field.slot) }} secret
          <Select
            :model-value="field.value"
            :options="field.fitting"
            :placeholder="field.missing ? 'No fitting secret' : 'Choose a secret'"
            :aria-label="`${slotName(field.slot)} secret`"
            :invalid="bad === field.slot || !field.value ? 'error' : undefined"
            :disabled="!field.fitting.length"
            :data-secret="field.slot"
            @update:model-value="(value: string) => edit(() => (chosen = { ...chosen, [field.slot]: value }))"
          />
          <span class="block font-normal text-muted-foreground">{{ field.help }}</span>
        </label>
        <Button v-if="!secretsUnread" type="button" variant="outline" size="sm" data-new-group-secret @click="secretOpen = true"><Plus class="size-3.5" /> New group secret</Button>
      </section>

      <Notice v-if="problem" tone="error" data-problem>{{ problem }}</Notice>
      <Notice v-if="unconfirmed" tone="warning" title="Not confirmed">The node did not confirm the install. Nothing is sent again by itself; read the list to see whether it happened.</Notice>

      <section v-if="checked" class="space-y-3" aria-label="What it may do">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold text-foreground"><ShieldCheck class="size-4 text-muted-foreground" aria-hidden="true" />What it may do</h3>
        <SummaryView :summary="checked" :group="group" :group-name="groupName" />
      </section>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Cancel</Button>
        <Button v-if="unconfirmed" size="sm" @click="readAgain">Read again</Button>
        <template v-else>
          <Button v-if="!checked" variant="outline" size="sm" :disabled="busy || !name" @click="check()"><Spinner v-if="busy" class="size-3.5" /> Check</Button>
          <Button v-if="checked" size="sm" :disabled="!canInstall" @click="install"><Spinner v-if="busy" class="size-3.5" /> Install</Button>
        </template>
      </div>
    </template>
  </DetailDialog>
  <SecretDialog v-model:open="secretOpen" scope="group" :group-id="groupId" @saved="readSecrets" />
</template>
