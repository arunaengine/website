<script setup lang="ts">
// Manage run templates: remove a saved run, export all as a file, or import a file from someone else.
import { Star } from '@lucide/vue'
import { ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import { useLocalPicker } from '@/composables/usePicker'
import { useSavedRuns } from '@/composables/useSavedRuns'
import { askedFor } from '@/lib/savedRuns'
import { errorMessage } from '@/lib/utils'

defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const saved = useSavedRuns()
// A long list is searched by name and paged, never rendered whole.
const list = useLocalPicker(saved.runs, (run) => run.name)
const picker = ref<HTMLInputElement | null>(null)
const failure = ref<string | null>(null)
// One short line says what the last action did.
const done = ref<string | null>(null)
const runsWord = (count: number) => `${count} ${count === 1 ? 'run' : 'runs'}`

function remove(id: string, name: string) {
  saved.remove(id)
  done.value = `Removed ${name}.`
}

function exportAll() {
  saved.exportFile()
  done.value = `Exported ${runsWord(saved.runs.value.length)} to my-runs.json.`
}

async function chosen(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  failure.value = null
  done.value = null
  const before = saved.runs.value.length
  try {
    await saved.importFile(file)
    done.value = `Imported ${runsWord(Math.max(0, saved.runs.value.length - before))}.`
  } catch (cause) {
    failure.value = errorMessage(cause)
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="Star">Run templates</DialogTitle>
        <DialogDescription>Saved only on this computer. Export them as a file to use them elsewhere.</DialogDescription>
      </DialogHeader>
      <Input v-if="saved.runs.value.length > 10" v-model="list.query.value" type="search" class="h-8 text-xs" placeholder="Find a run template" aria-label="Find a run template" />
      <ul v-if="saved.runs.value.length" class="divide-y divide-border-subtle rounded-md border border-border">
        <li v-if="!list.total.value" class="px-3 py-2 text-sm text-muted-foreground">No run template matches.</li>
        <li v-for="run in list.items.value" :key="run.id" class="flex items-center gap-3 px-3 py-2 text-sm">
          <span class="min-w-0 flex-1">
            <span class="block truncate font-medium text-foreground">{{ run.name }}</span>
            <span v-if="askedFor(run).length" class="block text-xs text-muted-foreground">Asks for: {{ askedFor(run).join(', ') }}</span>
          </span>
          <Button size="sm" variant="ghost" class="text-destructive hover:text-destructive" @click="remove(run.id, run.name)">Remove</Button>
        </li>
      </ul>
      <ListPager v-if="list.total.value > 10" v-model:page="list.page.value" v-model:page-size="list.pageSize.value" :total="list.total.value" />
      <p v-if="!saved.runs.value.length" class="text-sm text-muted-foreground">No run templates yet. Use "Save as run template" on a run.</p>
      <Notice v-if="failure || saved.failure.value" tone="error">{{ failure || saved.failure.value }}</Notice>
      <p v-else-if="done" role="status" class="text-xs text-muted-foreground">{{ done }}</p>
      <div class="flex gap-2">
        <Button variant="outline" size="sm" :disabled="!saved.runs.value.length" @click="exportAll">Export as file</Button>
        <Button variant="outline" size="sm" @click="picker?.click()">Import a file</Button>
        <input ref="picker" type="file" accept="application/json,.json" class="hidden" @change="chosen" />
      </div>
    </DialogContent>
  </Dialog>
</template>
