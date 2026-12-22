<script setup lang="ts">
// One feature by realm, group and node. Groups have three choices; nodes have none here, because a
// node's own setting comes from its configuration and can only turn a feature off.
import { computed, ref, watch } from 'vue'
import { Pencil } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DiscardDraftConfirm from '@/components/ui/DiscardDraftConfirm.vue'
import ListPager from '@/components/ui/ListPager.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import FeatureConsequences from '@/components/settings/FeatureConsequences.vue'
import { useFeaturePolicy } from '@/composables/useFeaturePolicy'
import type { FeatureKey, FeaturePolicy, FeatureSetting } from '@/lib/api'
import { endWords, exceptionGroups, realmSentence, resolveFeature, settingOf, switchOn, type NodeView } from '@/lib/featurePolicy'
import { nodeFeature } from '@/lib/features'

const props = defineProps<{ open: boolean; featureKey: FeatureKey; nodes: NodeView[] }>()
const emit = defineEmits<{ (e: 'update:open', open: boolean): void; (e: 'edit', key: FeatureKey): void }>()

const policy = useFeaturePolicy()
const { current, legacyCompute, groupNames, groupName } = policy
const info = computed(() => nodeFeature(props.featureKey))
// What holds while the realm sets nothing; for Runs the older portal's compute switch decides.
const builtIn = computed(() => switchOn(null, props.featureKey, legacyCompute.value))

// The working setting, and group settings kept while the realm is off for all groups or not set.
const work = ref<FeatureSetting | null>(null)
const kept = ref<Record<string, boolean>>({})
const listed = ref<string[]>([])
const page = ref(1)
const pageSize = ref(10)
// Set when the realm leaves "off for all groups" while group settings were put aside.
const restored = ref(0)
// The needed feature to open once unsaved changes here may be dropped.
const switching = ref<FeatureKey | null>(null)
// Cancel, the close button and the overlay ask first while changes are unsaved.
const closing = ref(false)

watch(
  [() => props.open, () => props.featureKey],
  ([open]) => {
    restored.value = 0
    switching.value = null
    closing.value = false
    if (!open) return
    const start = settingOf(current.value, props.featureKey)
    work.value = start ? JSON.parse(JSON.stringify(start)) : null
    kept.value = start?.mode === 'scoped' ? { ...start.groups } : {}
    listed.value = Object.keys(kept.value).sort((a, b) => groupName(a).localeCompare(groupName(b)))
    page.value = 1
  },
  { immediate: true },
)

