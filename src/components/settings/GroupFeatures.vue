<script setup lang="ts">
// A group's Features tab: what is in effect for the group on each node (any member reads it). A realm
// admin also sets the group's own setting here, in the same draft as Admin, Features.
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { RefreshCw, Save, Server, SlidersHorizontal, Trash2 } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import FeaturePolicySave from '@/components/settings/FeaturePolicySave.vue'
import { useAruna } from '@/composables/useAruna'
import { useFeatureNodes } from '@/composables/useFeatureNodes'
import { useFeaturePolicy } from '@/composables/useFeaturePolicy'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import type { FeaturePolicy, FeatureState } from '@/lib/api'
import { endWords, groupSentence, resolveFeature, settingOf, switchOn } from '@/lib/featurePolicy'
import { FEATURE_GROUPS, FEATURE_KEEPS, featureInfo, type FeatureInfo } from '@/lib/features'

const props = defineProps<{ groupId: string; groupName: string }>()

const { isRealmAdmin } = useAruna()
const policy = useFeaturePolicy()
const { stored, current, draft, changed, legacyCompute, read } = policy
const nodes = useFeatureNodes(() => props.groupId)
const { hidden, olderMap } = usePortalFeatures()
const saver = ref<InstanceType<typeof FeaturePolicySave> | null>(null)
const inspecting = ref<FeatureInfo | null>(null)
const discarding = ref(false)

onMounted(() => {
  if (isRealmAdmin.value && !draft.value) void policy.load()
})

// The node's policy route needs the realm admin path; everyone else reads the answers of the nodes.
const admin = computed(() => isRealmAdmin.value && read.value === 'ready')

/** Each node's state for this group; for a realm admin as it will be once the draft is saved. */
function cellsOf(info: FeatureInfo, policyView: FeaturePolicy | null): (FeatureState | null)[] {
  if (!admin.value) return nodes.cells(info.node)
  return nodes.views.value.map((node) => {
    if (node.off === null) return null
    const resolved = resolveFeature(policyView, info.node, props.groupId, node.off, legacyCompute.value)
    return { state: resolved.on ? 'on' : 'off', reason: resolved.reason, dependency: resolved.dependency }
  })
}

/** The line under the description: only what differs from the group's setting, node by node. */
function line(info: FeatureInfo, policyView: FeaturePolicy | null = current.value): string {
  const cells = cellsOf(info, policyView)
  const names = nodes.list.value.map((node) => node.name)
  const known = cells.filter((cell): cell is FeatureState => Boolean(cell) && cell!.state !== 'unknown')
  const parts: string[] = []
  const needs = known.find((cell) => cell.reason === 'dependency')
  // Once the group's or realm's setting turns it off, a node that also turns it off adds nothing.
  const settingOff = known.some((cell) => cell.state === 'off' && ['group', 'realm', 'default'].includes(cell.reason))
  if (needs && known.every((cell) => cell.reason === 'dependency')) parts.push(`Off, needs ${featureInfo(nodeKey(needs.dependency))?.label}`)
  else if (!settingOff) {
    const off = cells.flatMap((cell, index) => (cell?.reason === 'node' || (cell?.reason === 'dependency' && known.some((other) => other.state === 'on')) ? [names[index]] : []))
    if (off.length) parts.push(`Off on ${off.join(', ')}`)
  }
  // While the policy sets nothing for it, an older portal switch still hides it from members.
  const silent = admin.value ? !settingOf(policyView, info.node) : known.some((cell) => cell.reason === 'default')
  if (info.key !== 'compute' && olderMap.value?.[info.key] === false && silent) parts.push('Hidden from members by an older portal switch')
  // Nodes that did not answer or cannot read the realm settings are named once, above the list.
  return parts.join('. ')
}

function nodeKey(key?: string) {
  return FEATURE_GROUPS.flatMap((group) => group.features).find((info) => info.node === key)?.key ?? 'compute'
}

/** The group's own setting as a word, from the policy or from the layer the nodes name. */
function settingWord(info: FeatureInfo): string {
  if (admin.value) return ''
  const decided = nodes.cells(info.node).find((cell) => cell && ['group', 'realm', 'default'].includes(cell.reason))
  const answered = nodes.cells(info.node).filter((cell) => cell && cell.state !== 'unknown')
  if (!decided) return answered.length && answered.every((cell) => cell?.reason === 'dependency') ? '' : 'Not known'
  return decided.reason === 'group' ? (decided.state === 'on' ? 'On' : 'Off') : `As the realm (${decided.state})`
}

