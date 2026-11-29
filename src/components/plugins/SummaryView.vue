<script setup lang="ts">
// What an install may do, from the node's summary: its rights in the group, the services it calls,
// what starts it, its secrets and container tasks, with what to weigh before approving first.
import { computed } from 'vue'
import { Box, KeyRound, Link, Play, ShieldCheck } from '@lucide/vue'
import Notice from '@/components/ui/Notice.vue'
import type { InstallSummary } from '@/lib/api/plugins'
import { methodsWord, rightPlace, rightWord, secretKind, secretName, slotName, taskLimits, triggerWord } from '@/lib/plugins/words'
import { truncateMiddle } from '@/lib/utils'

const props = defineProps<{ summary: InstallSummary; group: string; groupName: string }>()

const care = computed(() => [
  ...props.summary.warnings.map((warning) => {
    const named = /use rule of `([^`]+)`/.exec(warning)
    return named ? `A realm admin adds the use rule of ${secretName(named[1]!)} before the plugin can use it.` : 'A realm admin adds a use rule before the plugin can use a shared secret.'
  }),
  ...props.summary.secrets.filter((line) => line.value).map((line) => `The plugin code can read the value of ${secretName(line.secret)}.`),
  ...props.summary.tasks.filter((task) => task.open_network).map((task) => `The task ${task.name} has an open network. Its container can send anything it reads anywhere.`),
])

const sections = computed(() => [
  {
    key: 'rights', icon: ShieldCheck, title: `Rights in ${props.groupName}`,
    items: props.summary.permissions.map((line) => ({ main: rightWord(line.permission), sub: `${line.required ? 'Required' : 'Optional'}. ${line.granted.length ? rightPlace(line.granted, props.group, props.groupName) : 'Not granted yet'}.`, mono: false })),
  },
  {
    key: 'services', icon: Link, title: 'Services it calls',
    items: props.summary.connections.map((line) => ({ main: line.url, sub: `${methodsWord(line.methods)}.${line.granted ? '' : ' Not granted.'}${line.stored ? ' Whole answers may be stored in buckets.' : ''}`, mono: true })),
  },
  { key: 'starts', icon: Play, title: 'Starts', items: props.summary.triggers.map((kind) => ({ main: triggerWord(kind), sub: '', mono: false })) },
  {
    key: 'secrets', icon: KeyRound, title: 'Secrets',
    items: props.summary.secrets.map((line) => ({ main: `${slotName(line.slot)} uses ${secretName(line.secret)}`, sub: `${secretKind(line.kind)}. ${line.value ? 'The plugin code reads its value.' : 'The node adds it to requests; the code never sees it.'}`, mono: false })),
  },
  {
    key: 'tasks', icon: Box, title: 'Container tasks on the node',
    items: props.summary.tasks.map((task) => ({ main: truncateMiddle(task.image, 30, 18), sub: `${task.name}: ${taskLimits(task)}`, mono: true, title: task.image })),
  },
].filter((section) => section.items.length))
</script>

<template>
  <div class="space-y-4">
    <Notice v-if="care.length" tone="warning" title="Before you approve" :lines="care" />
    <div class="grid gap-x-6 gap-y-4 md:grid-cols-2">
      <section v-for="section in sections" :key="section.key" :aria-label="section.title">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold text-foreground"><component :is="section.icon" class="size-4 text-muted-foreground" aria-hidden="true" />{{ section.title }}</h3>
        <ul class="mt-2 space-y-2">
          <li v-for="(item, index) in section.items" :key="index" class="flex flex-col gap-0.5 text-[13px]">
            <span :class="item.mono ? 'break-all font-mono text-xs' : 'text-foreground'" :title="'title' in item ? String(item.title) : undefined">{{ item.main }}</span>
            <small v-if="item.sub" class="text-xs text-muted-foreground">{{ item.sub }}</small>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
