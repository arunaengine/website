<script setup lang="ts">
// Picks a stored secret for a workflow secret name: one of your own, or one of the group when the
// node lets you read the group's secrets. A new secret can be created here without leaving the form.
import { computed, ref, watch } from 'vue'
import { Plus } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Select from '@/components/ui/Select.vue'
import SecretDialog from './SecretDialog.vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { apiErrorMessage } from '@/lib/api/client'
import { listGroupSecrets, listUserSecrets, type SecretView } from '@/lib/api/secrets'
import type { WorkflowSecretBinding } from '@/lib/api/workflows'

const props = withDefaults(defineProps<{
  modelValue: WorkflowSecretBinding | null
  groupId?: string | null
  label?: string
}>(), { groupId: null, label: 'Stored secret' })
const emit = defineEmits<{ (e: 'update:modelValue', value: WorkflowSecretBinding | null): void }>()

const mine = ref<SecretView[]>([])
const group = ref<SecretView[]>([])
const loading = ref(false)
const error = ref('')
const creating = ref(false)

let generation = 0
async function load() {
  const run = ++generation
  loading.value = true
  error.value = ''
  try {
    const client = await nodeClientReady(null, sessionEpoch.value)
    const [own, shared] = await Promise.all([
      listUserSecrets(client),
      // Only group admins may read the group's secrets; for others the list stays empty.
      props.groupId ? listGroupSecrets(props.groupId, client).catch(() => []) : Promise.resolve([]),
    ])
    if (run !== generation) return
    mine.value = own.filter((secret) => !secret.incomplete)
    group.value = shared.filter((secret) => !secret.incomplete)
  } catch (cause) {
    if (run !== generation) return
    mine.value = []
    group.value = []
    error.value = apiErrorMessage(cause)
  } finally {
    if (run === generation) loading.value = false
  }
}
watch(() => [props.groupId, sessionEpoch.value], () => void load(), { immediate: true })

const options = computed(() => [
  ...mine.value.map((secret) => ({ value: `user:${secret.name}`, label: `${secret.name} (mine)` })),
  ...group.value.map((secret) => ({ value: `group:${secret.name}`, label: `${secret.name} (group)` })),
])
const chosen = computed(() => (props.modelValue ? `${props.modelValue.scope}:${props.modelValue.name}` : ''))
const secret = computed(() => {
  const binding = props.modelValue
  if (!binding) return null
  return (binding.scope === 'group' ? group.value : mine.value).find((entry) => entry.name === binding.name) ?? null
})
const fieldOptions = computed(() => (secret.value?.fields ?? []).map((field) => ({ value: field, label: field })))

function choose(value: string) {
  const at = value.indexOf(':')
  const scope = value.slice(0, at)
  if (scope !== 'user' && scope !== 'group') return emit('update:modelValue', null)
  const name = value.slice(at + 1)
  const found = (scope === 'group' ? group.value : mine.value).find((entry) => entry.name === name)
  // A secret with several fields needs one picked; the first is a start.
  const field = found && found.fields.length > 1 ? found.fields[0] : undefined
  emit('update:modelValue', { scope, name, ...(field ? { field } : {}) })
}

function chooseField(field: string) {
  if (props.modelValue) emit('update:modelValue', { ...props.modelValue, field })
}

async function created(saved: SecretView) {
  await load()
  choose(`user:${saved.name}`)
}
</script>

<template>
  <div class="space-y-1.5">
    <div class="flex flex-wrap items-center gap-2">
      <Select
        :model-value="chosen"
        :options="options"
        :placeholder="loading ? 'Reading secrets' : options.length ? 'Choose a secret' : 'No secrets yet'"
        :aria-label="label"
        :disabled="!options.length"
        class="min-w-48 flex-1"
        @update:model-value="choose"
      />
      <Select
        v-if="fieldOptions.length > 1"
        :model-value="modelValue?.field ?? ''"
        :options="fieldOptions"
        aria-label="Field"
        label="Field"
        class="w-40"
        @update:model-value="chooseField"
      />
      <Button type="button" variant="outline" size="sm" data-new-secret @click="creating = true"><Plus class="size-3.5" /> New secret</Button>
    </div>
    <p v-if="error" class="text-xs text-destructive" data-picker-error>Your secrets could not be read: {{ error }}</p>
    <SecretDialog v-model:open="creating" scope="user" @saved="created" />
  </div>
</template>
