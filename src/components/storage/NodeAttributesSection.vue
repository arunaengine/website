<script setup lang="ts">
// Location and labels of one node, the attributes placement policy conditions
// match on. They were set when the node joined; changing one makes that node
// re-check every copy it holds.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import IconButton from '@/components/ui/IconButton.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAruna } from '@/composables/useAruna'
import { usePlacement } from '@/composables/usePlacement'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { apiErrorMessage, type RealmNodeLabel } from '@/lib/api'
import { MapPinned, Plus, Save, Trash2, TriangleAlert } from '@lucide/vue'

const { loadInfo, realmInfo } = useAruna()
const { busy, mutateRealmPlacement } = usePlacement()
const realmNodes = useRealmNodes()

const selected = ref('')
const location = ref('')
const labels = ref<RealmNodeLabel[]>([])
const saveError = ref<string | null>(null)
const saveMessage = ref<string | null>(null)
// The node whose save is on its way; the placement busy flag is shared with other controls.
const saving = ref<string | null>(null)
// Each save has its number; choosing a node makes the ones before it stale.
let saveRun = 0

// Placement attributes belong to the realm's nodes; a device is its owner's computer.
const nodes = computed(() => (realmInfo.value?.nodes ?? []).filter((node) => node.kind !== 'user'))
const options = computed(() =>
  nodes.value.map((node) => ({ value: node.node_id, label: realmNodes.displayName(node.node_id) })),
)
const node = computed(() => nodes.value.find((entry) => entry.node_id === selected.value) ?? null)
const stored = computed(() => ({
  location: node.value?.placement?.location ?? '',
  labels: Object.entries(node.value?.info?.labels ?? {}).map(([key, value]) => ({ key, value })),
}))
const dirty = computed(
  () =>
    location.value !== stored.value.location
    || JSON.stringify(labels.value) !== JSON.stringify(stored.value.labels),
)

function reset() {
  location.value = stored.value.location
  labels.value = stored.value.labels.map((label) => ({ ...label }))
  saveError.value = null
  saveMessage.value = null
}

watch(nodes, (list) => {
  if (!selected.value && list.length) selected.value = list[0].node_id
}, { immediate: true })
watch(selected, reset, { immediate: true })
// Another node starts without the wait and the result of the one before.
watch(selected, () => {
  saving.value = null
  saveRun++
})

async function save() {
  if (!node.value || !dirty.value || busy.value || saving.value) return
  const nodeId = node.value.node_id
  const run = ++saveRun
  const current = () => run === saveRun
  saveError.value = null
  saveMessage.value = null
  saving.value = nodeId
  try {
    await mutateRealmPlacement({
      mutation: 'set_node_attributes',
      node_id: nodeId,
      location: location.value.trim(),
      labels: labels.value
        .map((label) => ({ key: label.key.trim(), value: label.value.trim() }))
        .filter((label) => label.key),
    })
    await loadInfo().catch(() => undefined)
    if (current()) saveMessage.value = 'Saved. That node now re-checks the copies it holds.'
  } catch (error) {
    if (current()) saveError.value = apiErrorMessage(error)
  } finally {
    if (current()) saving.value = null
  }
}
</script>

<template>
  <section>
    <SectionHeading title="Node attributes" :icon="MapPinned" :level="3" info="The location and the labels that placement rules match on.">
      <template v-if="$slots.actions" #actions><slot name="actions" /></template>
    </SectionHeading>
    <div class="surface">
      <div class="space-y-4 px-5 py-4">
        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label class="text-xs font-medium text-foreground">Node</label>
            <Select
              v-model="selected"
              :options="options"
              class="mt-1"
              :disabled="busy"
              aria-label="Node whose attributes to edit"
            />
          </div>
          <div>
            <label for="node-location" class="text-xs font-medium text-foreground">Location</label>
            <Input
              id="node-location"
              v-model="location"
              class="mt-1"
              placeholder="No location"
              :disabled="busy"
            />
          </div>
        </div>

        <div>
          <div class="flex min-h-8 items-center justify-between gap-2">
            <span class="text-xs font-medium text-foreground">Labels <span v-if="!labels.length" class="ml-2 font-normal text-muted-foreground">None</span></span>
            <Button size="sm" variant="outline" :disabled="busy" @click="labels.push({ key: '', value: '' })">
              <Plus class="size-3.5" /> Add label
            </Button>
          </div>
          <div v-if="labels.length" class="mt-1.5 space-y-1.5">
            <div v-for="(label, index) in labels" :key="index" class="flex items-center gap-2">
              <Input v-model="label.key" class="font-mono text-xs" placeholder="key" :aria-label="`Label key ${index + 1}`" />
              <span class="text-muted-foreground">=</span>
              <Input v-model="label.value" class="font-mono text-xs" placeholder="value" :aria-label="`Label value ${index + 1}`" />
              <IconButton :label="`Remove label ${index + 1}`" class="text-muted-foreground" :disabled="busy" @click="labels.splice(index, 1)"><Trash2 class="size-4" /></IconButton>
            </div>
          </div>
        </div>

        <RefusalNote v-if="saveError" :message="saveError" />
      </div>

      <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border-subtle px-5 py-3">
        <p v-if="saveMessage" class="min-w-0 flex-1 basis-64 text-[13px] leading-[18px] text-status-ok" role="status">{{ saveMessage }}</p>
        <p v-else class="flex min-w-0 flex-1 basis-64 items-center gap-2 type-secondary">
          <TriangleAlert class="size-4 shrink-0 text-status-warn" aria-hidden="true" /> After a change the node withholds copies that no longer fit
        </p>
        <div class="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" :disabled="!dirty || busy" @click="reset">Reset</Button>
          <Button size="sm" :disabled="!dirty || busy || saving !== null" :aria-busy="saving === selected" @click="save">
            <Spinner v-if="saving === selected" label="Saving the attributes" class="text-current" /><Save v-else class="size-3.5" /> Save
          </Button>
        </div>
      </div>
    </div>
  </section>
</template>
