<script setup lang="ts">
// The parts of a workflow besides its tools, beside the tool palette: triggers, conditions,
// workflows to run as a step and follow-up steps. Each Add opens the part's form.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Spinner from '@/components/ui/Spinner.vue'
import type { AutomationStage, CheckKind, TriggerKind } from '@/lib/api/automations'
import { CONDITION_LINES, CONDITION_NAMES, STEP_NAMES, TRIGGER_LINES, TRIGGER_NAMES } from '@/lib/automations/words'
import type { ChoiceState } from '@/composables/useStudioChoices'
import { CONDITION_ICONS, STEP_ICONS, TRIGGER_ICONS } from './icons'
import { CONDITION_KINDS, FOLLOW_KINDS, TRIGGER_KINDS, type WorkflowChoice } from './parts'
import { ChevronDown, ChevronRight, Filter, ListChecks, Workflow, Zap } from '@lucide/vue'

const props = defineProps<{
  workflows: readonly WorkflowChoice[]
  workflowState: ChoiceState
  /** Applets must be on for the Applet trigger. */
  applets: boolean
}>()
const emit = defineEmits<{
  (e: 'trigger', kind: TriggerKind): void
  (e: 'condition', kind: CheckKind): void
  (e: 'stage', kind: AutomationStage['kind'], workflow?: string): void
}>()

type Section = 'triggers' | 'conditions' | 'workflows' | 'follow'
const open = ref<Set<Section>>(new Set(['triggers']))
function toggle(section: Section) {
  const next = new Set(open.value)
  if (next.has(section)) next.delete(section)
  else next.add(section)
  open.value = next
}
const triggers = computed(() => TRIGGER_KINDS.filter((kind) => kind !== 'applet_submission' || props.applets))
const text = ref('')
const page = ref(1)
const pageSize = ref(10)
const found = computed(() => props.workflows.filter((entry) => entry.name.toLowerCase().includes(text.value.trim().toLowerCase())))
const shown = computed(() => found.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const SECTIONS: Array<{ key: Section; title: string; icon: typeof Zap }> = [
  { key: 'triggers', title: 'Triggers', icon: Zap },
  { key: 'conditions', title: 'Conditions', icon: Filter },
  { key: 'workflows', title: 'Workflows', icon: Workflow },
  { key: 'follow', title: 'Follow-up steps', icon: ListChecks },
]
const counts = computed<Record<Section, number | null>>(() => ({
  triggers: triggers.value.length,
  conditions: CONDITION_KINDS.length,
  workflows: props.workflowState === 'ready' ? props.workflows.length : null,
  follow: FOLLOW_KINDS.length,
}))
</script>

<template>
  <div class="surface divide-y divide-border" aria-label="Parts" data-studio-parts>
    <section v-for="section in SECTIONS" :key="section.key">
      <button type="button" class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-foreground hover:bg-accent/40" :aria-expanded="open.has(section.key)" @click="toggle(section.key)">
        <component :is="section.icon" class="size-4 text-muted-foreground" aria-hidden="true" />
        <span class="flex-1">{{ section.title }}</span>
        <span v-if="counts[section.key] !== null" class="text-xs tabular-nums text-muted-foreground">{{ counts[section.key] }}</span>
        <component :is="open.has(section.key) ? ChevronDown : ChevronRight" class="size-4 text-muted-foreground" aria-hidden="true" />
      </button>
      <ul v-if="open.has(section.key) && section.key === 'triggers'" class="space-y-1 px-2 pb-2">
        <li v-for="kind in triggers" :key="kind">
          <button type="button" class="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent/40" :aria-label="`Add ${TRIGGER_NAMES[kind]}`" @click="emit('trigger', kind)">
            <component :is="TRIGGER_ICONS[kind]" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span><span class="block text-xs font-medium text-foreground">{{ TRIGGER_NAMES[kind] }}</span><span class="block text-[11px] text-muted-foreground">{{ TRIGGER_LINES[kind] }}</span></span>
          </button>
        </li>
      </ul>
      <ul v-else-if="open.has(section.key) && section.key === 'conditions'" class="space-y-1 px-2 pb-2">
        <li v-for="kind in CONDITION_KINDS" :key="kind">
          <button type="button" class="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent/40" :aria-label="`Add ${CONDITION_NAMES[kind]}`" @click="emit('condition', kind)">
            <component :is="CONDITION_ICONS[kind]" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span><span class="block text-xs font-medium text-foreground">{{ CONDITION_NAMES[kind] }}</span><span class="block text-[11px] text-muted-foreground">{{ CONDITION_LINES[kind] }}</span></span>
          </button>
        </li>
      </ul>
      <div v-else-if="open.has(section.key) && section.key === 'workflows'" class="space-y-1 px-2 pb-2">
        <p v-if="workflowState === 'loading'" class="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground"><Spinner class="size-3.5" /> Loading workflows</p>
        <p v-else-if="workflowState === 'failed'" class="px-2 py-1.5 text-xs text-muted-foreground">The workflows could not be read.</p>
        <template v-else>
          <Input v-if="workflows.length > 10" v-model="text" class="h-8 text-xs" placeholder="Search workflows" aria-label="Search workflows" @update:model-value="page = 1" />
          <p v-if="!found.length" class="px-2 py-1.5 text-xs text-muted-foreground">{{ workflows.length ? 'No workflow matches.' : 'This group has no other workflow yet.' }}</p>
          <Button v-for="entry in shown" :key="entry.id" variant="ghost" class="h-auto w-full justify-start px-2 py-1.5 text-left" :aria-label="`Run ${entry.name} as a step`" @click="emit('stage', 'run', entry.id)">
            <Workflow class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0"><span class="block truncate text-xs font-medium">{{ entry.name }}</span><span class="block text-[11px] font-normal text-muted-foreground">Newest version {{ entry.latest }}</span></span>
          </Button>
          <ListPager v-if="found.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="found.length" />
        </template>
      </div>
      <ul v-else-if="open.has(section.key) && section.key === 'follow'" class="space-y-1 px-2 pb-2">
        <li v-for="kind in FOLLOW_KINDS" :key="kind">
          <button type="button" class="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent/40" :aria-label="`Add ${STEP_NAMES[kind]}`" @click="emit('stage', kind)">
            <component :is="STEP_ICONS[kind]" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="block text-xs font-medium text-foreground">{{ STEP_NAMES[kind] }}</span>
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>
