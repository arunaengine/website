<script setup lang="ts">
import Button from '@/components/ui/Button.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import SectionBar from '@/components/settings/SectionBar.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import IconTile from '@/components/ui/IconTile.vue'
import SectionRow from '@/components/settings/SectionRow.vue'
import SettingsFold from '@/components/settings/SettingsFold.vue'
import PolicyRow from '@/components/policies/PolicyRow.vue'
import PolicyDryRun from '@/components/policies/PolicyDryRun.vue'
import { computed, ref, toRaw, watch } from 'vue'
import { Braces, ChevronDown, FlaskConical, Gavel, Plus, Save, Toolbox } from '@lucide/vue'
import { ApiError, apiErrorMessage } from '@/lib/api'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { isPoliciesUnsupported, isStaleWrite, usePolicies } from '@/composables/usePolicies'
import { useRefresh } from '@/composables/useRefresh'
import {
  MAX_POLICIES_PER_SCOPE,
  POLICY_VARIABLES,
  emptyPolicy,
  policyProblems,
  reapplyEdits,
  type Policy,
} from '@/lib/policies'

/** `revision`: the page header reloads this section, which then shows no reload button of its own. */
const props = defineProps<{ scope: 'realm' | 'group'; groupId?: string; canAdmin: boolean; revision?: number }>()

// The page reads what holds together with this set again.
const emit = defineEmits<{ (e: 'read'): void }>()

const { getRealmPolicies, getGroupPolicies, setRealmPolicies, setGroupPolicies, saving } =
  usePolicies()
const { writesDisabled } = useConnectivity()

const stored = ref<Policy[]>([])
const draft = ref<Policy[]>([])
const setHash = ref('')
const loading = ref(false)
const loadError = ref<string | null>(null)
const saveError = ref<string | null>(null)
const staleWrite = ref(false)
const hidden = ref(false)
const unsupported = ref(false)
// Rows added in this session open expanded; loaded ones start collapsed.
const openIds = ref<string[]>([])

const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(stored.value))
const incomplete = computed(() => draft.value.some((policy) => policyProblems(policy).length > 0))
const atCap = computed(() => draft.value.length >= MAX_POLICIES_PER_SCOPE)
// Without a policy, a change or a message the section is one row.
const bare = computed(() => !draft.value.length && !dirty.value && !saving.value && !saveError.value && !staleWrite.value)
const heading = computed(() => (props.scope === 'realm' ? 'Realm policies' : 'Group policies'))
const canSave = computed(
  () => props.canAdmin && dirty.value && !incomplete.value && !saving.value && !writesDisabled.value,
)

// Rows are reordered and removed by index, so a stable key must not be the
// index; drafts without a server id get a local one that never reaches the API.
const localIds = new WeakMap<Policy, string>()
let nextLocalId = 0
function rowKey(policy: Policy): string {
  if (policy.policy_id) return policy.policy_id
  const raw = toRaw(policy)
  let id = localIds.get(raw)
  if (!id) {
    id = `draft-${nextLocalId++}`
    localIds.set(raw, id)
  }
  return id
}

