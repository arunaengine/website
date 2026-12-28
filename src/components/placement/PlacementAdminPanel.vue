<script setup lang="ts">
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { computed, ref, toRaw, watch, type Component } from 'vue'
import { RouterLink } from 'vue-router'
import StrategyEditor from '@/components/placement/StrategyEditor.vue'
import NodeAttributesSection from '@/components/storage/NodeAttributesSection.vue'
import GroupMark from '@/components/groups/GroupMark.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Select from '@/components/ui/Select.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useAruna } from '@/composables/useAruna'
import {
  isPlacementUnsupported,
  placementMutationErrorMessage,
  usePlacement,
} from '@/composables/usePlacement'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { apiErrorMessage, type RealmPlacementBinding, type RealmPlacementMutationRequest, type RealmPlacementStrategy } from '@/lib/api'
import {
  knownLocations as computeKnownLocations,
  locationPins,
  type RealmPlacementConfigResponse,
} from '@/lib/placement'
import { createOperationId } from '@/lib/placementPolicies'
import { spaced, truncateMiddle } from '@/lib/utils'
import { ChevronDown, FileJson2, Folder, Globe, Layers, ListTodo, MapPin, MapPinCheck, Plus, Save, ShieldCheck, Trash2, UserRound, Users } from '@lucide/vue'

// The refresh button stands in the page header, so AdminView counts its clicks in `revision`.
const props = defineProps<{ revision?: number }>()

// Realm-admin access is gated by the parent AdminView; this panel only guards
// the placement feature flag.
const { bootstrapped, currentUser, isRealmAdmin, realmInfo, myGroups, discoverableGroups } = useAruna()
const groupOptions = computed(() => [...myGroups.value, ...discoverableGroups.value].map((group) => ({ value: group.id, label: group.name })))
const groupName = (id: string) => groupOptions.value.find((option) => option.value === id)?.label ?? id
const { placementAdminEnabled, busy, getRealmPlacement, mutateRealmPlacement } = usePlacement()

const knownLocations = computed(() => computeKnownLocations(realmInfo.value?.nodes ?? []))
const ready = computed(
  () =>
    bootstrapped.value &&
    placementAdminEnabled.value &&
    Boolean(currentUser.value) &&
    isRealmAdmin.value,
)

const config = ref<RealmPlacementConfigResponse | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
const unsupported = ref(false)
const saveError = ref<string | null>(null)
const saveMessage = ref<string | null>(null)

const selectedStrategyId = ref('')
const strategyDraft = ref<RealmPlacementStrategy | null>(null)
const creatingStrategy = ref(false)

const strategyOptions = computed(() =>
  (config.value?.strategies ?? []).map((strategy) => ({
    value: strategy.strategy_id,
    label: strategy.name,
  })),
)
const storedStrategy = computed(() =>
  config.value?.strategies.find((strategy) => strategy.strategy_id === selectedStrategyId.value) ?? null,
)
const strategyDirty = computed(() => {
  if (!strategyDraft.value) return false
  if (creatingStrategy.value) return true
  return JSON.stringify(strategyDraft.value) !== JSON.stringify(storedStrategy.value)
})
const selectedIsDefault = computed(
  () => Boolean(strategyDraft.value && strategyDraft.value.strategy_id === config.value?.default_strategy_id),
)
const selectedIsJobFamily = computed(
  () =>
    Boolean(
      !creatingStrategy.value &&
        strategyDraft.value &&
        strategyDraft.value.strategy_id === config.value?.job_family_strategy_id,
    ),
)

function cloneStrategy(strategy: RealmPlacementStrategy): RealmPlacementStrategy {
  return structuredClone(toRaw(strategy))
}

function selectStrategy(strategyId: string) {
  const strategy = config.value?.strategies.find((candidate) => candidate.strategy_id === strategyId)
  if (!strategy) return
  creatingStrategy.value = false
  selectedStrategyId.value = strategyId
  strategyDraft.value = cloneStrategy(strategy)
  saveError.value = null
  saveMessage.value = null
}

watch(selectedStrategyId, (strategyId) => {
  // A rule the node's answer already chose keeps its result line.
  if (!creatingStrategy.value && strategyDraft.value?.strategy_id !== strategyId) selectStrategy(strategyId)
})

