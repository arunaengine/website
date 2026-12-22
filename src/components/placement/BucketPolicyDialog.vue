<script setup lang="ts">
// The policies one bucket puts on new files, chosen from those of the realm and its group. The save
// checks the generation read here, so a change somebody else made is refused instead of overwritten.
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { Check, MapPinCheck } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { usePagedList } from '@/composables/usePagedList'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { allowedPlaces, placementPoliciesErrorMessage, policyOwnerLabel, policyRefKey } from '@/lib/placementPolicies'
import type { PolicyRefBody, PolicyResponse } from '@/lib/placementPolicies'
import { spaced } from '@/lib/utils'

const props = defineProps<{ bucket: string; nodeId: string; groupId: string; groupName: string }>()
const emit = defineEmits<{ (event: 'saved', policies: PolicyRefBody[]): void; (event: 'close'): void }>()

const { getBucketPlacement, putBucketPlacement, listPoliciesForGroup, policyName } = usePlacementPolicies()
const { displayName, isLocalNode } = useRealmNodes()
const node = computed(() => (isLocalNode(props.nodeId) ? null : props.nodeId))

const loading = ref(true)
const loadError = ref<string | null>(null)
const library = ref<PolicyResponse[]>([])
const libraryRead = ref(true)
const stored = ref<PolicyRefBody[]>([])
const generation = ref(0)
const picked = ref<string[]>([])
const saving = ref(false)
const saveError = ref<string | null>(null)

const plain = (policy: PolicyRefBody): PolicyRefBody => ({ policy_id: policy.policy_id, digest: policy.digest, name: policy.name })
// Attached policies this node does not list stay in the choice, so a save never drops them unseen.
const choices = computed(() => {
  const listed = library.value.map((policy) => ({ key: policyRefKey(policy), ref: plain(policy), name: policy.name, detail: spaced([policyOwnerLabel(policy.owner_group_id, props.groupName), allowedPlaces(policy, displayName)]) }))
  const known = new Set(listed.map((entry) => entry.key))
  return [
    ...stored.value.filter((policy) => !known.has(policyRefKey(policy))).map((policy) => ({ key: policyRefKey(policy), ref: plain(policy), name: policyName(policy), detail: 'Not listed by this node' })),
    ...listed,
  ]
})
const pager = usePagedList(choices)
const dirty = computed(() => [...picked.value].sort().join() !== stored.value.map(policyRefKey).sort().join())

async function load() {
  loading.value = true
  loadError.value = null
  try {
    const placement = await getBucketPlacement(props.bucket, node.value)
    stored.value = placement.policies
    generation.value = placement.generation
    picked.value = placement.policies.map(policyRefKey)
    library.value = await listPoliciesForGroup(props.groupId).catch(() => {
      libraryRead.value = false
      return []
    })
  } catch (error) {
    loadError.value = placementPoliciesErrorMessage(error)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function toggle(key: string) {
  picked.value = picked.value.includes(key) ? picked.value.filter((entry) => entry !== key) : [...picked.value, key]
}

async function save() {
  if (saving.value || !dirty.value) return
  saving.value = true
  saveError.value = null
  try {
    const policies = choices.value.filter((entry) => picked.value.includes(entry.key)).map(({ ref: policy }) => ({ policy_id: policy.policy_id, digest: policy.digest }))
    const answer = await putBucketPlacement(props.bucket, { policies, expected_generation: generation.value }, node.value)
    emit('saved', answer.policies)
  } catch (error) {
    saveError.value = placementPoliciesErrorMessage(error, 'bucket-cas')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog :open="true" @update:open="(value: boolean) => { if (!value && !saving) emit('close') }">
    <DialogContent class="max-w-xl">
      <DialogHeader>
        <DialogTitle :icon="MapPinCheck">Policies of {{ bucket }}</DialogTitle>
        <DialogDescription>{{ spaced([groupName, displayName(nodeId)]) }}</DialogDescription>
      </DialogHeader>

      <div v-if="loading" class="space-y-2"><Skeleton class="h-14" /><Skeleton class="h-14" /></div>
      <ErrorPanel v-else-if="loadError" :message="loadError" @retry="load" />
      <template v-else>
        <Notice v-if="!libraryRead" tone="warning">This node lists no policies. Only the attached ones are shown.</Notice>
        <div v-if="choices.length" class="space-y-2" role="group" aria-label="Policies">
          <button
            v-for="entry in pager.shown.value"
            :key="entry.key"
            type="button"
            class="flex w-full items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :class="picked.includes(entry.key) ? 'border-chosen-edge bg-chosen' : 'border-border bg-card hover:bg-muted/40'"
            :aria-pressed="picked.includes(entry.key)"
            @click="toggle(entry.key)"
          >
            <IconTile :icon="MapPinCheck" size="sm" />
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium text-foreground">{{ entry.name }}</span>
              <span class="block type-secondary">{{ entry.detail }}</span>
            </span>
            <Check v-if="picked.includes(entry.key)" class="size-4 shrink-0 text-primary" aria-hidden="true" />
          </button>
          <ListPager v-if="pager.paged.value" v-model:page="pager.page.value" v-model:page-size="pager.pageSize.value" :total="pager.total.value" class="px-0" />
        </div>
        <EmptyState v-else compact :icon="MapPinCheck" title="No policies" />
        <p class="type-secondary">For new files. Files already stored keep their policies.</p>
      </template>
      <RefusalNote v-if="saveError" :message="saveError" />

      <DialogFooter>
        <Button variant="outline" as-child class="sm:mr-auto"><RouterLink :to="{ name: 'bucket-storage', params: { bucketId: bucket }, query: { tab: 'placement', node: nodeId } }">Bucket settings</RouterLink></Button>
        <Button variant="outline" :disabled="saving" @click="emit('close')">Cancel</Button>
        <Button :disabled="saving || !dirty || Boolean(loadError)" @click="save">{{ saving ? 'Saving…' : 'Save' }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
