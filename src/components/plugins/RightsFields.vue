<script setup lang="ts">
// One row per right of a plugin: the group's part of the path is fixed text, as in the role builder,
// and only the folder below it is typed. A path the node would refuse is marked before it is sent.
import Input from '@/components/ui/Input.vue'
import type { PermissionLine } from '@/lib/api/plugins'
import { rightWord } from '@/lib/plugins/words'

defineProps<{ lines: PermissionLine[]; group: string; groupName: string; bad?: string | null }>()
const parts = defineModel<Record<string, string>>({ required: true })

function set(permission: string, value: string | number) {
  parts.value = { ...parts.value, [permission]: String(value) }
}
</script>

<template>
  <ul class="space-y-3">
    <li v-for="line in lines" :key="line.permission" class="space-y-1.5">
      <div class="flex items-center justify-between gap-3 text-sm">
        <span class="font-medium text-foreground">{{ rightWord(line.permission) }}</span>
        <span class="text-xs text-muted-foreground">{{ line.required ? 'Required' : 'Optional' }}</span>
      </div>
      <div class="flex min-w-0 items-center gap-2">
        <span class="max-w-[40%] shrink-0 truncate text-[13px] text-muted-foreground" :title="`${group}/`">{{ groupName }}</span>
        <Input
          :model-value="parts[line.permission] ?? ''"
          class="h-8 font-mono text-xs"
          :invalid="bad === line.permission ? 'error' : undefined"
          :aria-invalid="bad === line.permission || undefined"
          :aria-label="`Where in ${groupName}: ${rightWord(line.permission)}`"
          :data-right="line.permission"
          @update:model-value="(value: string | number) => set(line.permission, value)"
        />
      </div>
    </li>
    <li class="text-xs text-muted-foreground">Narrow a right to a folder below the group, such as /meta/** or /data/qc/**. You can only grant rights you hold yourself.</li>
  </ul>
</template>
