<script setup lang="ts">
// Changes an installed plugin: its settings (the same version with new values), its rights in the
// group, or its version. Each change is sent once; an answer that does not come is "not confirmed".
import { computed, ref, watch } from 'vue'
import { GitCompareArrows } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import RightsFields from './RightsFields.vue'
import { pluginClient } from './usePlugins'
import { sessionEpoch } from '@/composables/aruna/state'
import { previewInstall, putGrants, putVersion, type InstallSummary, type InstallView, type PluginView } from '@/lib/api/plugins'
import { partsGrants, partsProblem, settingValue, startParts, summaryChanges } from '@/lib/plugins/rules'
import { badField, changeHeading, changeText, refusalText, settingRefusal, slotName, uncertain } from '@/lib/plugins/words'

export type ChangeKind = 'settings' | 'rights' | 'update'

const props = defineProps<{ open: boolean; kind: ChangeKind; install: InstallView; newest?: PluginView | null; group: string; groupName: string }>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'done', tone: 'success' | 'warning', text: string, waits?: boolean): void
}>()

interface Field {
  name: string
  text: string
  asText: boolean
}

const fields = ref<Field[]>([])
const parts = ref<Record<string, string>>({})
const problem = ref('')
const bad = ref<string | null>(null)
const busy = ref(false)
const unconfirmed = ref(false)
const preview = ref<InstallSummary | null>(null)
const previewState = ref<'loading' | 'ready' | 'error'>('loading')
// The settings of the install that the new version refused as unknown.
let dropped = new Set<string>()
// The revision the form was filled from; the node refuses to replace a newer one.
let revision = 0
let round = 0

const name = computed(() => props.install.summary.title || props.install.plugin)
const title = computed(() => (props.kind === 'settings' ? `Settings of ${name.value}` : props.kind === 'rights' ? `Rights of ${name.value}` : `Update ${name.value} to ${props.newest?.version ?? ''}`))
const text = computed(() => (props.kind === 'settings' ? 'Saved as the same version with new settings.' : props.kind === 'rights' ? `The plugin account gets these rights in ${props.groupName}. A right left empty is not granted.` : 'It keeps the rights the new version still asks for and gets nothing new by itself.'))
const changes = computed(() => (preview.value ? summaryChanges(props.install.summary, preview.value) : []))
const asksMore = computed(() => changes.value.some((group) => group.key === 'rights' && group.items.some((item) => item.kind === 'new')))

watch(() => props.open, (open) => {
  if (!open) return
  round++
  revision = props.install.revision
  fields.value = props.kind === 'settings' ? Object.entries(props.install.settings ?? {}).map(([key, value]) => ({ name: key, text: String(value ?? ''), asText: typeof value === 'string' })) : []
  parts.value = startParts(props.install.summary.permissions, props.group, '')
  problem.value = ''
  bad.value = null
  unconfirmed.value = false
  dropped = new Set()
  preview.value = null
  if (props.kind === 'update') void readPreview()
}, { immediate: true })

function values(): Record<string, unknown> {
  const stored = props.install.settings ?? {}
  // An untouched setting goes back exactly as it is stored.
  const same = (field: Field) => field.name in stored && field.text === String(stored[field.name] ?? '') && field.asText === (typeof stored[field.name] === 'string')
  return Object.fromEntries(fields.value.map((field) => [field.name, same(field) ? stored[field.name] : settingValue(field.text, field.asText)]))
}

/** What the new version may do in this group, asked of the node without writing anything. */
async function readPreview() {
  const mine = ++round
  const epoch = sessionEpoch.value
  const newest = props.newest
  if (!newest) return
  previewState.value = 'loading'
  problem.value = ''
  bad.value = null
  const settings = { ...(props.install.settings ?? {}), ...values() }
  const secrets = Object.fromEntries(props.install.summary.secrets.map((line) => [line.slot, line.secret]))
  // Each round but the last takes out one setting.
  for (;;) {
    try {
      const summary = await previewInstall(props.install.plugin, { group: props.install.group, version: newest.digest, settings, secrets }, await pluginClient())
      if (mine !== round || epoch !== sessionEpoch.value) return
      preview.value = summary
      previewState.value = 'ready'
      return
    } catch (cause) {
      if (mine !== round || epoch !== sessionEpoch.value) return
      const refused = settingRefusal(cause)
      // A setting the new version no longer has is left out; one it needs gets a field.
      if (refused?.why === 'unknown' && refused.name in settings) {
        delete settings[refused.name]
        dropped.add(refused.name)
        continue
      }
      if (refused?.why === 'missing' && !fields.value.some((field) => field.name === refused.name)) fields.value = [...fields.value, { name: refused.name, text: '', asText: false }]
      problem.value = refused?.why === 'missing' ? `Version ${newest.version} needs a value for ${slotName(refused.name)}. Enter it, then check again.` : refusalText(cause, slotName)
      bad.value = badField(cause)
      previewState.value = 'error'
      return
    }
  }
}

