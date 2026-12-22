<script setup lang="ts">
// One wire of the workflow in the shared centered modal: the ports it joins with their EDAM
// formats, how the data flows over it, what the check found, and the data conditions the user
// asserts for it.
import { Cable } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import ExternalLink from '@/components/ui/ExternalLink.vue'
import Notice from '@/components/ui/Notice.vue'
import {
  disconnect,
  isInputNode,
  setAsserts,
  type ComposedModel,
  type ModelCheck,
} from '@/lib/workflows/composedModel'
import {
  conditionText,
  formatLabel,
  sameCondition,
  termId,
  termIri,
  type Condition,
  type EdamHierarchy,
  type Flow,
} from '@/lib/workflows/portCompat'
import type { CanvasEdge } from './nodeData'

const props = defineProps<{ open: boolean; model: ComposedModel; check: ModelCheck; edge: CanvasEdge | null; editable: boolean; edam?: EdamHierarchy }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'apply', model: ComposedModel): void }>()

const wire = computed(() => (props.edge?.data.wire ? props.model.edges.find((entry) => entry.id === props.edge!.data.wire) ?? null : null))
const result = computed(() => (wire.value ? props.check.edges.get(wire.value.id) ?? null : null))

const source = computed(() => {
  const from = wire.value?.from ?? (props.edge ? { node: props.edge.source, port: props.edge.sourceHandle.replace(/^out:/, '') } : null)
  if (!from) return null
  const input = isInputNode(from.node) ? props.model.inputs.find((entry) => entry.id === from.node) : null
  if (input) return { label: `Input ${input.name}`, formats: input.formats, cardinality: input.pair ? 'pair' : input.list ? 'list' : 'one' }
  const port = props.model.steps.find((step) => step.id === from.node)?.card?.outputs.find((entry) => entry.name === from.port)
  const formats = port?.format && 'terms' in port.format ? port.format.terms : []
  const follows = port?.format && 'follows' in port.format ? port.format.follows : null
  return { label: `${from.node}/${from.port}`, formats, follows, cardinality: port?.cardinality ?? 'one' }
})

const targetPort = computed(() => {
  const to = wire.value?.to
  return to ? props.model.steps.find((step) => step.id === to.node)?.card?.inputs.find((entry) => entry.name === to.port) ?? null : null
})
const target = computed(() => {
  if (wire.value) return { label: `${wire.value.to.node}/${wire.value.to.port}`, formats: targetPort.value?.formats ?? [], cardinality: targetPort.value?.cardinality ?? 'one' }
  return props.edge?.data.output ? { label: `Output ${props.edge.data.output}`, formats: [], cardinality: 'one' } : null
})

const FLOWS: Record<Flow, string> = {
  plain: 'The step runs once on this data.',
  scatter: 'The step runs once per item; its outputs become lists that keep each sample id.',
  gather: 'The items of all samples arrive as one list; each keeps its sample id.',
}
const flow = computed<Flow>(() => result.value?.flow ?? props.edge?.data.flow ?? 'plain')

// The conditions the port needs, and those asserted already.
const candidates = computed<Condition[]>(() => {
  const found: Condition[] = [...(targetPort.value?.conditions ?? [])]
  for (const condition of wire.value?.asserts ?? []) if (!found.some((entry) => sameCondition(entry, condition))) found.push(condition)
  return found
})
const asserted = ref<Condition[]>([])
watch(() => [props.open, wire.value?.id], () => (asserted.value = [...(wire.value?.asserts ?? [])]), { immediate: true })
const fromInput = computed(() => Boolean(wire.value && isInputNode(wire.value.from.node)))

function toggle(condition: Condition, on: boolean) {
  asserted.value = on ? [...asserted.value, condition] : asserted.value.filter((entry) => !sameCondition(entry, condition))
}

function apply() {
  if (wire.value) emit('apply', setAsserts(props.model, wire.value.id, asserted.value))
  emit('update:open', false)
}

function remove() {
  if (wire.value) emit('apply', disconnect(props.model, wire.value.id))
  else if (props.edge?.data.output) {
    const name = props.edge.data.output
    emit('apply', { ...props.model, outputs: props.model.outputs.map((entry) => (entry.name === name ? { ...entry, from: null } : entry)) })
  }
  emit('update:open', false)
}

const FIT_TEXT = { fits: 'Fits', unknown: 'Not checked', does_not_fit: 'Does not fit' } as const
const FIT_VARIANT = { fits: 'success', unknown: 'warn', does_not_fit: 'destructive' } as const
</script>

