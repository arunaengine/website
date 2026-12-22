<script setup lang="ts">
// The placement policies this node holds. A node that serves no listing says
// so instead of claiming the realm has none; ids and digests stay in Advanced.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAruna } from '@/composables/useAruna'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { placementPoliciesErrorMessage, policyOwnerLabel, policyRefKey } from '@/lib/placementPolicies'
import type { PolicyRefBody, PolicyResponse, SelectorBody } from '@/lib/placementPolicies'
import { formatDateTime, truncateMiddle } from '@/lib/utils'
import { Library, Search } from '@lucide/vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'

const { myGroups, discoverableGroups } = useAruna()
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

function conditions(selector: SelectorBody): string {
  const parts: string[] = []
  if (selector.node_id) parts.push(`node ${truncateMiddle(selector.node_id)}`)
  if (selector.location) parts.push(`location ${selector.location}`)
  for (const label of selector.labels) parts.push(`${label.key}=${label.value}`)
  if (selector.executor_kind) parts.push(`executor ${selector.executor_kind}`)
  return parts.join(' and ')
}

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
    <SectionHeading title="Published policies" :icon="Library" :level="3" :count="String(visible.length)" info="As this node holds them. A very recent publication elsewhere may not be here yet.">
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
    <div class="surface">

    <div class="space-y-4 px-5 py-4">
      <Notice v-if="!listed" tone="warning">
        {{
          listState === 'loading'
            ? 'Reading the policy list…'
            : 'This node serves no policy list, so only what this session touched is shown.'
        }}
      </Notice>

      <ErrorPanel
        v-if="listState === 'error'"
        :message="listError || 'The policy list could not be read.'"
        @retry="loadPolicyPage()"
      />

      <div v-if="visible.length" class="divide-y divide-border-subtle">
        <article
          v-for="entry in visible"
          :key="policyRefKey(entry.ref)"
          class="py-3 first:pt-0"
        >
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0">
              <h3 class="text-sm font-medium text-foreground">
                {{ entry.document?.name ?? 'Policy this node has not loaded' }}
              </h3>
              <p v-if="owner(entry)" class="text-xs text-muted-foreground">{{ owner(entry) === 'Realm' ? 'Of the realm' : `Of ${owner(entry)}` }}</p>
            </div>
            <Button v-if="!entry.document" variant="outline" size="sm" :disabled="lookupBusy" @click="look(entry.ref)">
              Load the definition
            </Button>
          </div>
          <template v-if="entry.document">
            <p class="mt-1 text-[13px] text-foreground"><span class="text-muted-foreground">Copies on nodes with</span> {{ entry.document.allowed.map((selector) => conditions(selector)).join(' or ') }}</p>
            <details class="mt-1">
              <summary class="cursor-pointer text-xs text-muted-foreground hover:text-foreground">ID and digest</summary>
              <dl class="mt-2 grid grid-cols-[4rem_minmax(0,1fr)] gap-x-2 text-xs text-muted-foreground">
                <dt>id</dt>
                <dd class="font-mono">{{ entry.ref.policy_id }}</dd>
                <dt>digest</dt>
                <dd class="break-all font-mono text-xs">{{ entry.ref.digest }}</dd>
                <dt>published</dt>
                <dd>{{ formatDateTime(entry.document.created_at_ms) }}</dd>
              </dl>
            </details>
          </template>
        </article>

        <div v-if="listed && listCursor" class="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" :disabled="listLoadingMore" :aria-busy="listLoadingMore" @click="loadPolicyPage(true)">
            <Spinner v-if="listLoadingMore" label="Loading more policies" class="text-current" />
            {{ listLoadingMore ? 'Loading…' : 'Load more' }}
          </Button>
          <span class="text-xs text-muted-foreground">{{ entries.length }} loaded</span>
        </div>
        <p v-else-if="listed && !listComplete" class="text-xs text-muted-foreground">
          This is one page of a longer listing, so a policy may exist that it did not name.
        </p>
      </div>
      <EmptyState
        v-else
        compact
        :title="listed ? 'No placement policy is published for this realm yet.' : 'Nothing in this session yet.'"
      />

      <details class="border-t border-border-subtle pt-3">
        <summary class="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">Look one up by id and digest</summary>
        <div class="mt-3 space-y-2">
          <div class="grid gap-2 md:grid-cols-[minmax(12rem,0.8fr)_minmax(20rem,1.4fr)_auto]">
            <Input v-model="lookup.policy_id" class="font-mono text-xs" placeholder="Policy id" aria-label="Policy id to look up" />
            <Input v-model="lookup.digest" class="font-mono text-xs" placeholder="64-character lowercase digest" aria-label="Policy digest to look up" />
            <Button :disabled="lookupBusy || !lookupReady" @click="look()">
              <Search class="size-3.5" /> {{ lookupBusy ? 'Looking up…' : 'Look up' }}
            </Button>
          </div>
          <p v-if="!lookupReady" class="text-xs text-muted-foreground">
            Both halves are needed: an id alone could be answered with other bytes.
          </p>
          <p v-if="lookupError" class="text-xs text-destructive">{{ lookupError }}</p>
          <p v-else-if="lookupMessage" class="text-xs text-emerald-700 dark:text-emerald-300">{{ lookupMessage }}</p>
        </div>
      </details>
    </div>
    </div>
  </section>
</template>
