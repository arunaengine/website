<script setup lang="ts">
// The rules this bucket puts on new objects. Policy only: what this node
// observed about existing objects lives in the compliance surface below. Each node
// keeps the default of its own copy; a distributed bucket gets it on every member.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Select from '@/components/ui/Select.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import TechnicalDetails from '@/components/ui/TechnicalDetails.vue'
import PlacementRuleEditor from '@/components/storage/PlacementRuleEditor.vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useRefresh } from '@/composables/useRefresh'
import { ApiError } from '@/lib/api'
import {
  placementPoliciesErrorMessage,
  policyOwnerLabel,
  policyRefKey,
  policyRefProblems,
} from '@/lib/placementPolicies'
import type { BucketPlacementResponse, PolicyRefBody, PolicyResponse } from '@/lib/placementPolicies'
import { MapPinCheck, Plus, Trash2 } from '@lucide/vue'

const props = defineProps<{
  bucket: string
  groupId: string | null
  groupName: string | null
  /** A group admin publishes for the group; a realm admin publishes realm wide. */
  canPublishForGroup: boolean
  canPublishForRealm: boolean
  /** The nodes that keep the default, null for this node; coordinators first. */
  nodes?: (string | null)[]
}>()
const emit = defineEmits<{ (event: 'saved'): void }>()

const { getBucketPlacement, putBucketPlacement, listPoliciesForGroup, policyName } =
  usePlacementPolicies()
const { displayName } = useRealmNodes()

const asked = computed(() => (props.nodes?.length ? props.nodes : [null]))
// The generation each node reported, for its own compare-and-set; a node that did not answer has none.
const generations = ref(new Map<string | null, number>())
const differing = ref<string[]>([])
const unread = ref<string[]>([])
const sameRefs = (a: PolicyRefBody[], b: PolicyRefBody[]) =>
  JSON.stringify(a.map(policyRefKey).sort()) === JSON.stringify(b.map(policyRefKey).sort())

const placement = ref<BucketPlacementResponse | null>(null)
const draft = ref<PolicyRefBody[]>([])
const library = ref<PolicyResponse[]>([])
const libraryRead = ref(false)
const loading = ref(false)
const refusal = ref<string | null>(null)
const loadError = ref<string | null>(null)
const saving = ref(false)
const saveError = ref<string | null>(null)
const saveMessage = ref<string | null>(null)
const editorOpen = ref(false)
const attachChoice = ref('')

const saved = computed(() => placement.value?.policies ?? [])
const refErrors = computed(() => policyRefProblems(draft.value))
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(saved.value))
// Rules that differ between the nodes are made equal by saving the shown ones.
const savable = computed(() => dirty.value || differing.value.length > 0)
const ownerGroupId = computed(() => (props.canPublishForGroup ? props.groupId : null))
const ownerLabel = computed(() =>
  props.canPublishForGroup ? (props.groupName ?? 'This group') : 'Realm',
)
const canPublish = computed(() => props.canPublishForGroup || props.canPublishForRealm)

function ownerBadge(policy: { owner_group_id?: string | null }): string | undefined {
  return policyOwnerLabel(
    policy.owner_group_id,
    policy.owner_group_id && policy.owner_group_id === props.groupId ? props.groupName : null,
  )
}

const attachable = computed(() => {
  const attached = new Set(draft.value.map(policyRefKey))
  return library.value
    .filter((policy) => !attached.has(policyRefKey(policy)))
    .map((policy) => {
      const owner = ownerBadge(policy)
      return { value: policyRefKey(policy), label: owner ? `${policy.name} (${owner})` : policy.name }
    })
})

let sequence = 0
async function load() {
  const request = ++sequence
  loading.value = true
  refusal.value = null
  loadError.value = null
  saveError.value = null
  saveMessage.value = null
  differing.value = []
  unread.value = []
  try {
    const nodes = asked.value
    const answers = await Promise.allSettled(nodes.map((node) => getBucketPlacement(props.bucket, node)))
    if (request !== sequence) return
    const first = answers[0]
    if (first.status === 'rejected') throw first.reason
    const stored = first.value
    generations.value = new Map(
      answers.flatMap((answer, index) => (answer.status === 'fulfilled' ? [[nodes[index], answer.value.generation] as const] : [])),
    )
    differing.value = answers.flatMap((answer, index) =>
      answer.status === 'fulfilled' && !sameRefs(answer.value.policies, stored.policies) ? [displayName(nodes[index])] : [],
    )
    unread.value = answers.flatMap((answer, index) => (answer.status === 'rejected' ? [displayName(nodes[index])] : []))
    placement.value = stored
    draft.value = stored.policies.map((policy) => ({ ...policy }))
  } catch (error) {
    if (request !== sequence) return
    placement.value = null
    draft.value = []
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      refusal.value =
        error.message
        || 'This node refused to show the placement policies of this bucket. Group admins of the bucket and realm admins may read them.'
    } else loadError.value = placementPoliciesErrorMessage(error)
  } finally {
    if (request === sequence) loading.value = false
  }
  await listPoliciesForGroup(props.groupId)
    .then((policies) => {
      if (request !== sequence) return
      library.value = policies
      libraryRead.value = true
    })
    .catch(() => {
      if (request === sequence) libraryRead.value = false
    })
}