function ownValue(info: FeatureInfo, policyView: FeaturePolicy | null): string | null {
  const setting = settingOf(policyView, info.node)
  if (setting?.mode === 'forced_off') return null
  const own = setting?.groups[props.groupId]
  return own === undefined ? 'realm' : own ? 'on' : 'off'
}

function choices(info: FeatureInfo) {
  const realm = switchOn(current.value, info.node, legacyCompute.value) ? 'on' : 'off'
  return [
    { value: 'realm', label: `As the realm (${realm})` },
    { value: 'on', label: 'On' },
    { value: 'off', label: 'Off' },
  ]
}

function unsaved(info: FeatureInfo) {
  const top = (view: FeaturePolicy | null) => {
    const setting = settingOf(view, info.node)
    return setting?.mode === 'scoped' ? `scoped ${setting.default}` : (setting?.mode ?? 'unset')
  }
  const own = ownValue(info, current.value)
  return admin.value && (own !== ownValue(info, stored.value) || (own === 'realm' && top(current.value) !== top(stored.value)))
}

function moved(info: FeatureInfo) {
  return admin.value && Boolean(info.needs) && !unsaved(info) && line(info) !== line(info, stored.value)
}

const inspected = computed(() => (inspecting.value ? nodes.cells(inspecting.value.node) : []))
// While a realm admin's draft changes it: what holds for the group once the draft is saved.
const afterSaving = computed(() => {
  if (!inspecting.value || !admin.value || !draft.value) return ''
  const after = groupSentence(cellsOf(inspecting.value, current.value))
  return after === groupSentence(cellsOf(inspecting.value, stored.value)) ? '' : after
})
// A setting of the realm or the group decides somewhere: name who can change it.
const decidedByPolicy = computed(() => inspected.value.some((cell) => cell?.state === 'off' && ['realm', 'group', 'default', 'dependency'].includes(cell.reason)))
const pendingCount = computed(() => changed.value.length)
const unreadable = computed(() => nodes.list.value.filter((node) => Object.values(node.answer?.features ?? {}).some((state) => state.state === 'unknown')).map((node) => node.name))

function confirmDiscard() {
  policy.discard()
  discarding.value = false
}
</script>

