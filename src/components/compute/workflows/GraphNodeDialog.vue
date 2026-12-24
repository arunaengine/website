<script setup lang="ts">
// One card of a workflow graph to read, opened by a click: the tool with its version and language,
// and what each port takes or gives. The card itself shows only its name and version.
import { computed } from 'vue'
import { Code, FileCode, FileInput, FileOutput, GitBranch, History, RotateCcw, Wrench } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import FactTile from '@/components/ui/FactTile.vue'
import { languageLabel } from '@/lib/api/workflows'
import type { CanvasNodeData, PortView } from './nodeData'

/** `hasCode` offers the code of the step, once it is known where that stands. */
const props = defineProps<{ open: boolean; card: CanvasNodeData | null; hasCode?: boolean }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'code'): void }>()
// The code opens after the dialog left: the focus returns to the card then and scrolls the page there.
let asked = false
function askCode() {
  asked = true
  emit('update:open', false)
}
function closed() {
  if (asked) emit('code')
  asked = false
}

const step = computed(() => (props.card?.kind === 'step' || props.card?.kind === 'subworkflow' ? props.card : null))
const title = computed(() => step.value?.title ?? (props.card?.kind === 'input' || props.card?.kind === 'output' ? props.card.name : ''))
const icon = computed(() => (props.card?.kind === 'input' ? FileInput : props.card?.kind === 'output' ? FileOutput : props.card?.kind === 'subworkflow' ? GitBranch : Wrench))
const kind = computed(() => (props.card?.kind === 'input' ? 'Input' : props.card?.kind === 'output' ? 'Output' : step.value?.tool ?? ''))
const ports = computed(() => (step.value
  ? [{ head: 'Inputs', icon: FileInput, ports: step.value.inputs }, { head: 'Outputs', icon: FileOutput, ports: step.value.outputs }]
  : props.card?.kind === 'input' ? [{ head: 'Files', icon: FileInput, ports: [props.card.port] }] : []).filter((group) => group.ports.length))
const COUNTS: Record<PortView['cardinality'], string> = { one: '', pair: 'Pair', list: 'List' }
const takes = (port: PortView) => [...port.formatLabels, port.kindLabel === 'file' ? '' : port.kindLabel === 'directory' ? 'Folder' : port.kindLabel, COUNTS[port.cardinality]].filter(Boolean)
</script>

<template>
  <DetailDialog :open="open && Boolean(card)" fit content-class="sm:max-w-2xl" @update:open="(value: boolean) => emit('update:open', value)" @closed="closed">
    <template #header>
      <DialogTitle :icon="icon">{{ title }}</DialogTitle>
      <DialogDescription class="mt-0.5 text-sm text-muted-foreground">{{ kind }}</DialogDescription>
    </template>
    <template v-if="hasCode" #actions><Button variant="outline" size="sm" @click="askCode"><FileCode class="size-3.5" /> Open code</Button></template>
    <div class="space-y-6" data-graph-card>
      <dl v-if="step" class="grid gap-x-6 gap-y-4 sm:grid-cols-3">
        <FactTile :icon="History" label="Version">{{ step.version || 'Unknown' }}</FactTile>
        <FactTile :icon="Code" label="Language">{{ step.language === 'container' ? 'Container' : step.language ? languageLabel(step.language) : 'Unknown' }}</FactTile>
        <FactTile :icon="RotateCcw" label="Deterministic">{{ step.cached === null ? 'Unknown' : step.cached ? 'Yes' : 'No' }}</FactTile>
      </dl>
      <section v-for="group in ports" :key="group.head">
        <h3 class="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground"><component :is="group.icon" class="size-4 text-tone-neutral" aria-hidden="true" /> {{ group.head }}</h3>
        <ul class="surface divide-y divide-border-subtle text-sm">
          <li v-for="port in group.ports" :key="port.name" class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-2.5">
            <span class="min-w-0 font-mono text-[13px] text-foreground [overflow-wrap:anywhere]">{{ port.name }}</span>
            <span class="flex flex-wrap gap-x-4 text-[13px] text-muted-foreground"><span v-for="part in takes(port)" :key="part">{{ part }}</span></span>
          </li>
        </ul>
      </section>
    </div>
  </DetailDialog>
</template>