const { busy: reloadBusy, refresh: onReload } = useRefresh(load)
const spinning = computed(() => reloadBusy.value || loading.value)

watch(() => [props.bucket, props.groupId, asked.value.join(',')], () => void load(), { immediate: true })

function attach(key: string) {
  attachChoice.value = ''
  const chosen = library.value.find((policy) => policyRefKey(policy) === key)
  if (!chosen) return
  draft.value = [
    ...draft.value,
    { policy_id: chosen.policy_id, digest: chosen.digest, name: chosen.name, owner_group_id: chosen.owner_group_id },
  ]
}

function detach(index: number) {
  draft.value = draft.value.filter((_, position) => position !== index)
}

function addRef() {
  draft.value = [...draft.value, { policy_id: '', digest: '' }]
}

function reset() {
  draft.value = saved.value.map((policy) => ({ ...policy }))
  saveError.value = null
  saveMessage.value = null
}

async function save() {
  if (!placement.value || refErrors.value.length || saving.value) return
  saving.value = true
  saveError.value = null
  saveMessage.value = null
  const policies = draft.value.map((policy) => ({ policy_id: policy.policy_id.trim(), digest: policy.digest.trim() }))
  // Only nodes read just before are written, each against the generation it reported.
  const nodes = asked.value.filter((node) => generations.value.has(node))
  try {
    const answers = await Promise.allSettled(
      nodes.map((node) => putBucketPlacement(props.bucket, { policies, expected_generation: generations.value.get(node) }, node)),
    )
    const written = answers.flatMap((answer, index) => (answer.status === 'fulfilled' ? [{ node: nodes[index], stored: answer.value }] : []))
    const failed = answers.flatMap((answer, index) => (answer.status === 'rejected' ? [{ node: nodes[index], cause: answer.reason }] : []))
    if (!written.length) throw failed[0]?.cause
    for (const { node, stored } of written) generations.value.set(node, stored.generation)
    const stored = written[0].stored
    placement.value = { ...stored, generation: generations.value.get(asked.value[0]) ?? stored.generation }
    draft.value = stored.policies.map((policy) => ({ ...policy }))
    differing.value = failed.map((failure) => displayName(failure.node))
    saveMessage.value = stored.policies.length
      ? 'Saved. New files in this bucket carry these rules.'
      : 'Saved. New files in this bucket carry no rules.'
    if (failed.length) {
      const reason = placementPoliciesErrorMessage(failed[0].cause, 'bucket-cas')
      saveError.value = `Not saved on ${failed.map((failure) => displayName(failure.node)).join(', ')}: ${reason}`
    }
    emit('saved')
  } catch (error) {
    saveError.value = placementPoliciesErrorMessage(error, 'bucket-cas')
  } finally {
    saving.value = false
  }
}

function onPublished(policy: PolicyResponse) {
  editorOpen.value = false
  library.value = [...library.value, policy]
  draft.value = [
    ...draft.value,
    { policy_id: policy.policy_id, digest: policy.digest, name: policy.name, owner_group_id: policy.owner_group_id },
  ]
}
</script>

