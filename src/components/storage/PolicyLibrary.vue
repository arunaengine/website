<script setup lang="ts">
// The placement policies this node holds. A node that serves no listing says
// so instead of claiming the realm has none; ids and digests stay in Advanced.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import TechnicalDetails from '@/components/ui/TechnicalDetails.vue'
import { useAruna } from '@/composables/useAruna'
import { usePagedList } from '@/composables/usePagedList'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { placementPoliciesErrorMessage, policyOwnerLabel, policyRefKey } from '@/lib/placementPolicies'
import type { PolicyRefBody, PolicyResponse, SelectorBody } from '@/lib/placementPolicies'
import { formatDateTime, truncateMiddle } from '@/lib/utils'
import { ChevronDown, Library, Search, ShieldCheck } from '@lucide/vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'

const { myGroups, discoverableGroups } = useAruna()
const { displayName } = useRealmNodes()
const {
  getPlacementPolicy,
  listCursor,
  listComplete,
  listError,
  listLoadingMore,
  listState,
  listedPolicies,
  loadPolicyPage,
  sessionPolicies,
  sessionPolicyRefs,
} = usePlacementPolicies()

const listed = computed(() => listState.value === 'ready')
const groupName = computed(() => new Map([...discoverableGroups.value, ...myGroups.value].map((group) => [group.id, group.name])))

interface Entry {
  ref: PolicyRefBody
  document?: PolicyResponse
}

const entries = computed<Entry[]>(() => {
  if (listed.value) {
    return listedPolicies.value.map((policy) => ({
      ref: { policy_id: policy.policy_id, digest: policy.digest },
      document: policy,
    }))
  }
  return sessionPolicyRefs.value.map((policy) => ({
    ref: policy,
    document: sessionPolicies.value.find((candidate) => policyRefKey(candidate) === policyRefKey(policy)),
  }))
})

const ownerFilter = ref('')
const ownerOptions = computed(() => {
  const owners = new Set<string>()
  for (const entry of entries.value) {
    const owner = entry.document?.owner_group_id
    if (owner) owners.add(owner)
  }
  return [
    { value: '', label: 'Every owner' },
    { value: 'realm', label: 'Realm wide' },
    ...[...owners].map((id) => ({ value: id, label: groupName.value.get(id) ?? truncateMiddle(id) })),
  ]
})

const visible = computed(() => {
  if (!ownerFilter.value) return entries.value
  if (ownerFilter.value === 'realm') {
    return entries.value.filter((entry) => entry.document?.owner_group_id == null)
  }
  return entries.value.filter((entry) => entry.document?.owner_group_id === ownerFilter.value)
})

function owner(entry: Entry): string | undefined {
  return policyOwnerLabel(
    entry.document?.owner_group_id,
    entry.document?.owner_group_id ? groupName.value.get(entry.document.owner_group_id) : null,
  )
}

const { page, pageSize, total, shown, paged } = usePagedList(visible)

// A place by its plain name; a rule of several conditions names them all.
function conditions(selector: SelectorBody): string {
  const parts: string[] = []
  if (selector.node_id) parts.push(displayName(selector.node_id))
  if (selector.location) parts.push(selector.location)
  for (const label of selector.labels) parts.push(`${label.key}=${label.value}`)
  if (selector.executor_kind) parts.push(`${selector.executor_kind} executor`)
  return parts.join(' and ')
}
const allowedNodes = (policy: PolicyResponse) => policy.allowed.map((selector) => conditions(selector)).join(', ')

const lookup = ref<PolicyRefBody>({ policy_id: '', digest: '' })
const lookupBusy = ref(false)
const lookupError = ref<string | null>(null)
const lookupMessage = ref<string | null>(null)
const lookupReady = computed(
  () => Boolean(lookup.value.policy_id.trim()) && /^[0-9a-f]{64}$/.test(lookup.value.digest.trim()),
)

async function look(policy: PolicyRefBody = lookup.value) {
  if (lookupBusy.value) return
  lookupBusy.value = true
  lookupError.value = null
  lookupMessage.value = null
  try {
    const stored = await getPlacementPolicy({
      policy_id: policy.policy_id.trim(),
      digest: policy.digest.trim(),
    })
    lookupMessage.value = `Loaded ${stored.name}.`
    lookup.value = { policy_id: '', digest: '' }
  } catch (error) {
    lookupError.value = placementPoliciesErrorMessage(error, 'lookup')
  } finally {
    lookupBusy.value = false
  }
}
</script>