function applyConfig(next: RealmPlacementConfigResponse, preferredId?: string, keepEdits = false) {
  // A refresh or an assignment changes no rule of this form, so its edits stay, also those typed meanwhile,
  // unless the rule itself is gone.
  const editing = keepEdits && strategyDirty.value
    && (creatingStrategy.value || next.strategies.some((strategy) => strategy.strategy_id === selectedStrategyId.value))
  config.value = next
  if (editing) return
  const strategyId =
    preferredId && next.strategies.some((strategy) => strategy.strategy_id === preferredId)
      ? preferredId
      : next.default_strategy_id || next.strategies[0]?.strategy_id || ''
  if (strategyId) selectStrategy(strategyId)
  if (!bindingStrategyId.value) bindingStrategyId.value = strategyId
}

async function loadPlacement() {
  if (!ready.value) return
  loading.value = true
  loadError.value = null
  unsupported.value = false
  saveError.value = null
  saveMessage.value = null
  try {
    applyConfig(await getRealmPlacement(), selectedStrategyId.value, true)
  } catch (err) {
    config.value = null
    strategyDraft.value = null
    if (isPlacementUnsupported(err)) unsupported.value = true
    else loadError.value = apiErrorMessage(err)
  } finally {
    loading.value = false
  }
}

// Unsaved edits stay when the page is refreshed.
watch(() => props.revision, () => {
  if (!strategyDirty.value) void loadPlacement()
})

// The rule whose form is open. One with unsaved edits stays open until they are saved or reset.
const formOpen = ref(false)
const rules = computed(() => [...(creatingStrategy.value && strategyDraft.value ? [{ ...strategyDraft.value, strategy_id: '' }] : []), ...(config.value?.strategies ?? [])])
const isOpen = (rule: RealmPlacementStrategy) => formOpen.value && rule.strategy_id === (creatingStrategy.value ? '' : selectedStrategyId.value)
function toggleRule(strategyId: string) {
  const same = !creatingStrategy.value && strategyId === selectedStrategyId.value
  if (strategyDirty.value) {
    if (!same) saveError.value = 'Save or reset this rule first.'
    return
  }
  formOpen.value = same ? !formOpen.value : true
  if (!same) selectedStrategyId.value = strategyId
}
function ruleSummary(rule: RealmPlacementStrategy): string {
  const pins = locationPins(rule.affinity)
  return spaced([
    rule.replica_count === null ? 'All eligible nodes' : `${rule.replica_count} ${rule.replica_count === 1 ? 'copy' : 'copies'} per record`,
    rule.distinct_locations && 'Different locations',
    pins.length > 0 && `Pinned: ${pins.join(', ')}`,
  ].map((part) => part && part.replaceAll(' ', '\u00a0')))
}

/** Another choice would drop the open form, so its edits are saved or reset first. */
function keepsEdits(): boolean {
  if (strategyDirty.value) saveError.value = 'Save or reset this rule first.'
  return strategyDirty.value
}

function createStrategy() {
  if (keepsEdits()) return
  formOpen.value = true
  creatingStrategy.value = true
  selectedStrategyId.value = ''
  strategyDraft.value = {
    strategy_id: createOperationId(),
    name: 'New rule',
    replica_count: 3,
    distinct_locations: true,
    affinity: [],
    shard_count: 64,
  }
  saveError.value = null
  saveMessage.value = null
}

function resetStrategy() {
  if (creatingStrategy.value && config.value) {
    creatingStrategy.value = false
    formOpen.value = false
    applyConfig(config.value)
  }
  else if (storedStrategy.value) strategyDraft.value = cloneStrategy(storedStrategy.value)
  saveError.value = null
  saveMessage.value = null
}

async function saveStrategy() {
  if (!strategyDraft.value || !strategyDirty.value || busy.value) return
  saveError.value = null
  saveMessage.value = null
  const strategy = cloneStrategy(strategyDraft.value)
  if (!strategy.strategy_id.trim()) {
    saveError.value = 'A new rule needs an id.'
    return
  }
  try {
    const next = await mutateRealmPlacement({ mutation: 'upsert_strategy', strategy })
    creatingStrategy.value = false
    applyConfig(next, strategy.strategy_id)
    saveMessage.value = 'Record placement rule saved.'
  } catch (err) {
    saveError.value = placementMutationErrorMessage(err)
  }
}

