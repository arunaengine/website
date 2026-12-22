<script setup lang="ts">
// One tool of the catalog in the shared centered modal: what it is, its image, ports and
// parameters, and the tools of the group that can read one of its outputs, each one click away.
import { computed, ref, shallowRef, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { apiErrorMessage } from '@/lib/api'
import { deleteTool, languageLabel, suggestTools, type CommandBinding, type ToolSummary } from '@/lib/api/workflows'
import { formatLabel, type PortKind } from '@/lib/workflows/portCompat'
import { truncateMiddle } from '@/lib/utils'
import { Plus } from '@lucide/vue'

const props = defineProps<{ open: boolean; tool: ToolSummary | null; groupId: string; editable: boolean }>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'add', tool: ToolSummary): void
  (e: 'show', tool: ToolSummary): void
  (e: 'deleted', tool: ToolSummary): void
}>()

const { sessionEpoch } = useAruna()
const CURATION: Record<string, string> = { curated: 'Curated', imported: 'Imported', unchecked: 'Unchecked' }
const kindText = (kind: PortKind) => (typeof kind === 'string' ? (kind === 'file' ? 'File' : 'Folder') : 'Value')
const formats = (terms: readonly string[] | undefined) => (terms ?? []).map((term) => formatLabel(term)).join(', ')
const outputTerms = (format: ToolSummary['outputs'][number]['format']) => (format && 'terms' in format ? format.terms : [])
const parameters = computed(() => {
  const schema = props.tool?.parameters as { properties?: Record<string, { default?: unknown }> } | null | undefined
  return Object.entries(schema?.properties ?? {}).map(([name, part]) => (part?.default !== undefined ? `${name} (${JSON.stringify(part.default)})` : name))
})
// The command line as uwe builds it (container.rs build_arguments), each input or parameter as <name>.
const word = (text: string) => (/\s/.test(text) || !text ? JSON.stringify(text) : text)
const placed = (name: string, binding: Partial<CommandBinding> | null | undefined) =>
  !binding?.prefix ? `<${name}>` : binding.separate === false ? `${binding.prefix}<${name}>` : `${word(binding.prefix)} <${name}>`
const command = computed(() => {
  const spec = props.tool?.command
  if (!spec?.base?.length) return ''
  const ports = (props.tool?.inputs ?? []) as Array<{ name: string; binding?: CommandBinding | null }>
  const own = (name: string) => ports.find((port) => port.name === name)?.binding ?? spec.bindings?.[name]
  const parts = spec.arguments?.length
    ? spec.arguments.map((part) => {
      if (typeof part === 'string') return word(part)
      const base = own(part.input)
      return placed(part.input, { prefix: part.prefix ?? base?.prefix, separate: part.separate ?? base?.separate ?? true })
    })
    : [
      ...ports.filter((port) => port.binding).map((port) => [port.name, port.binding!] as const),
      ...Object.entries(spec.bindings ?? {}).filter(([name]) => !ports.some((port) => port.name === name && port.binding)),
    ].map((entry, index) => ({ entry, index }))
      .sort((left, right) => (left.entry[1].position ?? 0) - (right.entry[1].position ?? 0) || left.index - right.index)
      .map(({ entry: [name, binding] }) => placed(name, binding))
  return [...spec.base.map(word), ...parts].join(' ')
})

// Deleting a version removes it from every catalog of the groups the person may write.
const confirmDelete = ref(false)
const deleting = ref(false)
const deleteError = ref<string | null>(null)
watch(() => [props.open, props.tool?.tool_id, props.tool?.version], () => {
  confirmDelete.value = false
  deleteError.value = null
})
async function removeVersion() {
  const tool = props.tool
  if (!tool || deleting.value) return
  const epoch = sessionEpoch.value
  deleting.value = true
  deleteError.value = null
  try {
    await deleteTool(tool.tool_id, tool.version, await nodeClientReady(null, epoch))
    if (epoch !== sessionEpoch.value) return
    confirmDelete.value = false
    emit('deleted', tool)
    emit('update:open', false)
  } catch (cause) {
    if (epoch === sessionEpoch.value) deleteError.value = apiErrorMessage(cause)
  } finally {
    deleting.value = false
  }
}

// Tools that read an output of this one, from the node's suggestions for each output port.
const next = shallowRef<Array<{ tool: ToolSummary; port: string; from: string }>>([])
const nextState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const nextError = ref<string | null>(null)
let generation = 0
watch(() => [props.open, props.tool?.tool_id, props.tool?.version, props.groupId] as const, async ([open]) => {
  const id = ++generation
  next.value = []
  nextError.value = null
  const tool = props.tool
  if (!open || !tool || !tool.outputs.length) {
    nextState.value = 'idle'
    return
  }
  nextState.value = 'loading'
  const epoch = sessionEpoch.value
  try {
    const client = await nodeClientReady(null, epoch)
    const answers = await Promise.all(tool.outputs.map(async (output) => (await suggestTools({
      group_id: props.groupId || undefined,
      direction: 'next',
      kind: output.kind,
      cardinality: output.cardinality,
      formats: outputTerms(output.format),
      limit: 20,
    }, client)).filter((entry) => entry.fit !== 'does_not_fit').map((entry) => ({ tool: entry.tool, port: entry.port, from: output.title || output.name }))))
    if (id !== generation || epoch !== sessionEpoch.value) return
    const seen = new Set<string>()
    next.value = answers.flat().filter((entry) => {
      const key = `${entry.tool.tool_id}@${entry.tool.version}`
      if (seen.has(key) || (entry.tool.tool_id === tool.tool_id && entry.tool.version === tool.version)) return false
      seen.add(key)
      return true
    })
    nextState.value = 'ready'
  } catch (cause) {
    if (id !== generation) return
    nextState.value = 'error'
    nextError.value = apiErrorMessage(cause)
  }
}, { immediate: true })
</script>