<template>
  <section class="space-y-4">
    <p class="text-xs text-muted-foreground">The realm sets the default, a group setting wins over it, and a node can turn a feature off for itself.</p>
    <Notice v-if="nodes.silent.value.length" tone="error" :title="`${nodes.silent.value.map((node) => node.name).join(', ')} did not answer.`">
      <p>Its features are not known until it does.</p>
      <Button size="sm" variant="outline" class="mt-2" @click="nodes.retry()"><RefreshCw class="h-3.5 w-3.5" /> Ask again</Button>
    </Notice>
    <Notice v-if="unreadable.length" tone="warning" :title="`${unreadable.join(', ')} cannot read the realm settings.`">
      <p>Its features are not known, except what it turns off itself.</p>
    </Notice>
    <template v-if="admin">
      <FeaturePolicySave ref="saver" :nodes="nodes.views.value" />
      <Notice v-if="pendingCount" :title="`${pendingCount} change${pendingCount === 1 ? '' : 's'} not saved.`">
        Save sends the whole realm policy, with the changes made in
        <RouterLink :to="{ name: 'admin', query: { tab: 'portal-features' } }" class="text-primary hover:underline">Admin, Features</RouterLink> too.
      </Notice>
    </template>

    <Spinner v-if="nodes.loading.value && !nodes.list.value.some((node) => node.answer)" label="Asking each node which features are on" show-label />
    <section v-else aria-labelledby="group-features-heading">
      <SectionHeading id="group-features-heading" title="Features" :icon="SlidersHorizontal" :level="3">
        <template v-if="admin" #actions>
          <Button v-if="draft" size="sm" variant="outline" @click="discarding = true"><Trash2 class="size-3.5" /> Discard</Button>
          <Button size="sm" :disabled="!draft" @click="saver?.openReview()"><Save class="size-3.5" /> Save</Button>
        </template>
      </SectionHeading>
      <div class="surface">
        <div class="grid gap-x-8 gap-y-5 p-5 lg:grid-cols-2">
          <div v-for="group in FEATURE_GROUPS" :key="group.label">
            <h4 class="text-xs font-semibold text-muted-foreground">{{ group.label }}</h4>
            <ul class="mt-1 divide-y divide-border-subtle">
              <!-- On a narrow screen the controls move below the text instead of past the right edge. -->
              <li v-for="info in group.features" :key="info.key" class="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
                <component :is="info.icon" class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div class="min-w-0 flex-1 basis-48">
                  <button type="button" class="text-left text-sm font-medium text-foreground hover:underline" @click="inspecting = info">{{ info.label }}</button>
                  <div class="text-xs text-muted-foreground">{{ info.description }}</div>
                  <div v-if="line(info)" class="mt-0.5 text-xs text-foreground">{{ line(info) }}</div>
                  <div v-if="unsaved(info)" class="text-xs font-medium text-primary">Not saved</div>
                  <div v-else-if="moved(info)" class="text-xs font-medium text-primary">Changes with {{ featureInfo(info.needs!)?.label }}</div>
                  <RouterLink v-if="hidden(info.key)" :to="{ name: 'settings', query: { tab: 'appearance' } }" class="text-xs text-primary hover:underline">Hidden by you</RouterLink>
                </div>
                <div class="ml-auto flex shrink-0 items-center gap-4">
                <template v-if="admin">
                  <span v-if="ownValue(info, current) === null" class="whitespace-nowrap text-xs text-muted-foreground">Off for all groups</span>
                  <Select
                    v-else
                    :model-value="ownValue(info, current)!"
                    :options="choices(info)"
                    :aria-label="`Setting of ${groupName} for ${info.label}`"
                    class="h-8 w-44 shrink-0 text-xs"
                    @update:model-value="(value: string) => policy.setGroup(info.node, groupId, value as 'realm' | 'on' | 'off', !info.offByDefault)"
                  />
                </template>
                <span v-else-if="settingWord(info)" class="whitespace-nowrap text-xs text-muted-foreground">{{ settingWord(info) }}</span>
                <IconButton :label="`Each node for ${info.label}`" @click="inspecting = info"><Server class="size-4" /></IconButton>
                </div>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>

    <Dialog :open="Boolean(inspecting)" @update:open="(open: boolean) => !open && (inspecting = null)">
      <DialogContent v-if="inspecting" class="max-w-2xl">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2"><component :is="inspecting.icon" class="h-4 w-4 text-primary" /> {{ inspecting.label }} for {{ groupName }}</DialogTitle>
          <DialogDescription>{{ inspecting.description }}</DialogDescription>
        </DialogHeader>
        <div class="space-y-4 text-sm">
          <div>
            <p class="text-xs font-semibold text-muted-foreground">In effect for {{ groupName }}</p>
            <p class="mt-1 font-medium text-foreground">{{ groupSentence(inspected) }}.</p>
            <p v-if="afterSaving" class="text-xs text-muted-foreground">After saving: {{ afterSaving }}.</p>
          </div>
          <div class="border-t border-border-subtle pt-3">
            <p class="text-xs font-semibold text-muted-foreground">Each node</p>
            <div v-for="(node, index) in nodes.list.value" :key="node.id" class="grid gap-x-4 gap-y-0.5 py-1.5 md:grid-cols-[minmax(9rem,12rem)_minmax(0,1fr)]">
              <span class="font-medium text-foreground">{{ node.name }}</span>
              <span class="text-muted-foreground">{{ endWords(inspected[index] ?? null) }}</span>
            </div>
          </div>
          <Notice v-if="inspected.some((cell) => cell?.state === 'off')">
            <b class="font-medium">When off, it stops:</b> {{ inspecting.stops }}. <template v-if="inspecting.note">{{ inspecting.note }} </template>{{ FEATURE_KEEPS.join(' ') }}
          </Notice>
          <p v-if="decidedByPolicy && isRealmAdmin" class="text-xs">
            <RouterLink :to="{ name: 'admin', query: { tab: 'portal-features' } }" class="text-primary hover:underline">Change in Admin, Features</RouterLink>
          </p>
          <p v-else-if="decidedByPolicy" class="text-xs text-muted-foreground">A realm admin decides the realm and group settings.</p>
        </div>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="discarding"
      title="Discard the changes"
      description="The realm policy stays as it is stored. This also discards the changes made in Admin, Features."
      confirm-label="Discard"
      @update:open="(open: boolean) => (discarding = open)"
      @confirm="confirmDiscard"
    />
  </section>
</template>