async function save() {
  if (busy.value) return
  problem.value = ''
  bad.value = null
  if (props.kind === 'rights') {
    const local = partsProblem(parts.value, true)
    if (local) {
      problem.value = local.text
      bad.value = local.permission
      return
    }
  }
  busy.value = true
  const epoch = sessionEpoch.value
  try {
    const client = await pluginClient()
    if (props.kind === 'rights') {
      await putGrants(props.install.id, partsGrants(parts.value, props.group), client, revision)
      if (epoch === sessionEpoch.value) emit('done', 'success', `Saved the rights of ${name.value}.`)
    } else if (props.kind === 'settings') {
      await putVersion(props.install.id, props.install.digest, values(), client, revision)
      if (epoch === sessionEpoch.value) emit('done', 'success', `Saved the settings of ${name.value}.`)
    } else {
      const kept = Object.entries(props.install.settings ?? {}).filter(([key]) => !dropped.has(key))
      const extra = fields.value.length || dropped.size ? { ...Object.fromEntries(kept), ...values() } : null
      const done = await putVersion(props.install.id, props.newest!.digest, extra, client, revision)
      if (epoch !== sessionEpoch.value) return
      const count = done.missing.length
      if (count) emit('done', 'warning', `Updated ${name.value} to ${done.install.version}. It waits for the approval of ${count} new ${count === 1 ? 'right' : 'rights'}.`, true)
      else emit('done', 'success', `Updated ${name.value} to ${done.install.version}.`)
    }
    if (epoch === sessionEpoch.value) emit('update:open', false)
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    if (uncertain(cause)) unconfirmed.value = true
    else {
      problem.value = refusalText(cause, slotName)
      bad.value = badField(cause)
    }
  } finally {
    busy.value = false
  }
}

function setField(field: Field, value: string | number) {
  field.text = String(value)
}

function readAgain() {
  emit('done', 'warning', `The node did not confirm the change of ${name.value}. The list shows where it stands now.`)
  emit('update:open', false)
}
</script>

<template>
  <DetailDialog :open="open" fit :content-class="kind === 'update' ? 'max-w-3xl' : 'max-w-xl'" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <h2 class="text-base font-semibold text-foreground">{{ title }}</h2>
      <p class="mt-0.5 text-xs text-muted-foreground">{{ text }}</p>
    </template>
    <div class="space-y-4 text-sm">
      <template v-if="kind === 'update'">
        <SectionSkeleton v-if="previewState === 'loading'" :lines="3" :header="false" />
        <template v-else-if="preview">
          <Notice v-if="asksMore" tone="warning" :title="`Version ${newest?.version} asks for more rights`">It waits for the approval of a group admin after the update and runs nothing until then.</Notice>
          <Notice v-else tone="info">Version {{ newest?.version }} asks for no new rights.</Notice>
          <section class="space-y-2" aria-label="What changes">
            <h3 class="flex items-center gap-1.5 text-sm font-semibold text-foreground"><GitCompareArrows class="size-4 text-muted-foreground" aria-hidden="true" />What changes from version {{ install.version }}</h3>
            <div v-if="changes.length" class="grid gap-x-6 gap-y-4 md:grid-cols-2">
              <section v-for="group in changes" :key="group.key" :aria-label="changeHeading(group.key)">
                <h4 class="text-[13px] font-semibold text-foreground">{{ changeHeading(group.key) }}</h4>
                <ul class="mt-1.5 space-y-1.5 text-[13px]"><li v-for="(change, index) in group.items" :key="index" class="break-words">{{ changeText(group.key, change, groupName) }}</li></ul>
              </section>
            </div>
            <p v-else class="text-xs text-muted-foreground">Nothing it may do or reach changes.</p>
            <p class="text-xs text-muted-foreground">Changes to its settings are not part of what the node sends.</p>
          </section>
        </template>
      </template>
      <RightsFields v-if="kind === 'rights'" v-model="parts" :lines="install.summary.permissions" :group="group" :group-name="groupName" :bad="bad" />
      <label v-for="field in fields" :key="field.name" class="block space-y-1 text-xs font-medium text-foreground">{{ slotName(field.name) }}
        <Input :model-value="field.text" :invalid="bad === field.name ? 'error' : undefined" :data-setting="field.name" @update:model-value="(value: string | number) => setField(field, value)" />
      </label>
      <p v-if="kind === 'settings' && !fields.length" class="text-xs text-muted-foreground">This version has no settings.</p>
      <Notice v-if="problem" tone="error" data-problem>{{ problem }}</Notice>
      <Notice v-if="unconfirmed" tone="warning" title="Not confirmed">The node did not confirm the change. Nothing is sent again by itself; read the list to see where it stands.</Notice>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Cancel</Button>
        <Button v-if="unconfirmed" size="sm" @click="readAgain">Read again</Button>
        <Button v-else-if="kind === 'update' && previewState !== 'ready'" variant="outline" size="sm" :disabled="previewState === 'loading'" @click="readPreview">Check again</Button>
        <Button v-else size="sm" :disabled="busy || (kind === 'settings' && !fields.length)" @click="save"><Spinner v-if="busy" class="size-3.5" /> {{ kind === 'update' ? 'Update' : 'Save' }}</Button>
      </div>
    </template>
  </DetailDialog>
</template>
