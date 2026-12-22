<script setup lang="ts">
// One tool step on the canvas: its tool and language, typed input ports on the left and output
// ports on the right, the scatter and deterministic badges, and an always visible Configure.
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { Workflow, Wrench } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import IconTile from '@/components/ui/IconTile.vue'
import { languageLabel } from '@/lib/api/workflows'
import CardConfigure from './CardConfigure.vue'
import PortPills from './PortPills.vue'
import { FLOW_IN, FLOW_OUT, handleIn, handleOut, type StepNodeData } from './nodeData'

const props = defineProps<{ data: StepNodeData; subworkflow?: boolean }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()

const frame = computed(() => [
  props.subworkflow ? 'border-dashed' : '',
  props.data.fit === 'does_not_fit' ? 'border-destructive/70' : props.data.fit === 'unknown' ? 'border-amber-500/70' : '',
])
</script>

<template>
  <div class="surface w-[260px] text-left" :class="frame" :data-step="data.id">
    <div class="relative border-b border-border-subtle px-3 py-2">
      <template v-if="data.flow">
        <Handle :id="FLOW_IN" type="target" :position="Position.Left" :connectable="false" />
        <Handle :id="FLOW_OUT" type="source" :position="Position.Right" :connectable="false" />
      </template>
      <div class="flex items-center gap-2">
        <IconTile :icon="subworkflow ? Workflow : Wrench" tone="aqua" size="xs" />
        <p class="min-w-0 flex-1 truncate text-xs font-semibold text-foreground" :title="data.title">{{ data.title }}</p>
        <CardConfigure v-if="data.editable" @click.stop="emit('configure', data.id)" />
      </div>
      <p class="mt-1.5 truncate font-mono text-[11px] text-muted-foreground" :title="`${data.tool}${data.version ? `@${data.version}` : ''}`">
        {{ data.tool }}<template v-if="data.version">@{{ data.version }}</template>
      </p>
      <p v-if="subworkflow || data.language" class="truncate text-[11px] text-muted-foreground">{{ [subworkflow ? 'Subworkflow' : '', data.language ? languageLabel(data.language) : ''].filter(Boolean).join(', ') }}</p>
      <div v-if="data.scatter || data.cached || data.unknownTool" class="mt-1.5 flex flex-wrap gap-1">
        <Badge v-if="data.scatter" variant="accent" size="sm" title="Runs once per item of a list">Scatter</Badge>
        <Badge v-if="data.cached" variant="success" size="sm" title="Runs without network; its results are reused when the inputs repeat">Deterministic</Badge>
        <Badge v-if="data.unknownTool" variant="destructive" size="sm">Unknown tool</Badge>
      </div>
    </div>
    <ul v-if="data.inputs.length" class="py-1" aria-label="Inputs">
      <li v-for="port in data.inputs" :key="port.name" class="relative flex items-center gap-1.5 py-0.5 pl-3 pr-2 text-[11px]">
        <Handle :id="handleIn(port.name)" type="target" :position="Position.Left" :connectable="data.editable" />
        <span class="min-w-0 flex-1 truncate font-mono text-foreground" :title="port.name">{{ port.name }}</span>
        <PortPills :port="port" />
      </li>
    </ul>
    <ul v-if="data.outputs.length" class="border-t border-border-subtle py-1" aria-label="Outputs">
      <li v-for="port in data.outputs" :key="port.name" class="relative flex items-center gap-1.5 py-0.5 pl-2 pr-3 text-[11px]">
        <PortPills :port="port" />
        <span class="min-w-0 flex-1 truncate text-right font-mono text-foreground" :title="port.name">{{ port.name }}</span>
        <Handle :id="handleOut(port.name)" type="source" :position="Position.Right" :connectable="data.editable" />
      </li>
    </ul>
  </div>
</template>
