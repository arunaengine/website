<script setup lang="ts">
// What a workflow needs, read from its input schema: each required value with its type, then the
// optional parameters. `compact` names only how many optional ones there are.
import { computed } from 'vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListPager from '@/components/ui/ListPager.vue'
import { FileInput } from '@lucide/vue'
import { usePagedList } from '@/composables/usePagedList'
import { formatLabel } from '@/lib/workflows/portCompat'
import { buildForm, fieldKind, isOutputPathField, takesText, type FieldKind, type FormField, type Schema } from '@/lib/workflows/schemaForm'

const props = defineProps<{ schema: Schema; compact?: boolean }>()

const KIND_LABEL: Record<FieldKind, string> = {
  object: 'Group',
  array: 'List',
  choice: 'Choice',
  boolean: 'Yes or no',
  integer: 'Whole number',
  number: 'Number',
  string: 'Text',
  file: 'File',
  directory: 'Folder',
  path: 'File or folder',
  pattern: 'File pattern',
  'sample-sheet': 'Sample sheet',
  any: 'Value',
}

const form = computed<FormField | null>(() => {
  try {
    return buildForm(props.schema)
  } catch {
    return null
  }
})
// Required values through required groups, as the launch page asks for them.
const required = computed(() => {
  const found: FormField[] = []
  const walk = (field: FormField) => field.children.filter((child) => child.required).forEach((child) => (child.kind === 'object' ? walk(child) : found.push(child)))
  if (form.value) walk(form.value)
  return found
})
const optional = computed(() => form.value?.children.filter((child) => !child.required) ?? [])
const pager = usePagedList(optional)

const DATA: ReadonlySet<FieldKind> = new Set(['file', 'directory', 'path'])
const typeOf = (field: FormField) => {
  if (isOutputPathField(field)) return 'Output folder'
  const kind = field.kind === 'array' && field.items ? fieldKind(field.items) : field.kind
  return DATA.has(kind) ? takesText(field, formatLabel) : KIND_LABEL[field.kind]
}
const shown = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))
</script>

<template>
  <div class="space-y-3 text-sm" data-input-summary>
    <p v-if="!form" class="text-xs text-muted-foreground">Input schema unavailable</p>
    <p v-else-if="!required.length && !optional.length" class="text-xs text-muted-foreground">No inputs</p>
    <template v-else>
      <p v-if="!required.length" class="text-xs text-muted-foreground">Nothing is required.</p>
      <ul v-else class="divide-y divide-border-subtle" data-required>
        <li v-for="field in required" :key="field.pointer" class="flex items-center gap-3 py-2">
          <IconTile v-if="!compact" :icon="FileInput" size="sm" class="self-start" />
          <div class="min-w-0 flex-1 space-y-0.5">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-medium text-foreground">{{ field.title }}</span>
            <span v-if="field.name.toLowerCase() !== (field.title ?? '').toLowerCase()" class="font-mono text-xs text-muted-foreground">{{ field.name }}</span>
            <span class="text-xs text-muted-foreground">{{ typeOf(field) }}</span>
          </div>
          <p v-if="field.description" class="text-xs text-muted-foreground">{{ field.description }}</p>
          <p v-if="field.default !== undefined" class="text-xs text-muted-foreground">Default: <span class="font-mono">{{ shown(field.default) }}</span></p>
          </div>
        </li>
      </ul>
      <p v-if="compact && optional.length" class="text-xs text-muted-foreground" data-optional-count>
        {{ optional.length }} optional {{ optional.length === 1 ? 'parameter' : 'parameters' }}
      </p>
      <details v-else-if="optional.length">
        <summary class="cursor-pointer py-1 text-xs font-medium text-foreground" data-optional-count>
          {{ optional.length }} optional {{ optional.length === 1 ? 'parameter' : 'parameters' }}
        </summary>
        <ul class="divide-y divide-border-subtle text-xs">
          <li v-for="field in pager.shown.value" :key="field.pointer" class="flex flex-wrap items-center gap-2 py-1.5">
            <span class="text-foreground">{{ field.title }}</span>
            <span class="text-xs text-muted-foreground">{{ typeOf(field) }}</span>
            <span v-if="field.default !== undefined" class="text-muted-foreground">Default: <span class="font-mono">{{ shown(field.default) }}</span></span>
          </li>
        </ul>
        <ListPager v-if="pager.paged.value" v-model:page="pager.page.value" v-model:page-size="pager.pageSize.value" :total="pager.total.value" class="border-t border-border-subtle" />
      </details>
    </template>
  </div>
</template>
