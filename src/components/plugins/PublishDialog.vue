<script setup lang="ts">
// Publishes one plugin version from an artifact file. The file is sent once; the same bytes again
// answer as done, other bytes of a published version are refused, and a lost answer is not confirmed.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { pluginClient } from './usePlugins'
import { sessionEpoch } from '@/composables/aruna/state'
import { ApiError } from '@/lib/api/client'
import { publishPlugin, type PluginView } from '@/lib/api/plugins'
import { uncertain } from '@/lib/plugins/words'
import { formatBytes } from '@/lib/utils'

const MAX_BYTES = 64 * 1024 * 1024

const props = defineProps<{ open: boolean; published: PluginView[] }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'done', tone: 'success' | 'warning', text: string): void }>()

const file = ref<File | null>(null)
const problem = ref('')
const busy = ref(false)
const tooLarge = computed(() => Boolean(file.value && file.value.size > MAX_BYTES))
watch(() => props.open, () => {
  file.value = null
  problem.value = ''
})

function pick(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0] ?? null
  problem.value = file.value && file.value.size > MAX_BYTES ? `This file is larger than 64 MiB.` : ''
}

const SAID: Record<number, string> = {
  400: 'This file is not a plugin: it holds no plugin description.',
  409: 'This version is published with other bytes. Raise the version and build again.',
  413: 'This file is larger than 64 MiB.',
  503: 'Too few management nodes stored a copy, so nothing was published. Try again later.',
  403: 'Only a realm admin may publish plugins.',
}

async function publish() {
  const chosen = file.value
  if (!chosen || busy.value || tooLarge.value) return
  problem.value = ''
  busy.value = true
  const epoch = sessionEpoch.value
  try {
    const bytes = await chosen.arrayBuffer()
    const done = await publishPlugin(bytes, await pluginClient())
    if (epoch !== sessionEpoch.value) return
    const same = props.published.some((entry) => entry.digest === done.digest)
    emit('done', 'success', same ? `${done.name} ${done.version} was already published with these bytes. Nothing changed.` : `Published ${done.name} ${done.version}. Other nodes may list it a moment later.`)
    emit('update:open', false)
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    if (uncertain(cause)) {
      emit('done', 'warning', 'The answer was lost. The management node may have published this version. The list shows what is published now; check it before you publish again.')
      emit('update:open', false)
      return
    }
    problem.value = (cause instanceof ApiError && SAID[cause.status]) || (cause instanceof ApiError && cause.code === 'feature_disabled' ? 'Plugins are turned off in this realm, so nothing can be published.' : 'The node refused the file.')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <DetailDialog :open="open" fit content-class="max-w-lg" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <h2 class="text-base font-semibold text-foreground">Publish a plugin version</h2>
      <p class="mt-0.5 text-xs text-muted-foreground">Upload an artifact built with aruna-cli plugin build. Groups can install it once it is published.</p>
    </template>
    <div class="space-y-3 text-sm">
      <label class="block space-y-1 text-xs font-medium text-foreground">Plugin file
        <input type="file" accept=".wasm,application/wasm" class="block w-full text-xs file:mr-3 file:rounded-md file:border file:border-border file:bg-card file:px-3 file:py-1.5 file:text-xs file:font-medium" data-plugin-file @change="pick" />
      </label>
      <p class="text-xs text-muted-foreground">{{ file ? `${file.name}, ${formatBytes(file.size)}` : 'A WebAssembly component with its manifest, at most 64 MiB.' }}</p>
      <Notice v-if="problem" tone="error" data-problem>{{ problem }}</Notice>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Cancel</Button>
        <Button size="sm" :disabled="!file || busy || tooLarge" @click="publish"><Spinner v-if="busy" class="size-3.5" /> Publish</Button>
      </div>
    </template>
  </DetailDialog>
</template>