<template>
  <DetailDialog :open="open && Boolean(tool)" fit @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle class="font-sans tracking-normal text-base font-semibold text-foreground">{{ tool?.title }}</DialogTitle>
      <DialogDescription v-if="tool" class="mt-0.5 font-mono text-xs text-muted-foreground">{{ tool.tool_id }}@{{ tool.version }}</DialogDescription>
    </template>
    <div v-if="tool" class="space-y-4 text-sm" data-tool-detail>
      <p v-if="tool.description" class="text-foreground">{{ tool.description }}</p>
      <dl class="grid gap-x-6 gap-y-2 sm:grid-cols-[8rem_minmax(0,1fr)]">
        <dt class="text-muted-foreground">Language</dt>
        <dd>{{ tool.language === 'container' ? 'Container' : tool.language === 'other' ? 'Other' : tool.language ? languageLabel(tool.language) : 'Not stated' }}</dd>
        <dt class="text-muted-foreground">Curation</dt>
        <dd>{{ CURATION[tool.curation ?? 'unchecked'] }}</dd>
        <dt class="text-muted-foreground">Image</dt>
        <dd class="min-w-0 font-mono text-xs" :title="tool.image ?? undefined">{{ tool.image ? truncateMiddle(tool.image, 34, 20) : 'Not stated' }}</dd>
        <template v-if="command">
          <dt class="text-muted-foreground">Command</dt>
          <dd class="min-w-0 break-words font-mono text-xs" data-tool-command>{{ command }}</dd>
        </template>
        <dt class="text-muted-foreground">Parameters</dt>
        <dd class="min-w-0 break-words font-mono text-xs">{{ parameters.length ? parameters.join(', ') : 'None' }}</dd>
      </dl>

      <section class="space-y-1.5">
        <h3 class="text-sm font-semibold text-foreground">Inputs</h3>
        <p v-if="!tool.inputs.length" class="text-xs text-muted-foreground">This tool reads no input.</p>
        <ul v-else class="divide-y divide-border-subtle rounded-md border border-border text-xs">
          <li v-for="port in tool.inputs" :key="port.name" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
            <span class="font-medium text-foreground">{{ port.title || port.name }}</span>
            <span class="text-muted-foreground">{{ kindText(port.kind) }}<template v-if="port.formats?.length">, {{ formats(port.formats) }}</template></span>
            <Badge variant="outline" size="sm" class="ml-auto">{{ port.required === false ? 'Optional' : 'Required' }}</Badge>
          </li>
        </ul>
      </section>
      <section class="space-y-1.5">
        <h3 class="text-sm font-semibold text-foreground">Outputs</h3>
        <p v-if="!tool.outputs.length" class="text-xs text-muted-foreground">This tool states no output.</p>
        <ul v-else class="divide-y divide-border-subtle rounded-md border border-border text-xs">
          <li v-for="port in tool.outputs" :key="port.name" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
            <span class="font-medium text-foreground">{{ port.title || port.name }}</span>
            <span class="text-muted-foreground">{{ kindText(port.kind) }}<template v-if="outputTerms(port.format).length">, {{ formats(outputTerms(port.format)) }}</template></span>
          </li>
        </ul>
      </section>

      <section v-if="tool.outputs.length" class="space-y-1.5" data-next-tools>
        <h3 class="text-sm font-semibold text-foreground">Tools that fit after it</h3>
        <p v-if="nextState === 'loading'" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner class="size-3.5" /> Asking the node</p>
        <p v-else-if="nextState === 'error'" class="text-xs text-destructive">The fitting tools could not be read ({{ nextError }}).</p>
        <p v-else-if="!next.length" class="text-xs text-muted-foreground">No tool of the catalog reads what this tool writes.</p>
        <ul v-else class="divide-y divide-border-subtle rounded-md border border-border text-xs">
          <li v-for="entry in next" :key="`${entry.tool.tool_id}@${entry.tool.version}`" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
            <button type="button" class="font-medium text-primary hover:underline" @click="emit('show', entry.tool)">{{ entry.tool.title }}</button>
            <span class="text-muted-foreground">reads {{ entry.from }} as {{ entry.port }}</span>
          </li>
        </ul>
      </section>
    </div>
    <template #footer>
      <div class="flex flex-wrap justify-end gap-2">
        <Button v-if="editable && tool" variant="ghost" size="sm" class="mr-auto text-destructive" @click="confirmDelete = true">Delete version</Button>
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Close</Button>
        <Button v-if="editable && tool" size="sm" @click="emit('add', tool)"><Plus class="size-3.5" /> Add as a step</Button>
      </div>
    </template>
  </DetailDialog>
  <ConfirmDialog
    :open="confirmDelete"
    :title="`Delete ${tool?.title ?? 'this tool'} version ${tool?.version ?? ''}`"
    description="The version leaves every catalog of the groups you may write. Catalogs you may only read keep their copy."
    confirm-label="Delete"
    :busy="deleting"
    :error="deleteError"
    @update:open="(value: boolean) => (confirmDelete = value)"
    @confirm="removeVersion"
  />
</template>
