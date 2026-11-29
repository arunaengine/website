<script setup lang="ts">
// The conditions on the Studio's canvas: each with its sentence and whether it holds now, whether
// all or one must hold, and Add condition. A row opens its form; nothing here changes by itself.
import { Handle, Position } from '@vue-flow/core'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconTile from '@/components/ui/IconTile.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import { FLOW_IN, FLOW_OUT, type ConditionsNodeData } from '@/components/compute/workflows/nodeData'
import { CONDITION_LINES, CONDITION_NAMES } from '@/lib/automations/words'
import { CONDITION_KINDS } from './parts'
import { CONDITION_ICONS } from './icons'
import { Filter, Plus } from '@lucide/vue'

defineProps<{ data: ConditionsNodeData }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
const MODES = [{ value: 'all', label: 'All hold' }, { value: 'any', label: 'One holds' }]
</script>

<template>
  <div class="surface w-[300px] text-left" data-conditions>
    <div class="relative flex items-center gap-2 border-b border-border px-3 py-2">
      <Handle :id="FLOW_IN" type="target" :position="Position.Left" :connectable="false" />
      <IconTile :icon="Filter" size="sm" />
      <div class="min-w-0 flex-1">
        <p class="text-xs font-semibold text-foreground">Conditions</p>
        <p class="text-[11px] text-muted-foreground">{{ !data.rows.length ? 'None yet' : data.mode === 'any' ? 'One must hold' : 'All must hold' }}</p>
      </div>
      <Handle :id="FLOW_OUT" type="source" :position="Position.Right" :connectable="false" />
    </div>
    <p v-if="!data.rows.length" class="px-3 py-2 text-xs text-muted-foreground">No conditions. Every start goes ahead.</p>
    <ul v-else class="space-y-1.5 p-2" aria-label="Conditions">
      <li v-for="row in data.rows" :key="row.key">
        <button
          type="button"
          class="nodrag flex w-full items-start gap-2 rounded-md border border-border bg-card px-2 py-1.5 text-left hover:bg-accent/40"
          :aria-label="`${data.editable ? 'Change' : 'Details of'} ${row.title}`"
          @click.stop="emit('configure', row.key)"
        >
          <component :is="CONDITION_ICONS[row.conditionKind]" class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <span class="block text-xs font-medium text-foreground">{{ row.title }}</span>
            <span class="block text-[11px] text-muted-foreground">{{ row.line }}</span>
            <Badge v-if="row.test" :variant="row.test.held ? 'success' : 'warn'" size="sm" class="mt-1" :title="row.test.why">
              {{ row.test.held ? 'Holds now' : 'Does not hold now' }}
            </Badge>
          </span>
        </button>
      </li>
    </ul>
    <div v-if="data.showMode" class="flex items-center gap-2 border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
      Goes ahead when
      <OptionToggle
        class="nodrag"
        :model-value="data.mode"
        :options="MODES"
        aria-label="Goes ahead when"
        @update:model-value="(mode: string) => data.editable && emit('configure', `mode:${mode}`)"
      />
    </div>
    <div v-if="data.editable" class="border-t border-border px-3 py-1.5">
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="outline" size="sm" class="nodrag h-7 w-full text-xs"><Plus class="size-3.5" /> Add condition</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" class="w-72 p-1.5">
          <DropdownMenuItem v-for="kind in CONDITION_KINDS" :key="kind" class="cursor-pointer items-start gap-2.5" @click="emit('configure', `condition-new:${kind}`)">
            <component :is="CONDITION_ICONS[kind]" class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span><span class="block text-sm">{{ CONDITION_NAMES[kind] }}</span><span class="block text-xs text-muted-foreground">{{ CONDITION_LINES[kind] }}</span></span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </div>
</template>