<template>
  <section>
    <SectionHeading title="Allowed copy locations" :icon="MapPinCheck" info="Policies restrict where copies may go. Saving replaces all policies for future writes.">
      <template #actions>
        <RefreshButton :busy="spinning" :disabled="saving" sr-label="Reload the attached policies" @click="onReload" />
        <Button v-if="canPublish" variant="outline" size="sm" @click="editorOpen = true"><Plus class="size-3.5" /> New policy</Button>
      </template>
    </SectionHeading>

    <div class="surface">
      <RefusalNote v-if="refusal" :message="refusal" class="m-5" />
      <ErrorPanel v-else-if="loadError" :message="loadError" class="m-5" @retry="load" />
      <div v-else-if="loading && !placement" class="p-5"><Skeleton class="h-8" /></div>

      <template v-else-if="placement">
        <div class="space-y-1 px-5 pt-4 text-xs text-muted-foreground empty:hidden">
          <p v-if="asked.length > 1">Kept on each of the {{ asked.length }} nodes of this bucket. Saving sets it on every node.</p>
          <p v-if="differing.length" class="text-status-warn">
            {{ differing.join(', ') }} {{ differing.length === 1 ? 'has' : 'have' }} other rules. Saving sets these rules there too.
          </p>
          <p v-if="unread.length">
            {{ unread.join(', ') }} did not answer, so {{ unread.length === 1 ? 'its' : 'their' }} rules are not shown and not changed.
          </p>
        </div>

        <ul v-if="draft.length" class="divide-y divide-border-subtle border-b border-border-subtle">
          <li v-for="(policy, index) in draft" :key="index" class="flex items-center gap-3 px-5 py-3">
            <IconTile :icon="MapPinCheck" size="sm" />
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium text-foreground">{{ policyName(policy) || 'Unnamed reference' }}</p>
              <p class="text-[13px] leading-[18px] text-muted-foreground">{{ ownerBadge(policy) ?? 'Owner not reported by this node' }}</p>
            </div>
            <Button variant="ghost" size="icon-sm" :aria-label="`Remove policy ${index + 1}`" @click="detach(index)"><Trash2 class="size-3.5" /></Button>
          </li>
        </ul>
        <SettingRow v-else label="Default policies" :icon="MapPinCheck">
          None
          <template v-if="attachable.length" #action>
            <Select
              :model-value="attachChoice"
              :options="attachable"
              class="w-52"
              placeholder="Attach a policy"
              aria-label="Attach a placement policy"
              @update:model-value="attach"
            />
          </template>
        </SettingRow>

        <div class="space-y-3 px-5 py-4 empty:hidden">
          <Select
            v-if="draft.length && attachable.length"
            :model-value="attachChoice"
            :options="attachable"
            class="max-w-sm"
            placeholder="Attach a policy"
            aria-label="Attach a placement policy"
            @update:model-value="attach"
          />
          <p v-if="!attachable.length && !libraryRead" class="text-xs text-muted-foreground">No listed policies. Use Advanced.</p>
          <ul v-if="refErrors.length" class="list-disc space-y-1 pl-5 text-xs text-destructive">
            <li v-for="problem in refErrors" :key="problem">{{ problem }}</li>
          </ul>
          <RefusalNote v-if="saveError" :message="saveError" />
        </div>

        <TechnicalDetails label="Advanced">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="text-xs text-muted-foreground">For policies this node does not list: ID plus definition digest.</p>
            <Button variant="outline" size="sm" @click="addRef"><Plus class="size-3.5" /> Add reference</Button>
          </div>
          <div v-for="(policy, index) in draft" :key="index" class="grid gap-3 md:grid-cols-[minmax(12rem,0.8fr)_minmax(20rem,1.4fr)]">
            <label class="text-xs font-medium text-foreground">
              Policy id
              <Input v-model="policy.policy_id" class="mt-1 font-mono text-xs" :aria-label="`Policy id ${index + 1}`" />
            </label>
            <label class="text-xs font-medium text-foreground">
              Definition digest
              <Input v-model="policy.digest" class="mt-1 font-mono text-xs" :aria-label="`Digest of policy ${index + 1}`" />
            </label>
          </div>
          <p class="text-xs text-muted-foreground">
            Attached set generation {{ placement.generation }}. Saving checks it, so a change somebody else made is refused instead of overwritten.
          </p>
        </TechnicalDetails>

        <div v-if="draft.length || savable || saveMessage" class="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle px-5 py-3">
          <p v-if="saveMessage && !saveError" class="mr-auto text-xs text-status-ok">{{ saveMessage }}</p>
          <Button v-if="dirty" variant="outline" size="sm" :disabled="saving" @click="reset">Discard changes</Button>
          <Button size="sm" :disabled="saving || !savable || refErrors.length > 0" @click="save">{{ saving ? 'Saving…' : 'Save' }}</Button>
        </div>
      </template>
    </div>

    <Dialog :open="editorOpen" @update:open="(value: boolean) => (editorOpen = value)">
      <DialogContent class="max-w-2xl">
        <DialogHeader>
          <DialogTitle :icon="MapPinCheck">New placement policy</DialogTitle>
          <DialogDescription>
            Published for {{ ownerLabel }} and attached to this bucket once it is saved.
          </DialogDescription>
        </DialogHeader>
        <PlacementRuleEditor
          :owner-group-id="ownerGroupId"
          :owner-label="ownerLabel"
          @published="onPublished"
        />
      </DialogContent>
    </Dialog>
  </section>
</template>
