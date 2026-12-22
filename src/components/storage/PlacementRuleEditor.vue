<script setup lang="ts">
// Publishes one placement policy. The wire model is an allow-list, so the
// editor offers allowing and nothing else: no forbidding, no preference, no
// number of copies. Every condition is picked from what the realm publishes.
import { computed, nextTick, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import Input from '@/components/ui/Input.vue'
import IconButton from '@/components/ui/IconButton.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import Select from '@/components/ui/Select.vue'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { knownLocations } from '@/lib/placement'
import {
  emptySelector,
  normalizeCreatePolicyRequest,
  placementPoliciesErrorMessage,
  policyCreationProblems,
} from '@/lib/placementPolicies'
import type {
  CreatePolicyRequest,
  LabelMatchBody,
  PolicyResponse,
  SelectorBody,
} from '@/lib/placementPolicies'
import { advertisedExecutors, matchingNodes, publishedLabels } from '@/lib/placementRules'
import { Plus, Send, Trash2 } from '@lucide/vue'

const props = withDefaults(
  defineProps<{
    /** null publishes a realm-wide policy; a group id publishes for that group. */
    ownerGroupId?: string | null
    ownerLabel?: string
    /** The form fills a card, so its footer reaches the edges of that card. */
    card?: boolean
  }>(),
  { ownerGroupId: null, ownerLabel: 'Realm' },
)
const emit = defineEmits<{ (event: 'published', policy: PolicyResponse): void }>()

const { realmInfo } = useAruna()
const realmNodes = useRealmNodes()
const { createPlacementPolicy } = usePlacementPolicies()

// A card allows one named node, or every node whose fields all match.
type Mode = 'node' | 'matching'
interface Card {
  mode: Mode
  selector: SelectorBody
}
const MODES: { value: Mode; label: string }[] = [
  { value: 'node', label: 'One node' },
  { value: 'matching', label: 'Nodes matching' },
]
// Radix rejects an empty option value, so "any" has a sentinel.
const ANY = '*'
// The node id label duplicates the "One node" mode, so it is not a filter.
const NODE_LABEL_KEY = 'aruna-engine.org/node'

// Placement chooses among the realm's nodes; a device never holds the group's data.
const nodes = computed(() => (realmInfo.value?.nodes ?? []).filter((node) => node.kind !== 'user'))
const nodeOptions = computed(() =>
  realmNodes.nodes.value.filter((node) => node.kind !== 'user').map((node) => ({ value: node.nodeId, label: node.label })),
)
const locations = computed(() => knownLocations(nodes.value))
const executors = computed(() => advertisedExecutors(nodes.value))
const labelPairs = computed(() =>
  publishedLabels(nodes.value).filter((pair) => pair.key !== NODE_LABEL_KEY),
)
const labelKeys = computed(() => [...new Set(labelPairs.value.map((pair) => pair.key))])

function withAny(values: string[]) {
  return [{ value: ANY, label: 'Any' }, ...asOptions(values)]
}
function asOptions(values: string[]) {
  return values.map((value) => ({ value, label: value }))
}
function valuesFor(key: string): string[] {
  return labelPairs.value.filter((pair) => pair.key === key).map((pair) => pair.value)
}

const name = ref('')
const cards = ref<Card[]>([newCard()])
const publishing = ref(false)
const publishError = ref<string | null>(null)

const selectors = computed(() => cards.value.map((card) => card.selector))
const request = computed<CreatePolicyRequest>(() => ({
  name: name.value,
  allowed: selectors.value,
  owner_group_id: props.ownerGroupId,
}))
const problems = computed(() => policyCreationProblems(request.value))
// The problems show once the form was edited or a publish was tried, never on a fresh form.
const touched = ref(false)
watch(request, () => (touched.value = true), { deep: true })
const shownProblems = computed(() => (touched.value ? problems.value : []))
const matched = computed(() => matchingNodes(selectors.value, nodes.value).length)

function newCard(): Card {
  return { mode: 'node', selector: emptySelector() }
}

function cardMatches(card: Card): number {
  return matchingNodes([card.selector], nodes.value).length
}

function patch(index: number, change: (card: Card) => Card) {
  cards.value = cards.value.map((card, position) => (position === index ? change(card) : card))
}

function addCard() {
  cards.value = [...cards.value, newCard()]
}

function removeCard(index: number) {
  cards.value = cards.value.filter((_, position) => position !== index)
}

// A mode switch starts the card over, so a node id never travels with fields
// that belong to the other mode.
function setMode(index: number, mode: Mode) {
  if (cards.value[index]?.mode === mode) return
  patch(index, () => ({ mode, selector: emptySelector() }))
}

function setNode(index: number, nodeId: string) {
  patch(index, (card) => ({ ...card, selector: { labels: [], node_id: nodeId } }))
}

function setField(index: number, field: 'location' | 'executor_kind', value: string) {
  patch(index, (card) => {
    const selector = { ...card.selector }
    if (value === ANY) delete selector[field]
    else selector[field] = value
    return { ...card, selector }
  })
}

function setLabels(index: number, labels: LabelMatchBody[]) {
  patch(index, (card) => ({ ...card, selector: { ...card.selector, labels } }))
}

function labelsOf(index: number): LabelMatchBody[] {
  return cards.value[index]?.selector.labels ?? []
}

function addLabel(index: number) {
  const first = labelPairs.value[0]
  if (first) setLabels(index, [...labelsOf(index), { key: first.key, value: first.value }])
}

function setLabelKey(index: number, labelIndex: number, key: string) {
  setLabels(
    index,
    labelsOf(index).map((label, position) =>
      position === labelIndex ? { key, value: valuesFor(key)[0] ?? '' } : label,
    ),
  )
}

function setLabelValue(index: number, labelIndex: number, value: string) {
  setLabels(
    index,
    labelsOf(index).map((label, position) => (position === labelIndex ? { ...label, value } : label)),
  )
}

function removeLabel(index: number, labelIndex: number) {
  setLabels(index, labelsOf(index).filter((_, position) => position !== labelIndex))
}

async function publish() {
  touched.value = true
  if (publishing.value || problems.value.length) return
  publishing.value = true
  publishError.value = null
  try {
    const policy = await createPlacementPolicy(normalizeCreatePolicyRequest(request.value))
    name.value = ''
    cards.value = [newCard()]
    await nextTick()
    touched.value = false
    emit('published', policy)
  } catch (error) {
    publishError.value = placementPoliciesErrorMessage(error, 'create')
  } finally {
    publishing.value = false
  }
}
</script>

<template>
  <div class="space-y-5">
    <div class="grid gap-4 sm:grid-cols-2">
      <div>
        <label for="policy-name" class="text-xs font-medium text-foreground">
          Name <span class="font-normal text-muted-foreground">Required</span>
        </label>
        <Input
          id="policy-name"
          v-model="name"
          class="mt-1"
          required
          aria-required="true"
        />
      </div>
      <!-- A policy of the realm says so in its heading. -->
      <div v-if="props.ownerGroupId">
        <span class="text-xs font-medium text-foreground">Owner</span>
        <p class="mt-1 flex h-9 items-center text-sm text-foreground">{{ props.ownerLabel }}</p>
      </div>
    </div>

    <section>
      <div class="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h4 class="text-sm font-medium text-foreground">Allowed nodes <span v-if="cards.length > 1" class="ml-2 text-[13px] font-normal text-muted-foreground">Match any rule</span></h4>
        <Button size="sm" variant="outline" @click="addCard">
          <Plus class="size-3.5" /> Add rule
        </Button>
      </div>

      <p v-if="!nodes.length" class="mt-2 text-[13px] text-muted-foreground">No nodes</p>
      <ul v-else class="mt-2 divide-y divide-border-subtle border-t border-border-subtle">
        <li v-for="(card, index) in cards" :key="index" class="space-y-3 py-3 last:pb-0" :aria-label="`Rule ${index + 1}`">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <OptionToggle
              :model-value="card.mode"
              :options="MODES"
              :aria-label="`What card ${index + 1} allows`"
              @update:model-value="(mode: string) => setMode(index, mode as Mode)"
            />
            <Select
              v-if="card.mode === 'node'"
              :model-value="card.selector.node_id ?? ''"
              :options="nodeOptions"
              placeholder="Pick a node"
              class="min-w-0 max-w-sm flex-1 max-sm:order-last max-sm:max-w-full max-sm:basis-full"
              :aria-label="`Node of card ${index + 1}`"
              @update:model-value="(value: string) => setNode(index, value)"
            />
            <span class="ml-auto whitespace-nowrap text-[13px] tabular-nums text-muted-foreground">Matches {{ cardMatches(card) }} of {{ nodes.length }} nodes</span>
            <IconButton v-if="cards.length > 1" :label="`Remove card ${index + 1}`" class="text-muted-foreground" @click="removeCard(index)"><Trash2 class="size-4" /></IconButton>
          </div>

          <template v-if="card.mode === 'matching'">
            <div class="grid gap-2 sm:grid-cols-2">
              <Select
                v-if="locations.length"
                :model-value="card.selector.location ?? ANY"
                :options="withAny(locations)"
                label="Location"
                :aria-label="`Location of card ${index + 1}`"
                @update:model-value="(value: string) => setField(index, 'location', value)"
              />
              <p v-else class="flex h-9 items-center text-[13px] text-muted-foreground">No locations reported</p>
              <Select
                v-if="executors.length"
                :model-value="card.selector.executor_kind ?? ANY"
                :options="withAny(executors)"
                label="Executor"
                :aria-label="`Executor of card ${index + 1}`"
                @update:model-value="(value: string) => setField(index, 'executor_kind', value)"
              />
              <p v-else class="flex h-9 items-center text-[13px] text-muted-foreground">No executors reported</p>
            </div>

            <div v-for="(label, labelIndex) in card.selector.labels" :key="labelIndex" class="flex items-center gap-2">
              <Select
                :model-value="label.key"
                :options="asOptions(labelKeys)"
                label="Label"
                :aria-label="`Label key ${labelIndex + 1} of card ${index + 1}`"
                @update:model-value="(value: string) => setLabelKey(index, labelIndex, value)"
              />
              <span class="text-muted-foreground">=</span>
              <Select
                :model-value="label.value"
                :options="asOptions(valuesFor(label.key))"
                :aria-label="`Label value ${labelIndex + 1} of card ${index + 1}`"
                @update:model-value="(value: string) => setLabelValue(index, labelIndex, value)"
              />
              <IconButton :label="`Remove label ${labelIndex + 1} from card ${index + 1}`" class="text-muted-foreground" @click="removeLabel(index, labelIndex)"><Trash2 class="size-4" /></IconButton>
            </div>
            <Button v-if="labelPairs.length" size="sm" variant="ghost" class="h-7 px-2 text-xs" @click="addLabel(index)">
              <Plus class="size-3.5" /> Add label
            </Button>
            <p v-else class="text-[13px] text-muted-foreground">No labels reported</p>
          </template>
        </li>
      </ul>
      <p v-if="nodes.length && cards.length > 1" class="mt-3 text-[13px] font-medium text-foreground">
        Allowed {{ matched }} of {{ nodes.length }} nodes
      </p>
    </section>

    <ul v-if="shownProblems.length" class="list-disc space-y-1 pl-5 text-xs text-destructive">
      <li v-for="problem in shownProblems" :key="problem">{{ problem }}</li>
    </ul>
    <RefusalNote v-if="publishError" :message="publishError" />

    <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border-subtle" :class="props.card ? '-mx-5 -mb-5 px-5 py-3' : 'pt-4'">
      <p class="min-w-0 flex-1 basis-64 type-secondary">
        Existing buckets keep their policies until reassigned
        <DocsLink icon topic="where-data-lives" section="Placement policies" class="ml-0.5" />
      </p>
      <Button size="sm" class="ml-auto" :disabled="publishing || !nodes.length || shownProblems.length > 0" @click="publish">
        <Send class="size-3.5" /> {{ publishing ? 'Publishing…' : 'Publish policy' }}
      </Button>
    </div>
  </div>
</template>
