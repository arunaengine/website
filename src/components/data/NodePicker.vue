<script setup lang="ts">
// Node choice of the bucket list: All nodes or one node. The home node comes
// first, then recently used nodes, then the rest by name.
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Popover from '@/components/ui/Popover.vue'
import { useRealmNodes, type RealmNodeDisplay } from '@/composables/useRealmNodes'
import { Check, ChevronDown, Server } from '@lucide/vue'
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  /** Null: all nodes. */
  modelValue: string | null
  /** Node ids, most recently used first. */
  recent?: string[]
  /** An outline button with a server icon, as in a page header. */
  button?: boolean
  tooltip?: string
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: string | null): void }>()

const { targets, displayName } = useRealmNodes()
const open = ref(false)
const filter = ref('')
// A short list needs no filter field.
const FILTER_FROM = 8

const ordered = computed(() => {
  const recent = props.recent ?? []
  const rank = (node: RealmNodeDisplay) => {
    if (node.isLocal) return -1
    const index = recent.indexOf(node.nodeId)
    return index < 0 ? recent.length : index
  }
  return [...targets.value].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label))
})
const shown = computed(() => {
  const term = filter.value.trim().toLowerCase()
  if (!term) return ordered.value
  return ordered.value.filter(
    (node) => node.label.toLowerCase().includes(term) || node.nodeId.toLowerCase().startsWith(term),
  )
})

// A long list shows one page of nodes at a time.
const PAGE = 20
const page = ref(1)
watch(filter, () => (page.value = 1))
const pages = computed(() => Math.max(1, Math.ceil(shown.value.length / PAGE)))
const pageNodes = computed(() => shown.value.slice((page.value - 1) * PAGE, page.value * PAGE))

function choose(nodeId: string | null) {
  emit('update:modelValue', nodeId)
  open.value = false
  filter.value = ''
}
</script>

<template>
  <Popover v-model:open="open" :tooltip="tooltip">
    <Button v-if="button" variant="outline" size="sm" class="min-w-0 max-w-[16rem]" :aria-label="tooltip ?? 'Node'">
      <Server class="h-4 w-4" aria-hidden="true" />
      <span class="min-w-0 truncate">{{ modelValue ? displayName(modelValue) : 'All nodes' }}</span>
      <ChevronDown class="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
    </Button>
    <button
      v-else
      type="button"
      class="inline-flex min-w-0 max-w-[14rem] items-center gap-1 rounded px-1 py-0.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label="Node"
    >
      <span class="min-w-0 truncate" :title="modelValue ?? undefined">{{ modelValue ? displayName(modelValue) : 'All nodes' }}</span>
      <ChevronDown class="h-3 w-3 shrink-0 opacity-60" />
    </button>
    <template #content>
      <Input
        v-if="targets.length >= FILTER_FROM"
        v-model="filter"
        placeholder="Find a node"
        aria-label="Find a node"
        class="mb-2 h-8 text-xs"
      />
      <ul class="max-h-72 space-y-0.5 overflow-y-auto">
        <li v-if="!filter.trim()">
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-muted"
            @click="choose(null)"
          >
            <span class="flex-1">All nodes</span>
            <Check v-if="!modelValue" class="h-3.5 w-3.5 text-primary" />
          </button>
        </li>
        <li v-for="node in pageNodes" :key="node.nodeId">
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-muted"
            :title="node.nodeId"
            @click="choose(node.nodeId)"
          >
            <span class="min-w-0 flex-1 truncate">{{ node.label }}</span>
            <span v-if="node.isLocal" class="shrink-0 text-muted-foreground">home</span>
            <span v-else-if="!node.reachable" class="shrink-0 text-muted-foreground">not reachable</span>
            <Check v-if="modelValue === node.nodeId" class="h-3.5 w-3.5 shrink-0 text-primary" />
          </button>
        </li>
      </ul>
      <p v-if="!shown.length" class="px-2 py-1.5 text-xs text-muted-foreground">No node matches.</p>
      <div v-if="pages > 1" class="mt-1 flex items-center justify-between gap-2 px-2 text-xs text-muted-foreground">
        <span class="tabular-nums">Page {{ page }} of {{ pages }}</span>
        <span class="flex gap-1">
          <Button variant="outline" size="sm" class="h-6 px-2 text-xs" :disabled="page <= 1" @click="page--">Previous</Button>
          <Button variant="outline" size="sm" class="h-6 px-2 text-xs" :disabled="page >= pages" @click="page++">Next</Button>
        </span>
      </div>
    </template>
  </Popover>
</template>