const mode = computed(() => (!work.value ? '' : work.value.mode === 'forced_off' ? 'forced' : work.value.default ? 'on' : 'off'))
const forced = computed(() => work.value?.mode === 'forced_off')
const preview = computed<FeaturePolicy>(() => {
  const features = { ...(current.value?.features ?? {}) }
  if (work.value) features[props.featureKey] = work.value
  else delete features[props.featureKey]
  return { features }
})
const unchanged = computed(() => JSON.stringify(work.value) === JSON.stringify(settingOf(current.value, props.featureKey)))
const visible = computed(() => listed.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const addable = computed(() =>
  [...groupNames.value].filter(([id]) => !listed.value.includes(id)).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
)

function setMode(next: string) {
  const count = Object.keys(kept.value).length
  restored.value = forced.value && next !== 'forced' ? count : next === 'forced' ? 0 : restored.value
  work.value = next === 'forced' ? { mode: 'forced_off' } : { mode: 'scoped', default: next === 'on', groups: { ...kept.value } }
}

function groupValue(id: string): string {
  return id in kept.value ? (kept.value[id] ? 'on' : 'off') : 'realm'
}

// A group setting on the built-in default sets the realm to the built-in value, so other groups keep it.
function setGroup(id: string, value: string) {
  const groups = { ...kept.value }
  if (value === 'realm') delete groups[id]
  else groups[id] = value === 'on'
  kept.value = groups
  if (!work.value) work.value = { mode: 'scoped', default: builtIn.value, groups: {} }
  if (work.value.mode === 'scoped') work.value = { ...work.value, groups: { ...groups } }
}

/** Every group follows the realm setting again; rows only listed are gone too. */
function clearGroups() {
  kept.value = {}
  listed.value = []
  restored.value = 0
  if (work.value?.mode === 'scoped') work.value = { ...work.value, groups: {} }
}

function useBuiltIn() {
  work.value = null
  kept.value = {}
  listed.value = []
  restored.value = 0
}

// Groups not set here that a needed feature holds off, while the realm itself has this feature on.
const heldGroups = computed(() => {
  if (!resolveFeature(preview.value, props.featureKey, null, [], legacyCompute.value).on) return []
  return exceptionGroups(preview.value)
    .filter((id) => !listed.value.includes(id))
    .map((id) => ({ id, ...resolveFeature(preview.value, props.featureKey, id, [], legacyCompute.value) }))
    .filter((group) => group.reason === 'dependency' && group.dependency)
})

function addGroup(id: string) {
  if (id && !listed.value.includes(id)) listed.value = [...listed.value, id]
}

function endFor(groupId: string | null, off: FeatureKey[] | null) {
  if (off === null) return 'Not known right now.'
  const resolved = resolveFeature(preview.value, props.featureKey, groupId, off, legacyCompute.value)
  return endWords({ state: resolved.on ? 'on' : 'off', reason: resolved.reason, dependency: resolved.dependency })
}

// Opening the needed feature resets this draft, so unsaved changes ask first.
function editNeeded(key: FeatureKey) {
  if (unchanged.value) emit('edit', key)
  else switching.value = key
}

function discardAndEdit() {
  const key = switching.value
  switching.value = null
  if (key) emit('edit', key)
}

function requestClose(open: boolean) {
  if (open || unchanged.value) emit('update:open', open)
  else closing.value = true
}

function discardAndClose() {
  closing.value = false
  emit('update:open', false)
}

function apply() {
  policy.setFeature(props.featureKey, work.value)
  emit('update:open', false)
}

const REALM = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
  { value: 'forced', label: 'Off for all groups' },
]
const GROUP = [
  { value: 'realm', label: 'As the realm' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
]
</script>

<template>
  <Dialog :open="open" @update:open="requestClose">
    <DialogContent v-if="info" class="max-w-4xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><Pencil class="h-4 w-4 text-primary" /> {{ info.label }} by group and node</DialogTitle>
        <DialogDescription :class="info.description ? '' : 'sr-only'">{{ info.description ?? info.label }}</DialogDescription>
      </DialogHeader>
      <div class="space-y-4 text-sm">
        <section class="space-y-2">
          <p class="text-xs font-semibold text-muted-foreground">Realm</p>
          <div class="grid items-center gap-x-4 gap-y-1.5 md:grid-cols-[minmax(9rem,12rem)_auto_minmax(0,1fr)]">
            <span class="font-medium text-foreground">Every group</span>
            <OptionToggle :model-value="mode" :options="REALM" aria-label="Realm setting" @update:model-value="setMode" />
            <span class="text-muted-foreground">{{ !work ? `Not set. The built-in default holds: ${builtIn ? 'on' : 'off'}.` : forced ? 'Group settings do not apply.' : 'Groups without their own setting follow this.' }}</span>
          </div>
          <Notice v-if="restored && !forced && Object.keys(kept).length" tone="warning" :title="`${restored} group override${restored === 1 ? ' is' : 's are'} back in effect.`">
            <Button size="sm" variant="outline" class="mt-2" @click="clearGroups">Turn {{ mode }} for all groups</Button>
          </Notice>
          <Button v-if="work" size="sm" variant="outline" @click="useBuiltIn">Use the built-in default</Button>
        </section>

        <section class="space-y-2 border-t border-border-subtle pt-4">
          <p class="text-xs font-semibold text-muted-foreground">Groups</p>
          <p v-if="forced" class="text-xs text-muted-foreground">
            Off for all groups.
            {{ listed.length ? `${listed.length} group setting${listed.length === 1 ? '' : 's'} put aside. Choose On or Off for the realm to bring them back.` : 'Choose On or Off for the realm to set groups one by one.' }}
          </p>
          <template v-else>
            <div v-for="group in heldGroups" :key="`held-${group.id}`" class="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span class="text-foreground">{{ groupName(group.id) }}: {{ endWords({ state: 'off', reason: 'dependency', dependency: group.dependency }) }}</span>
              <Button size="sm" variant="outline" @click="editNeeded(group.dependency!)">Edit {{ nodeFeature(group.dependency!)?.label }}</Button>
            </div>
            <Notice v-if="switching" tone="warning" :title="`Discard the changes to ${info.label}?`">
              <div class="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" @click="switching = null">Keep editing</Button>
                <Button size="sm" @click="discardAndEdit">Discard and edit {{ nodeFeature(switching)?.label }}</Button>
              </div>
            </Notice>
            <p v-if="!work" class="text-xs text-muted-foreground">Setting a group sets the realm to its built-in value, {{ builtIn ? 'on' : 'off' }}.</p>
            <div v-for="id in visible" :key="id" class="grid items-center gap-x-4 gap-y-1.5 md:grid-cols-[minmax(9rem,12rem)_auto_minmax(0,1fr)]">
              <span class="truncate font-medium text-foreground">{{ groupName(id) }}</span>
              <OptionToggle :model-value="groupValue(id)" :options="GROUP" :aria-label="`Setting for ${groupName(id)}`" @update:model-value="(value: string) => setGroup(id, value)" />
              <span class="text-muted-foreground">{{ endFor(id, []) }}</span>
            </div>
            <ListPager v-if="listed.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="listed.length" />
            <Select
              v-if="addable.length"
              :model-value="''"
              :options="addable"
              placeholder="Set a group"
              aria-label="Set a group"
              class="h-8 w-64 max-w-full"
              @update:model-value="addGroup"
            />
          </template>
          <Button v-if="Object.keys(kept).length" size="sm" variant="outline" @click="clearGroups">Clear all group overrides</Button>
        </section>

        <section class="space-y-1.5 border-t border-border-subtle pt-4">
          <p class="text-xs font-semibold text-muted-foreground">Nodes</p>
          <div v-for="node in nodes" :key="node.id" class="grid items-center gap-x-4 gap-y-1 md:grid-cols-[minmax(9rem,12rem)_auto_minmax(0,1fr)]">
            <span class="truncate font-medium text-foreground">{{ node.name }}</span>
            <span class="text-foreground">{{ node.off === null ? 'Not known' : node.off.includes(featureKey) ? 'Turns it off itself' : 'As the realm' }}</span>
            <span class="text-muted-foreground">{{ endFor(null, node.off) }}</span>
          </div>
          <p class="text-xs text-muted-foreground">The own setting of a node comes from its configuration. It can only turn a feature off, and it is not set here.</p>
        </section>

        <section class="space-y-2 border-t border-border-subtle pt-4">
          <p class="text-xs font-semibold text-muted-foreground">After saving</p>
          <p class="font-medium text-foreground">{{ info.label }}: {{ realmSentence(preview, featureKey, nodes, legacyCompute) }}.</p>
          <p v-if="unchanged" class="text-xs text-muted-foreground">Nothing changed yet.</p>
          <FeatureConsequences v-else :before="current" :after="preview" :nodes="nodes" :legacy-compute="legacyCompute" :group-name="groupName" />
        </section>
      </div>
      <DialogFooter>
        <Button variant="outline" @click="requestClose(false)">Cancel</Button>
        <Button @click="apply">Apply</Button>
      </DialogFooter>
      <DiscardDraftConfirm :open="closing" @keep="closing = false" @discard="discardAndClose" />
    </DialogContent>
  </Dialog>
</template>
