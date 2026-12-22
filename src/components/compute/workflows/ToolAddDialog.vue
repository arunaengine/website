<script setup lang="ts">
// Adds a tool to the group's catalog: title, ID, version, image and ports as fields, or the whole
// definition as JSON. Edited JSON wins over the fields until it is built again from them. The
// request is sent once; a failure is shown and never sent again by itself.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Textarea from '@/components/ui/Textarea.vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { ApiError, apiErrorMessage } from '@/lib/api'
import { createTool, type ToolSummary } from '@/lib/api/workflows'
import { Plus, Wrench, X } from '@lucide/vue'

const props = defineProps<{ open: boolean; groupId: string }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'added', tool: ToolSummary): void }>()

type Port = { name: string; kind: 'file' | 'directory' }
const KINDS = [{ value: 'file', label: 'File' }, { value: 'directory', label: 'Folder' }]
const { sessionEpoch } = useAruna()
const title = ref('')
const toolId = ref('')
const version = ref('1')
const image = ref('')
const description = ref('')
const inputs = ref<Port[]>([{ name: '', kind: 'file' }])
const outputs = ref<Port[]>([{ name: '', kind: 'file' }])
const json = ref('')
const jsonEdited = ref(false)
const sending = ref(false)
const error = ref<string | null>(null)

watch(() => props.open, (open) => {
  if (!open) return
  title.value = ''
  toolId.value = ''
  version.value = '1'
  image.value = ''
  description.value = ''
  inputs.value = [{ name: '', kind: 'file' }]
  outputs.value = [{ name: '', kind: 'file' }]
  jsonEdited.value = false
  error.value = null
})

const ports = (list: Port[]) => list.filter((port) => port.name.trim()).map((port) => ({ name: port.name.trim(), kind: port.kind }))
const fromFields = computed(() => ({
  id: toolId.value.trim(),
  version: version.value.trim(),
  title: title.value.trim(),
  ...(description.value.trim() ? { description: description.value.trim() } : {}),
  ...(image.value.trim() ? { image: { name: image.value.trim() } } : {}),
  inputs: ports(inputs.value),
  outputs: ports(outputs.value),
}))
watch(fromFields, (definition) => {
  if (!jsonEdited.value) json.value = JSON.stringify(definition, null, 2)
}, { immediate: true, deep: true })
function editJson(text: string) {
  json.value = text
  jsonEdited.value = true
}
function rebuild() {
  jsonEdited.value = false
  json.value = JSON.stringify(fromFields.value, null, 2)
}

const definition = computed<Record<string, unknown> | null>(() => {
  try {
    const parsed: unknown = JSON.parse(json.value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
})
const problem = computed(() => {
  const found = definition.value
  if (!found) return 'The definition is no JSON object.'
  const missing = (['title', 'id', 'version'] as const).filter((key) => typeof found[key] !== 'string' || !(found[key] as string).trim())
  return missing.length ? `The tool needs ${missing.map((key) => (key === 'id' ? 'an ID' : `a ${key}`)).join(' and ')}.` : null
})

async function add() {
  if (problem.value || !definition.value || sending.value || !props.groupId) return
  const epoch = sessionEpoch.value
  sending.value = true
  error.value = null
  try {
    const tool = await createTool({ group_id: props.groupId, definition: definition.value }, await nodeClientReady(null, epoch))
    if (epoch !== sessionEpoch.value) return
    emit('added', tool)
    emit('update:open', false)
  } catch (cause) {
    error.value = cause instanceof ApiError && cause.status === 409
      ? `The catalog holds ${definition.value.id} version ${definition.value.version} already.`
      : apiErrorMessage(cause)
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <DetailDialog :open="open" fit @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle :icon="Wrench" class="font-sans tracking-normal text-base font-semibold text-foreground">Add a tool</DialogTitle>
      <DialogDescription class="mt-0.5 text-xs text-muted-foreground">The tool goes into the catalog of the group and can then be added as a step.</DialogDescription>
    </template>
    <div class="space-y-4 text-sm">
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">Title<Input v-model="title" placeholder="Reverse lines" :disabled="jsonEdited" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground">ID<Input v-model="toolId" class="font-mono" placeholder="reverse" :disabled="jsonEdited" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground">Version<Input v-model="version" class="font-mono" :disabled="jsonEdited" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">Image<Input v-model="image" class="font-mono" placeholder="quay.io/biocontainers/fastp:0.23.4" :disabled="jsonEdited" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">Description<Input v-model="description" :disabled="jsonEdited" /></label>
      </div>
      <div v-for="(list, side) in { Inputs: inputs, Outputs: outputs }" :key="side" class="space-y-1.5">
        <h3 class="text-xs font-semibold text-foreground">{{ side }}</h3>
        <div v-for="(port, index) in list" :key="index" class="flex items-center gap-2">
          <Input v-model="port.name" class="h-8 flex-1 font-mono text-xs" :aria-label="`${side} name`" placeholder="Name" :disabled="jsonEdited" />
          <Select v-model="port.kind" :options="KINDS" :aria-label="`${side} kind`" class="h-8 w-28 text-xs" :disabled="jsonEdited" />
          <IconButton v-if="list.length > 1 && !jsonEdited" :label="`Remove ${port.name || 'this port'}`" @click="list.splice(index, 1)"><X class="size-3.5" /></IconButton>
        </div>
        <Button v-if="!jsonEdited" variant="ghost" size="sm" @click="list.push({ name: '', kind: 'file' })"><Plus class="size-3.5" /> Add {{ side === 'Inputs' ? 'an input' : 'an output' }}</Button>
      </div>
      <details class="rounded-md border border-border px-3 py-2">
        <summary class="cursor-pointer text-xs font-medium text-foreground">Definition (JSON)</summary>
        <div class="mt-2 space-y-2">
          <Notice v-if="jsonEdited" tone="info" class="flex flex-wrap items-center gap-2">
            <span class="flex-1">The JSON is used as it is; the fields above are not.</span>
            <Button variant="outline" size="sm" @click="rebuild">Build it again from the fields</Button>
          </Notice>
          <Textarea :model-value="json" class="min-h-48 font-mono text-xs" aria-label="Definition (JSON)" @update:model-value="editJson" />
        </div>
      </details>
      <p v-if="problem" class="text-xs text-muted-foreground" data-problem>{{ problem }}</p>
      <Notice v-if="error" tone="error">{{ error }}</Notice>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Cancel</Button>
        <Button size="sm" :disabled="Boolean(problem) || sending" @click="add"><Spinner v-if="sending" class="size-3.5" /> Add to the catalog</Button>
      </div>
    </template>
  </DetailDialog>
</template>
