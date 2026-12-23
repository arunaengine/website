<script setup lang="ts">
// The files of an approval, one row each: the icon of its kind, the name, where it lies and its size.
// On the card a long name is cut; `whole` gives the name and the place a line of their own.
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import type { ApprovalFile } from '@/lib/assistant/approvalText'

defineProps<{ files: readonly ApprovalFile[]; whole?: boolean }>()
</script>

<template>
  <ul :class="whole ? 'space-y-3' : 'space-y-1.5'">
    <li v-for="(file, index) in files" :key="index" class="flex min-w-0 gap-2" :class="whole ? 'items-start' : 'items-center'" :title="file.name">
      <ObjectIcon :name="file.name" class="size-4" :class="whole ? 'mt-px' : ''" />
      <span v-if="whole" class="min-w-0 text-foreground [overflow-wrap:anywhere]">{{ file.name }}<span v-if="file.hint" class="block text-muted-foreground">{{ file.hint }}</span></span>
      <template v-else>
        <span class="min-w-0 truncate text-foreground">{{ file.name }}</span>
        <span v-if="file.hint" class="min-w-0 flex-1 basis-0 truncate text-muted-foreground">{{ file.hint }}</span>
      </template>
      <span v-if="file.size" class="ml-auto shrink-0 whitespace-nowrap pl-2 tabular-nums text-muted-foreground">{{ file.size }}</span>
    </li>
  </ul>
</template>