// Aruna takes a rule only after its record binding exists. Sending that again changes nothing.
async function assignRule(strategyId: string, mutation: RealmPlacementMutationRequest) {
  await mutateRealmPlacement({ mutation: 'provision_metadata_binding', strategy_id: strategyId })
  return mutateRealmPlacement(mutation)
}

async function setDefaultStrategy() {
  const strategyId = strategyDraft.value?.strategy_id
  if (!strategyId || strategyDirty.value || busy.value) return
  saveError.value = null
  saveMessage.value = null
  try {
    applyConfig(
      await assignRule(strategyId, { mutation: 'set_default_strategy', strategy_id: strategyId }),
      strategyId,
    )
    saveMessage.value = 'This rule is now the realm default.'
  } catch (err) {
    saveError.value = placementMutationErrorMessage(err)
  }
}

async function removeStrategy() {
  const strategyId = strategyDraft.value?.strategy_id
  if (!strategyId || creatingStrategy.value || selectedIsJobFamily.value || strategyDirty.value || busy.value) return
  saveError.value = null
  saveMessage.value = null
  try {
    applyConfig(await mutateRealmPlacement({ mutation: 'remove_strategy', strategy_id: strategyId }))
    saveMessage.value = 'Record placement rule removed.'
  } catch (err) {
    saveError.value = placementMutationErrorMessage(err)
  }
}

// The foot offers only what is possible now: an unsaved rule is saved or reset first.
const settled = computed(() => Boolean(strategyDraft.value) && !creatingStrategy.value && !strategyDirty.value && !busy.value)
const canSetDefault = computed(() => settled.value && !selectedIsDefault.value)
const canRemove = computed(() => settled.value && !selectedIsJobFamily.value)
const removing = ref(false)
async function confirmRemove() {
  await removeStrategy()
  removing.value = false
}

const groupBindings = computed(() =>
  (config.value?.bindings ?? []).filter(
    (binding): binding is RealmPlacementBinding & { scope: { kind: 'group'; group_id: string } } =>
      binding.scope.kind === 'group',
  ),
)
const CLASSES: Record<string, { name: string; icon: Component }> = {
  admin: { name: 'Realm settings', icon: ShieldCheck },
  group: { name: 'Group records', icon: Users },
  user: { name: 'User records', icon: UserRound },
  metadata: { name: 'Dataset records', icon: FileJson2 },
  metadata_registry: { name: 'Dataset registry', icon: FileJson2 },
  job_control: { name: 'System jobs', icon: ListTodo },
  placement_policy: { name: 'Placement policies', icon: MapPinCheck },
}
const { displayName } = useRealmNodes()
const ruleName = (id: string) => config.value?.strategies.find((strategy) => strategy.strategy_id === id)?.name || id
const nodeNames = (ids: string[]) => ids.map((id) => displayName(id)).join(', ')
// What the API sets beside the group rules: listed here, not edited.
interface OtherRule { key: string; icon: Component; name: string; detail?: string; rule?: string }
const otherRules = computed<OtherRule[]>(() => {
  const scopes = (config.value?.bindings ?? []).flatMap(({ scope, strategy_id }): OtherRule[] => {
    const rule = ruleName(strategy_id)
    if (scope.kind === 'class') return [{ key: scope.document_class, rule, ...(CLASSES[scope.document_class] ?? { name: scope.document_class, icon: FileJson2 }) }]
    if (scope.kind === 'metadata_path_prefix') return [{ key: `path ${scope.prefix}`, rule, name: `Datasets in ${scope.prefix}`, icon: Folder }]
    return scope.kind === 'realm' ? [{ key: 'realm', rule, name: 'Whole realm', icon: Globe }] : []
  })
  const pins = (config.value?.overrides ?? []).map((entry) => ({
    key: `record ${entry.subject}`,
    icon: MapPin,
    name: `Record ${truncateMiddle(entry.subject)}`,
    detail: spaced([
      entry.pinned.length > 0 && `Pinned: ${nodeNames(entry.pinned)}`,
      entry.excluded.length > 0 && `Excluded: ${nodeNames(entry.excluded)}`,
    ]),
    rule: entry.strategy_id ? ruleName(entry.strategy_id) : undefined,
  }))
  return [...scopes, ...pins]
})
const bindingGroupId = ref('')
const bindingStrategyId = ref('')
const bindingError = ref<string | null>(null)