let loadSeq = 0
// True when this read's answer is the one in place.
async function load(): Promise<boolean> {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = null
  saveError.value = null
  staleWrite.value = false
  hidden.value = false
  unsupported.value = false
  try {
    const response =
      props.scope === 'group' && props.groupId
        ? await getGroupPolicies(props.groupId)
        : await getRealmPolicies()
    if (seq !== loadSeq) return false
    stored.value = response.policies
    draft.value = response.policies.map((policy) => ({ ...policy }))
    setHash.value = response.set_hash
    openIds.value = []
    return true
  } catch (err) {
    if (seq !== loadSeq) return false
    if (isPoliciesUnsupported(err)) unsupported.value = true
    else if (err instanceof ApiError && (err.status === 401 || err.status === 403)) hidden.value = true
    else loadError.value = apiErrorMessage(err)
    return false
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

const { busy: reloadBusy, refresh: onReload } = useRefresh(async () => {
  emit('read')
  await load()
})
const spinning = computed(() => reloadBusy.value || loading.value)

watch(() => [props.scope, props.groupId], () => void load(), { immediate: true })
// Unsaved edits stay when the page is refreshed.
watch(() => props.revision, () => {
  if (!dirty.value) void load()
})

function addPolicy() {
  const policy = emptyPolicy()
  draft.value = [...draft.value, policy]
  openIds.value = [...openIds.value, rowKey(policy)]
}

function updatePolicy(index: number, policy: Policy) {
  const next = [...draft.value]
  const previous = next[index]
  const id = localIds.get(toRaw(previous))
  if (id) localIds.set(toRaw(policy), id)
  next[index] = policy
  draft.value = next
}

function removePolicy(index: number) {
  draft.value = draft.value.filter((_, i) => i !== index)
}

function revert() {
  draft.value = stored.value.map((policy) => ({ ...policy }))
  saveError.value = null
  staleWrite.value = false
}

// After a stale write: reads the newer set and keeps this draft's edits on top of it.
async function reloadKeepingEdits() {
  const base = stored.value
  const edits = draft.value
  const open = openIds.value
  if (!(await load())) return
  draft.value = reapplyEdits(stored.value, base, edits)
  openIds.value = open
}

// An answer that lands after another scope, group or read took over is dropped.
async function save() {
  const seq = loadSeq
  const { scope, groupId } = props
  const current = () => seq === loadSeq && scope === props.scope && groupId === props.groupId
  saveError.value = null
  staleWrite.value = false
  try {
    const response =
      scope === 'group' && groupId
        ? await setGroupPolicies(groupId, draft.value, setHash.value)
        : await setRealmPolicies(draft.value, setHash.value)
    if (!current()) return
    stored.value = response.policies
    draft.value = response.policies.map((policy) => ({ ...policy }))
    setHash.value = response.set_hash
    emit('read')
  } catch (err) {
    if (!current()) return
    // A 409 means the stored set moved under us; Reload reads the newer set and
    // keeps the draft's edits on top of it.
    if (isStaleWrite(err)) staleWrite.value = true
    else saveError.value = apiErrorMessage(err)
  }
}

// Policies stored as off wait in a fold of their own; one switched now moves there after Save.
const storedOff = computed(() => new Set(stored.value.filter((policy) => !policy.enabled).map((policy) => policy.policy_id)))
const lists = computed(() => {
  const all = draft.value.map((policy, index) => ({ policy, index }))
  const off = all.filter(({ policy }) => policy.policy_id && storedOff.value.has(policy.policy_id))
  return { on: all.filter((entry) => !off.includes(entry)), off }
})
</script>

<template>
  <section v-if="!hidden" aria-label="Request policies">
    <p v-if="atCap" class="mb-3 text-[13px] text-status-warn">
      This scope holds the maximum of {{ MAX_POLICIES_PER_SCOPE }} policies.
    </p>

    <EmptyState v-if="unsupported" :icon="Gavel" title="This node does not serve request policies" />
    <div v-else-if="loading && !draft.length" class="space-y-2">
      <Skeleton v-for="n in 3" :key="n" class="h-14 w-full" />
    </div>
    <ErrorPanel v-else-if="loadError" :message="loadError" @retry="load" />

    <template v-else>
    <SectionRow v-if="bare" :title="heading" :icon="Gavel">
      <template v-if="scope === 'realm' && canAdmin && !atCap" #actions><Button size="sm" @click="addPolicy"><Plus class="h-3.5 w-3.5" /> New policy</Button></template>
    </SectionRow>
    <SectionHeading v-else :title="heading" :icon="Gavel" :level="3" :count="draft.length ? `${lists.on.length} active` : 'None'">
      <template v-if="scope === 'realm' && canAdmin && !atCap" #actions><Button size="sm" @click="addPolicy"><Plus class="h-3.5 w-3.5" /> New policy</Button></template>
    </SectionHeading>
    <!-- The group page has its actions in the row of tabs. -->
    <SectionBar v-if="scope === 'group'" name="request policies">
      <template #actions>
        <RefreshButton :busy="spinning" sr-label="Reload the policies" @click="onReload" />
        <Button v-if="canAdmin && !atCap" size="sm" @click="addPolicy"><Plus class="h-3.5 w-3.5" /> New policy</Button>
      </template>
    </SectionBar>
    <div v-if="!bare" class="surface overflow-hidden">
      <template v-for="group in (['on', 'off'] as const)" :key="group">
        <component :is="group === 'off' ? 'details' : 'div'" v-if="lists[group].length" class="group/off border-border-subtle [*+&]:border-t">
          <summary v-if="group === 'off'" class="flex cursor-pointer list-none items-center gap-3 px-5 py-3 text-sm font-medium text-foreground hover:bg-muted/40">
            <IconTile :icon="Gavel" tone="muted" size="sm" /><span class="flex-1">{{ lists.off.length }} inactive</span><ChevronDown class="size-4 text-muted-foreground transition-transform group-open/off:rotate-180" aria-hidden="true" />
          </summary>
          <div class="divide-y divide-border-subtle" :class="group === 'off' ? 'border-t border-border-subtle' : ''">
            <PolicyRow
              v-for="{ policy, index } in lists[group]"
              :key="rowKey(policy)"
              :policy="policy"
              :can-admin="canAdmin"
              :start-open="openIds.includes(rowKey(policy))"
              @update="updatePolicy(index, $event)"
              @remove="removePolicy(index)"
            />
          </div>
        </component>
      </template>

      <Notice v-if="staleWrite" tone="warning" title="Someone else changed this policy set." class="mx-5 my-4">
        <p class="mt-1">Reload keeps your edits over their changes.</p>
        <Button variant="outline" size="sm" class="mt-2" @click="reloadKeepingEdits">Reload</Button>
      </Notice>

      <div v-if="canAdmin && (dirty || saving || saveError)" class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border-subtle px-5 py-3">
        <p class="min-w-0 flex-1 basis-64 text-[13px] leading-[18px]" :class="saveError ? 'text-destructive' : 'text-muted-foreground'" role="status">
          {{ saveError ?? (writesDisabled ? OFFLINE_WRITE_HINT : incomplete ? 'Finish the incomplete policies before saving' : 'Unsaved changes') }}
        </p>
        <div class="ml-auto flex items-center gap-2">
          <Button v-if="dirty" variant="outline" size="sm" @click="revert">Discard changes</Button>
          <Button size="sm" :disabled="!canSave" @click="save"><Save class="h-4 w-4" /> {{ saving ? 'Saving…' : 'Save policies' }}</Button>
        </div>
      </div>
    </div>
    </template>
  </section>
  <!-- The policies a page adds stand before the tools, which are no policies. -->
  <slot />
  <section v-if="!hidden && !unsupported && !loadError && (draft.length || !loading)">
    <SectionHeading title="Tools" :icon="Toolbox" :level="3" />
    <div class="surface overflow-hidden">
      <SettingsFold v-if="canAdmin" title="Variables" :icon="Braces" class="border-border-subtle [*+&]:border-t">
        <dl class="grid gap-x-4 gap-y-1.5 px-5 py-4 text-xs sm:grid-cols-2">
          <div v-for="variable in POLICY_VARIABLES" :key="variable.name" class="flex gap-2">
            <dt class="font-mono font-medium text-foreground">{{ variable.name }}</dt>
            <dd class="text-muted-foreground">{{ variable.description }}</dd>
          </div>
        </dl>
      </SettingsFold>
      <!-- A tool for admins who write rules, folded until it is wanted. -->
      <SettingsFold title="Test a request" :icon="FlaskConical" class="border-border-subtle [*+&]:border-t">
        <PolicyDryRun class="px-5 py-4" :scope="scope" :group-id="groupId" :draft="draft" :dirty="dirty" />
      </SettingsFold>
    </div>
  </section>
</template>
