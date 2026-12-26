<script setup lang="ts">
// A group's Features tab: what is in effect for the group on each node (any member reads it). A realm
// admin also sets the group's own setting here, in the same draft as Admin, Features.
import { computed, onMounted, ref, watch, type Component } from 'vue'
import { RouterLink } from 'vue-router'
import { Ellipsis, RefreshCw, Save } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Switch from '@/components/ui/Switch.vue'
import FeatureList from '@/components/settings/FeatureList.vue'
import FeaturePolicySave from '@/components/settings/FeaturePolicySave.vue'
import { useAruna } from '@/composables/useAruna'
import { reloadFeatures } from '@/composables/aruna/effectiveFeatures'
import { useFeatureNodes } from '@/composables/useFeatureNodes'
import { useFeaturePolicy } from '@/composables/useFeaturePolicy'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import type { FeaturePolicy, FeatureState } from '@/lib/api'
import { endWords, groupSentence, resolveFeature, settingOf } from '@/lib/featurePolicy'
import { FEATURE_GROUPS, FEATURE_KEEPS, featureInfo, type FeatureInfo } from '@/lib/features'

/** `revision`: the refresh in the page header asks every node again; changes not saved stay. */
const props = defineProps<{ groupId: string; groupName: string; revision?: number }>()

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
watch(() => props.revision, () => {
  for (const node of nodes.list.value) void reloadFeatures(props.groupId, node.id)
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

/** The line under the name: only what differs from the group's setting, node by node. */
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
  if (!decided) return answered.length && answered.every((cell) => cell?.reason === 'dependency') ? '' : 'Not reported'
  return decided.state === 'on' ? 'On' : 'Off'
}

/** Only a value the group set itself is marked; all others follow the realm. */
function setHere(info: FeatureInfo): boolean {
  if (admin.value) return ['on', 'off'].includes(ownValue(info, current.value) ?? '')
  return nodes.cells(info.node).some((cell) => cell?.reason === 'group')
}

function ownValue(info: FeatureInfo, policyView: FeaturePolicy | null): string | null {
  const setting = settingOf(policyView, info.node)
  if (setting?.mode === 'forced_off') return null
  const own = setting?.groups[props.groupId]
  return own === undefined ? 'realm' : own ? 'on' : 'off'
}

/** What the group has now, before a node or a needed feature takes it away. */
const realmOn = (info: FeatureInfo) => {
  const { on, reason } = resolveFeature(current.value, info.node, null, [], legacyCompute.value)
  // The line below the switch names a needed feature that is off; the switch shows the realm's own value.
  return on || reason === 'dependency'
}
const switchedOn = (info: FeatureInfo) => {
  const own = ownValue(info, current.value)
  return own === 'realm' ? realmOn(info) : own === 'on'
}
const setOwn = (info: FeatureInfo, value: 'realm' | 'on' | 'off') => policy.setGroup(info.node, props.groupId, value, !info.offByDefault)
/** A switch turned back to the realm's value leaves no setting where there was none. */
function flip(info: FeatureInfo, on: boolean) {
  setOwn(info, ownValue(info, stored.value) === 'realm' && on === realmOn(info) ? 'realm' : on ? 'on' : 'off')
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
    <Notice v-if="nodes.silent.value.length" tone="error" :title="`${nodes.silent.value.map((node) => node.name).join(', ')} did not answer.`">
      <p>Its features are not known until it does.</p>
      <Button size="sm" variant="outline" class="mt-2" @click="nodes.retry()"><RefreshCw class="h-3.5 w-3.5" /> Ask again</Button>
    </Notice>
    <Notice v-if="unreadable.length" tone="warning" :title="`${unreadable.join(', ')} cannot read the realm settings.`">
      <p>Its features are not known, except what it turns off itself.</p>
    </Notice>
    <FeaturePolicySave v-if="admin" ref="saver" :nodes="nodes.views.value" />

    <Spinner v-if="nodes.loading.value && !nodes.list.value.some((node) => node.answer)" label="Asking each node which features are on" show-label />
    <section v-else aria-label="Group features">
      <div class="surface">
        <FeatureList @open="(info) => (inspecting = info)">
          <template #state="{ info }">
            <span v-if="line(info)" class="text-status-warn">{{ line(info) }}</span>
            <span v-if="setHere(info)" class="text-muted-foreground">Set here</span>
            <span v-if="unsaved(info)" class="font-medium text-primary">Not saved</span>
            <span v-else-if="moved(info)" class="font-medium text-primary">Changes with {{ featureInfo(info.needs!)?.label }}</span>
            <RouterLink v-if="hidden(info.key)" :to="{ name: 'settings', query: { tab: 'appearance' } }" class="text-primary hover:underline">Hidden by you</RouterLink>
          </template>
          <template #control="{ info }">
            <span v-if="admin && ownValue(info, current) === null" class="whitespace-nowrap text-[13px] text-muted-foreground">Off for all groups</span>
            <Switch v-else-if="admin" :checked="switchedOn(info)" :class="line(info).startsWith('Off, needs ') ? 'opacity-50' : ''" :aria-label="`${info.label} on for ${groupName}`" @update:checked="(on: boolean) => flip(info, on)" />
            <span v-else-if="settingWord(info)" class="whitespace-nowrap text-[13px] text-muted-foreground">{{ settingWord(info) }}</span>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <Button variant="ghost" size="icon-sm" :aria-label="`More for ${info.label}`"><Ellipsis class="size-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" class="w-48 p-1.5">
                <DropdownMenuItem v-if="admin && setHere(info)" class="cursor-pointer" @click="setOwn(info, 'realm')">Use realm value</DropdownMenuItem>
                <DropdownMenuItem v-else-if="admin && ownValue(info, current) === 'realm'" class="cursor-pointer" @click="setOwn(info, switchedOn(info) ? 'on' : 'off')">Set for this group</DropdownMenuItem>
                <DropdownMenuItem class="cursor-pointer" @click="inspecting = info">Per node</DropdownMenuItem>
                <DropdownMenuItem v-if="isRealmAdmin" as-child class="cursor-pointer">
                  <RouterLink :to="{ name: 'admin', query: { tab: 'portal-features' } }">Realm setting</RouterLink>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </template>
        </FeatureList>
        <div v-if="admin" class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border-subtle px-5 py-3">
          <p v-if="pendingCount" class="min-w-0 flex-1 basis-64 type-secondary">
              {{ pendingCount }} change{{ pendingCount === 1 ? '' : 's' }} not saved. Save sends the whole realm policy, with the changes made in
              <RouterLink :to="{ name: 'admin', query: { tab: 'portal-features' } }" class="text-primary hover:underline">Admin, Features</RouterLink> too.
          </p>
          <div class="ml-auto flex items-center gap-2">
            <Button v-if="draft" size="sm" variant="outline" @click="discarding = true">Discard</Button>
            <Button size="sm" :disabled="!draft" @click="saver?.openReview()"><Save class="size-3.5" /> Save</Button>
          </div>
        </div>
      </div>
    </section>

    <Dialog :open="Boolean(inspecting)" @update:open="(open: boolean) => !open && (inspecting = null)">
      <DialogContent v-if="inspecting" class="max-w-2xl">
        <DialogHeader>
          <DialogTitle :icon="(inspecting.icon as Component)">{{ inspecting.label }} for {{ groupName }}</DialogTitle>
          <DialogDescription :class="inspecting.description ? '' : 'sr-only'">{{ inspecting.description ?? inspecting.label }}</DialogDescription>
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
      description="Discards unsaved group and realm feature changes."
      confirm-label="Discard"
      @update:open="(open: boolean) => (discarding = open)"
      @confirm="confirmDiscard"
    />
  </section>
</template>