async function saveGroupBinding() {
  const groupId = bindingGroupId.value.trim()
  if (!groupId || !bindingStrategyId.value || busy.value) return
  bindingError.value = null
  try {
    applyConfig(
      await assignRule(bindingStrategyId.value, {
        mutation: 'set_binding',
        binding: {
          scope: { kind: 'group', group_id: groupId },
          strategy_id: bindingStrategyId.value,
        },
      }),
      selectedStrategyId.value,
      true,
    )
    bindingGroupId.value = ''
  } catch (err) {
    bindingError.value = placementMutationErrorMessage(err)
  }
}

async function removeGroupBinding(binding: RealmPlacementBinding) {
  if (binding.scope.kind !== 'group' || busy.value) return
  bindingError.value = null
  try {
    applyConfig(
      await mutateRealmPlacement({ mutation: 'remove_binding', scope: binding.scope }),
      selectedStrategyId.value,
      true,
    )
  } catch (err) {
    bindingError.value = placementMutationErrorMessage(err)
  }
}

let loaded = false
watch(
  ready,
  (isReady) => {
    if (isReady && !loaded) {
      loaded = true
      void loadPlacement()
    }
  },
  { immediate: true },
)
</script>

<template>
  <div>
    <div v-if="!bootstrapped" class="w-full page-x space-y-3 py-6">
      <Skeleton class="h-24" />
      <Skeleton class="h-40" />
    </div>

    <div v-else-if="!placementAdminEnabled" class="w-full page-x py-6">
      <section class="surface mx-auto max-w-xl p-8">
        <EmptyState
          title="Record placement is not enabled on this portal"
          description="Set features.placementAdmin in portal-config.json for a backend that serves the realm placement API."
        >
          <template #icon><Layers class="h-8 w-8" /></template>
        </EmptyState>
      </section>
    </div>

    <div v-else class="w-full space-y-8 page-x py-6">
      <section id="strategies" class="scroll-mt-24">
        <SectionHeading title="Placement rules" :icon="MapPinCheck" :level="3" info="Where dataset records and system jobs are kept. The data itself follows Data placement.">
          <template v-if="config" #actions>
            <Button size="sm" :disabled="busy" @click="createStrategy"><Plus class="h-3.5 w-3.5" /> New rule</Button>
          </template>
        </SectionHeading>
        <div v-if="loading && !config" class="surface space-y-4 p-5">
          <Skeleton class="h-8" />
          <Skeleton class="h-32" />
        </div>
        <EmptyState v-else-if="unsupported" compact :icon="MapPinCheck" title="This node does not serve record placement" />
        <ErrorPanel v-else-if="loadError" :message="loadError" @retry="loadPlacement" />
        <!-- Each rule is a row with what it does now; its form opens below it. -->
        <ul v-else-if="config" class="surface divide-y divide-border-subtle">
          <li v-for="rule in rules" :key="rule.strategy_id">
            <div v-if="creatingStrategy && !rule.strategy_id" class="flex items-center gap-3 px-5 py-3">
              <IconTile :icon="MapPinCheck" size="sm" />
              <Input v-model="strategyDraft!.strategy_id" class="max-w-sm font-mono" placeholder="Rule ID" aria-label="Rule ID" :disabled="busy" />
            </div>
            <button v-else type="button" class="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" :aria-expanded="isOpen(rule)" @click="toggleRule(rule.strategy_id)">
              <IconTile :icon="MapPinCheck" size="sm" />
              <span class="min-w-0 flex-1">
                <span class="flex flex-wrap items-center gap-x-3"><span class="break-all font-mono text-[13px] leading-5 font-medium text-foreground">{{ rule.name }}</span>
                  <span v-if="rule.strategy_id === config.default_strategy_id" class="whitespace-nowrap type-secondary">Realm default</span>
                  <span v-if="rule.strategy_id === config.job_family_strategy_id" class="whitespace-nowrap type-secondary">Run family</span>
                </span>
                <span class="block type-secondary">{{ ruleSummary(rule) }}</span>
              </span>
              <ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform" :class="isOpen(rule) ? 'rotate-180' : ''" aria-hidden="true" />
            </button>

            <div v-if="strategyDraft && rule.strategy_id === (creatingStrategy ? '' : selectedStrategyId)" class="border-t border-border-subtle" :class="isOpen(rule) ? '' : 'hidden'">
              <p v-if="selectedIsJobFamily" class="border-b border-border-subtle px-5 py-3 type-secondary">
                Places run family records. It cannot be removed, and its shard count is frozen.
              </p>
              <StrategyEditor
                v-model="strategyDraft"
                :known-locations="knownLocations"
                :disabled="busy"
                :shard-count-locked="selectedIsJobFamily"
              />
              <div class="flex flex-wrap items-center gap-2 border-t border-border-subtle px-5 py-3">
                <Button v-if="canRemove" variant="ghost" size="sm" class="-ml-3 text-destructive hover:text-destructive" @click="removing = true"><Trash2 class="size-3.5" /> Remove rule</Button>
                <Button v-if="canSetDefault" variant="outline" size="sm" @click="setDefaultStrategy">Set as realm default</Button>
                <p class="ml-auto min-w-0 text-[13px] leading-[18px] empty:hidden" :class="saveError ? 'text-destructive' : 'text-status-ok'" role="status">{{ saveError ?? saveMessage }}</p>
                <Button v-if="strategyDirty || creatingStrategy" variant="outline" size="sm" :disabled="busy" @click="resetStrategy">{{ creatingStrategy ? 'Cancel' : 'Reset' }}</Button>
                <Button size="sm" :disabled="!strategyDirty || busy" @click="saveStrategy"><Save class="h-3.5 w-3.5" /> Save</Button>
              </div>
            </div>
          </li>
        </ul>
      </section>

      <section id="group-bindings" class="scroll-mt-24">
        <SectionHeading title="Assigned rules" :icon="Users" :level="3" info="What has no rule of its own follows the realm default." />
        <div class="surface divide-y divide-border-subtle">
          <div class="space-y-3 px-5 py-4">
            <div class="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
              <label class="min-w-0"><span class="mb-1 block text-xs font-medium text-foreground">Group</span><SearchableSelect v-model="bindingGroupId" :options="groupOptions" placeholder="Select group" aria-label="Group" :disabled="busy || !config" /></label>
              <label class="min-w-0"><span class="mb-1 block text-xs font-medium text-foreground">Rule</span><Select v-model="bindingStrategyId" :options="strategyOptions" aria-label="Rule of the group" :disabled="busy || !config" /></label>
              <Button class="max-sm:w-fit" :disabled="busy || !bindingGroupId.trim() || !bindingStrategyId" @click="saveGroupBinding">Assign</Button>
            </div>
            <p v-if="bindingError" class="text-xs text-destructive">{{ bindingError }}</p>
          </div>
          <EmptyState v-if="config && !groupBindings.length && !otherRules.length" compact bare :icon="Users" title="No assigned rules" />
          <div v-for="binding in groupBindings" :key="binding.scope.group_id" class="flex items-center gap-3 px-5 py-3">
            <GroupMark :id="binding.scope.group_id" :name="groupName(binding.scope.group_id)" size="sm" />
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium text-foreground" :title="binding.scope.group_id">{{ groupName(binding.scope.group_id) }}</div>
              <div class="break-all type-secondary">Rule: <span class="font-mono text-xs">{{ ruleName(binding.strategy_id) }}</span></div>
            </div>
            <Button variant="outline" size="sm" :disabled="busy" @click="removeGroupBinding(binding)">Remove</Button>
          </div>
          <div v-for="other in otherRules" :key="other.key" class="flex items-center gap-3 px-5 py-3" data-other-rule>
            <IconTile :icon="other.icon" size="sm" />
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{{ other.name }}</div>
              <div class="flex flex-wrap gap-x-4 type-secondary [overflow-wrap:anywhere]"><span v-if="other.detail">{{ other.detail }}</span><span v-if="other.rule">Rule: <span class="font-mono text-xs">{{ other.rule }}</span></span></div>
            </div>
          </div>
        </div>
      </section>

      <!-- What the rules match on comes after them. -->
      <NodeAttributesSection>
        <template #actions>
          <Button variant="outline" size="sm" as-child>
            <RouterLink :to="{ name: 'status' }"><MapPin class="h-3.5 w-3.5" /> Node locations</RouterLink>
          </Button>
        </template>
      </NodeAttributesSection>
    </div>

    <ConfirmDialog
      :open="removing"
      title="Remove rule"
      :description="`${strategyDraft?.name || strategyDraft?.strategy_id || 'The rule'} is removed from the realm.`"
      confirm-label="Remove rule"
      :busy="busy"
      @update:open="(open: boolean) => { if (!open && !busy) removing = false }"
      @confirm="confirmRemove"
    />
  </div>
</template>
