<script setup lang="ts">
// The placement policies this node holds, with the form for a new one. A node that serves no
// listing says so instead of claiming the realm has none.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import PlacementRuleEditor from '@/components/storage/PlacementRuleEditor.vue'
import { useAruna } from '@/composables/useAruna'
import { usePagedList } from '@/composables/usePagedList'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { allowedPlaces, placementPoliciesErrorMessage, policyOwnerLabel, policyRefKey } from '@/lib/placementPolicies'
import type { PolicyRefBody, PolicyResponse } from '@/lib/placementPolicies'
import { formatDateTime, truncateMiddle } from '@/lib/utils'
import { ChevronDown, Ellipsis, Plus, Search, MapPinCheck } from '@lucide/vue'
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
    { value: '', label: 'All owners' },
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

const creating = ref(false)
const finding = ref(false)
// The listing of a node may lag behind its own publication, so it is read again.
function onPublished() {
  creating.value = false
  void loadPolicyPage()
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
    <SectionHeading title="Placement policies" :icon="MapPinCheck" :level="3" :count="String(visible.length)" info="A policy limits where copies may be stored. The list is as this node holds it: a very recent publication elsewhere may not be here yet.">
      <template #actions>
        <Select
          v-if="ownerOptions.length > 2"
          v-model="ownerFilter"
          :options="ownerOptions"
          class="h-8 w-40"
          aria-label="Filter the policies by owner"
        />
        <Button size="sm" @click="creating = true"><Plus class="size-3.5" /> New policy</Button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="outline" size="icon-sm" aria-label="More policy actions"><Ellipsis class="size-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem class="cursor-pointer" @click="finding = true"><Search class="size-4" /> Find by ID and digest</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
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
              <IconTile :icon="MapPinCheck" size="sm" />
              <span class="min-w-0">
                <span class="block text-sm font-medium text-foreground">{{ entry.document.name }}</span>
                <span class="block type-secondary">{{ owner(entry) }}</span>
              </span>
              <span class="min-w-0 max-sm:order-last max-sm:col-start-2">
                <span class="block type-label">Allowed nodes</span>
                <span class="block text-sm text-foreground">{{ allowedPlaces(entry.document, displayName) }}</span>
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
            <IconTile :icon="MapPinCheck" size="sm" />
            <span class="min-w-0 flex-1 text-sm font-medium text-foreground">Policy this node has not loaded</span>
            <Button variant="outline" size="sm" :disabled="lookupBusy" @click="look(entry.ref)">Load the definition</Button>
          </div>
        </li>
      </ul>
      <EmptyState v-else compact bare :icon="MapPinCheck" :title="listed ? 'No published policies' : 'No policies this session'" />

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
    </div>

    <Dialog v-model:open="creating">
      <DialogContent class="max-w-2xl">
        <DialogHeader>
          <DialogTitle :icon="MapPinCheck">New realm policy</DialogTitle>
          <DialogDescription>Existing buckets keep their policies</DialogDescription>
        </DialogHeader>
        <PlacementRuleEditor :owner-group-id="null" owner-label="Realm" @published="onPublished" />
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="finding">
      <DialogContent class="max-w-xl">
        <DialogHeader>
          <DialogTitle :icon="Search">Find policy</DialogTitle>
          <DialogDescription>For a policy this node does not list</DialogDescription>
        </DialogHeader>
        <div class="space-y-4">
          <label class="block text-xs font-medium text-foreground">Policy ID<Input v-model="lookup.policy_id" class="mt-1 font-mono text-xs" /></label>
          <label class="block text-xs font-medium text-foreground">Digest<Input v-model="lookup.digest" class="mt-1 font-mono text-xs" placeholder="64 lowercase characters" /></label>
          <p v-if="lookupError" class="text-[13px] text-status-failed">{{ lookupError }}</p>
          <p v-else-if="lookupMessage" class="text-[13px] text-status-ok">{{ lookupMessage }}</p>
        </div>
        <DialogFooter>
          <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
          <Button :disabled="lookupBusy || !lookupReady" @click="look()">{{ lookupBusy ? 'Looking up…' : 'Look up' }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
</template>