<template>
  <DetailDialog :open="open" fit @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle :icon="Cable" class="font-sans tracking-normal text-base font-semibold text-foreground">Wire</DialogTitle>
      <DialogDescription v-if="source && target" class="mt-1 truncate font-mono text-xs text-muted-foreground">{{ source.label }} to {{ target.label }}</DialogDescription>
    </template>

    <div class="space-y-5">
      <div class="grid gap-4 sm:grid-cols-2">
        <section v-for="end in [{ title: 'From', value: source }, { title: 'To', value: target }]" :key="end.title" class="space-y-1.5">
          <h3 class="text-xs font-semibold text-foreground">{{ end.title }}</h3>
          <p class="truncate font-mono text-xs text-foreground">{{ end.value?.label ?? '-' }}</p>
          <p class="text-xs text-muted-foreground">Cardinality: {{ end.value?.cardinality ?? 'one' }}</p>
          <ul v-if="end.value?.formats.length" class="space-y-0.5 text-xs">
            <li v-for="format in end.value.formats" :key="format" class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs font-normal text-muted-foreground">{{ formatLabel(format, edam) }}</span>
              <ExternalLink :href="termIri(format)" :label="termId(format)" class="truncate font-mono text-[11px]" />
            </li>
          </ul>
          <p v-else-if="end.title === 'From' && source && 'follows' in source && source.follows" class="text-xs text-muted-foreground">Format follows input {{ source.follows }}</p>
          <p v-else class="text-xs text-muted-foreground">Any format</p>
        </section>
      </div>

      <section class="space-y-1.5">
        <h3 class="text-xs font-semibold text-foreground">Data flow</h3>
        <div class="flex items-center gap-2 text-xs">
          <Badge :variant="flow === 'plain' ? 'outline' : 'accent'" size="sm">{{ flow === 'plain' ? 'One run' : flow === 'scatter' ? 'Scatter' : 'Gather' }}</Badge>
          <span class="text-muted-foreground">{{ FLOWS[flow] }}</span>
        </div>
      </section>

      <section v-if="result" class="space-y-1.5">
        <h3 class="flex items-center gap-2 text-xs font-semibold text-foreground">
          Check <Badge :variant="FIT_VARIANT[result.fit]" size="sm">{{ FIT_TEXT[result.fit] }}</Badge>
        </h3>
        <ul v-if="result.findings.length" class="space-y-1 text-xs">
          <li v-for="(finding, index) in result.findings" :key="index" :class="finding.fit === 'does_not_fit' ? 'text-destructive' : finding.fit === 'unknown' ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground'">
            {{ finding.reason }}
          </li>
        </ul>
      </section>

      <section v-if="wire && !fromInput && editable && candidates.length" class="space-y-1.5">
        <h3 class="text-xs font-semibold text-foreground">Asserted data conditions</h3>
        <p class="text-xs text-muted-foreground">Assert only what you know of the data on this wire.</p>
        <label v-for="condition in candidates" :key="JSON.stringify(condition)" class="flex items-center gap-2 text-xs text-foreground">
          <input
            type="checkbox"
            class="size-3.5 accent-primary"
            :checked="asserted.some((entry) => sameCondition(entry, condition))"
            @change="(event: Event) => toggle(condition, (event.target as HTMLInputElement).checked)"
          />
          The data {{ conditionText(condition) }}
        </label>
      </section>
      <section v-else-if="wire && !editable && wire.asserts.length" class="space-y-1.5">
        <h3 class="text-xs font-semibold text-foreground">Asserted data conditions</h3>
        <ul class="space-y-0.5 text-xs text-foreground">
          <li v-for="condition in wire.asserts" :key="JSON.stringify(condition)">The data {{ conditionText(condition) }}</li>
        </ul>
      </section>
      <Notice v-else-if="wire && fromInput" tone="info">Conditions of a workflow input are not asserted on its wires.</Notice>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <Button v-if="editable" variant="ghost" size="sm" class="text-destructive" @click="remove">Remove wire</Button>
        <div class="ml-auto flex gap-2">
          <Button variant="outline" size="sm" @click="emit('update:open', false)">{{ editable ? 'Cancel' : 'Close' }}</Button>
          <Button v-if="editable && wire" size="sm" @click="apply">Done</Button>
        </div>
      </div>
    </template>
  </DetailDialog>
</template>
