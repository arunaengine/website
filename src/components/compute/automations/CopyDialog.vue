<script setup lang="ts">
// Choosing a workflow of the group to start from a copy of: its tools, triggers, conditions, steps and limits.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Spinner from '@/components/ui/Spinner.vue'
import type { ChoiceState, CopySource } from '@/composables/useStudioChoices'
import PartDialog from './PartDialog.vue'
import { Copy } from '@lucide/vue'

const props = defineProps<{ open: boolean; workflows: readonly CopySource[]; state: ChoiceState; missing?: readonly string[] }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'choose', source: CopySource): void }>()

const text = ref('')
const page = ref(1)
const pageSize = ref(10)
const found = computed(() => props.workflows.filter((entry) => entry.name.toLowerCase().includes(text.value.trim().toLowerCase())))
const shown = computed(() => found.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
</script>

<template>
  <PartDialog :open="open" title="Start from a copy" :icon="Copy" description="The copy keeps the tools, triggers, conditions, steps and limits. It starts nothing until it is saved and a group admin approves it." @update:open="(value: boolean) => emit('update:open', value)">
    <p v-if="state === 'loading'" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner class="size-3.5" /> Loading workflows</p>
    <p v-else-if="state === 'failed'" class="text-xs text-muted-foreground">The workflows could not be read.</p>
    <template v-else>
      <p v-if="missing?.length" class="text-xs text-muted-foreground">No answer from {{ missing.join(', ') }}. Workflows held there are not listed.</p>
      <Input v-model="text" placeholder="Search workflows" aria-label="Search workflows" @update:model-value="page = 1" />
      <p v-if="!found.length" class="text-xs text-muted-foreground">{{ workflows.length ? 'No workflow matches.' : 'This group has no workflow yet.' }}</p>
      <ul class="divide-y divide-border-subtle rounded-md border border-border">
        <li v-for="entry in shown" :key="entry.id" class="flex items-center justify-between gap-3 px-3 py-2">
          <span class="min-w-0 truncate text-sm" :title="entry.name">{{ entry.name }}</span>
          <Button variant="outline" size="sm" :aria-label="`Copy ${entry.name}`" @click="emit('choose', entry); emit('update:open', false)">Copy</Button>
        </li>
      </ul>
      <ListPager v-if="found.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="found.length" />
    </template>
  </PartDialog>
</template>
