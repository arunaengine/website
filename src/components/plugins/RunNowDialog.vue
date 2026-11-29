<script setup lang="ts">
// Queues one run of an install's manual trigger. The node does not send the form, so a field shows
// once the node names it; a refused start queued nothing, so Run may be pressed again.
import { ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { pluginClient } from './usePlugins'
import { sessionEpoch } from '@/composables/aruna/state'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { startRun, type InstallView, type RunView } from '@/lib/api/plugins'
import { settingValue } from '@/lib/plugins/rules'
import { badField, refusalText, settingRefusal, slotName, uncertain } from '@/lib/plugins/words'

const props = defineProps<{ open: boolean; install: InstallView }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'done', tone: 'success' | 'warning', text: string, run: RunView | null): void }>()
const { displayName } = useRealmNodes()

const fields = ref<Array<{ name: string; text: string; asText: boolean }>>([])
const problem = ref('')
const bad = ref<string | null>(null)
const busy = ref(false)
const unconfirmed = ref(false)

watch(() => props.open, (open) => {
  if (!open) return
  fields.value = []
  problem.value = ''
  bad.value = null
  unconfirmed.value = false
}, { immediate: true })

async function run() {
  if (busy.value) return
  busy.value = true
  problem.value = ''
  const epoch = sessionEpoch.value
  const name = props.install.summary.title || props.install.plugin
  try {
    const input = Object.fromEntries(fields.value.map((field) => [field.name, settingValue(field.text, field.asText)]))
    const queued = await startRun(props.install.id, input, await pluginClient())
    if (epoch !== sessionEpoch.value) return
    emit('done', 'success', `Queued a run of ${name}. It starts when ${displayName(props.install.receiver)} takes it.`, queued)
    emit('update:open', false)
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    if (uncertain(cause)) {
      unconfirmed.value = true
      return
    }
    const refused = settingRefusal(cause)
    const field = refused && fields.value.find((entry) => entry.name === refused.name)
    if (refused?.why === 'missing' && !field) fields.value = [...fields.value, { name: refused.name, text: '', asText: false }]
    if (refused?.why === 'invalid' && field && !field.asText) field.asText = true
    problem.value = refusalText(cause, slotName)
    bad.value = badField(cause)
  } finally {
    busy.value = false
  }
}

function readAgain() {
  emit('done', 'warning', 'The node did not confirm the run. The runs show whether it was queued.', null)
  emit('update:open', false)
}
</script>

<template>
  <DetailDialog :open="open" fit content-class="max-w-lg" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <h2 class="text-base font-semibold text-foreground">Run {{ install.summary.title || install.plugin }}</h2>
      <p class="mt-0.5 text-xs text-muted-foreground">Queues one run. The node names the values its form needs.</p>
    </template>
    <div class="space-y-3 text-sm">
      <label v-for="field in fields" :key="field.name" class="block space-y-1 text-xs font-medium text-foreground">{{ slotName(field.name) }}
        <Input :model-value="field.text" :invalid="bad === field.name ? 'error' : undefined" :data-input="field.name" @update:model-value="(value: string | number) => (field.text = String(value))" />
      </label>
      <p v-if="!fields.length && !problem" class="text-xs text-muted-foreground">No values are known to be needed. Run it, or the node asks for what it needs.</p>
      <Notice v-if="problem" tone="error" data-problem>{{ problem }}</Notice>
      <Notice v-if="unconfirmed" tone="warning" title="Not confirmed">The node did not confirm the run. Nothing is sent again by itself; the runs show whether it was queued.</Notice>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Cancel</Button>
        <Button v-if="unconfirmed" size="sm" @click="readAgain">Read again</Button>
        <Button v-else size="sm" :disabled="busy" @click="run"><Spinner v-if="busy" class="size-3.5" /> Run</Button>
      </div>
    </template>
  </DetailDialog>
</template>