<template>
  <section>
    <SectionHeading title="Published policies" :icon="Library" tone="navy" :level="3" :count="String(visible.length)" info="A policy limits where copies may be stored. The list is as this node holds it: a very recent publication elsewhere may not be here yet.">
      <template #actions>
        <Select
          v-if="ownerOptions.length > 2"
          v-model="ownerFilter"
          :options="ownerOptions"
          class="h-8 max-w-xs"
          label="Owner"
          aria-label="Filter the policies by owner"
        />
      </template>
    </SectionHeading>
    <Notice v-if="!listed" tone="warning" class="mb-3">
      {{
        listState === 'loading'
          ? 'Loading policies…'
          : 'Session policies only. Node list unavailable.'
      }}
    </Notice>
    <ErrorPanel
      v-if="listState === 'error'"
      class="mb-3"
      :message="listError || 'The policy list could not be read.'"
      @retry="loadPolicyPage()"
    />

    <div class="surface">
      <ul v-if="visible.length" class="divide-y divide-border-subtle">
        <li v-for="entry in shown" :key="policyRefKey(entry.ref)">
          <details v-if="entry.document" class="group/policy">
            <summary class="grid cursor-pointer list-none grid-cols-[2rem_minmax(0,1fr)_1rem] items-center gap-x-3 gap-y-1 px-5 py-3 hover:bg-muted/40 sm:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_1rem]">
              <IconTile :icon="ShieldCheck" size="sm" />
              <span class="min-w-0">
                <span class="block text-sm font-medium text-foreground">{{ entry.document.name }}</span>
                <span class="block type-secondary">{{ owner(entry) }}</span>
              </span>
              <span class="min-w-0 max-sm:order-last max-sm:col-start-2">
                <span class="block type-label">Allowed nodes</span>
                <span class="block text-sm text-foreground">{{ allowedNodes(entry.document) }}</span>
              </span>
              <ChevronDown class="size-4 text-muted-foreground transition-transform group-open/policy:rotate-180" aria-hidden="true" />
            </summary>
            <dl class="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-2 gap-y-1 pb-4 pl-16 pr-5 text-[13px] text-muted-foreground">
              <dt>Published</dt>
              <dd class="text-foreground">{{ formatDateTime(entry.document.created_at_ms) }}</dd>
              <dt>ID</dt>
              <dd class="break-all font-mono text-xs leading-[18px] text-foreground">{{ entry.ref.policy_id }}</dd>
              <dt>Digest</dt>
              <dd class="break-all font-mono text-xs leading-[18px] text-foreground">{{ entry.ref.digest }}</dd>
            </dl>
          </details>
          <div v-else class="flex flex-wrap items-center gap-3 px-5 py-3">
            <IconTile :icon="ShieldCheck" size="sm" />
            <span class="min-w-0 flex-1 text-sm font-medium text-foreground">Policy this node has not loaded</span>
            <Button variant="outline" size="sm" :disabled="lookupBusy" @click="look(entry.ref)">Load the definition</Button>
          </div>
        </li>
      </ul>
      <EmptyState v-else compact bare :icon="ShieldCheck" :title="listed ? 'No published policies' : 'No policies this session'" />

      <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="total" :partial="listed && !listComplete" class="border-t border-border-subtle" />
      <div v-if="listed && listCursor" class="flex flex-wrap items-center gap-2 border-t border-border-subtle px-5 py-3">
        <Button variant="outline" size="sm" :disabled="listLoadingMore" :aria-busy="listLoadingMore" @click="loadPolicyPage(true)">
          <Spinner v-if="listLoadingMore" label="Loading more policies" class="text-current" />
          {{ listLoadingMore ? 'Loading…' : 'Load more' }}
        </Button>
        <span class="text-xs text-muted-foreground">{{ entries.length }} loaded</span>
      </div>
      <p v-else-if="listed && !listComplete" class="border-t border-border-subtle px-5 py-3 text-xs text-muted-foreground">
        Partial list. More policies may exist.
      </p>

      <TechnicalDetails label="Find by ID and digest">
        <div class="space-y-2">
          <div class="grid gap-2 md:grid-cols-[minmax(12rem,0.8fr)_minmax(20rem,1.4fr)_auto]">
            <Input v-model="lookup.policy_id" class="font-mono text-xs" placeholder="Policy ID" aria-label="Policy ID to look up" />
            <Input v-model="lookup.digest" class="font-mono text-xs" placeholder="64-character lowercase digest" aria-label="Policy digest to look up" />
            <Button variant="outline" :disabled="lookupBusy || !lookupReady" @click="look()">
              <Search class="size-3.5" /> {{ lookupBusy ? 'Looking up…' : 'Look up' }}
            </Button>
          </div>
          <p v-if="lookupError" class="text-xs text-destructive">{{ lookupError }}</p>
          <p v-else-if="lookupMessage" class="text-xs text-status-ok">{{ lookupMessage }}</p>
        </div>
      </TechnicalDetails>
    </div>
  </section>
</template>
