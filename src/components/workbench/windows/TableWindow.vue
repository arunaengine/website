<script setup lang="ts">
// A Table on the Desk: the rows of its source with the chosen columns, order and limit. Long text wraps,
// so the window never scrolls sideways; more than ten rows get the pager of the Data page.
import { computed, ref, watch } from 'vue'
import { Settings2 } from '@lucide/vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import { formatCount } from '@/lib/formatCount'
import { truncateMiddle } from '@/lib/utils'
import { columnWriter, useElementView, type ElementSettings } from '../element'
import { itemWords } from '../expression'
import { useDeskWindow } from '../frame'
import SettingsDialog from '../elements/SettingsDialog.vue'
import StageNote from '../elements/StageNote.vue'

const win = useDeskWindow()
const settings = computed(() => win.spec.value.settings as ElementSettings)
const view = useElementView('table', settings, win.groupId)
const editing = ref(false)
win.menu.value = [{ label: 'Settings', icon: Settings2, run: () => (editing.value = true) }]
watch(() => view.naming.value.label, (label) => (win.fallback.value = label), { immediate: true })

const result = computed(() => (view.stage.value.stage === 'shown' ? view.stage.value.result : null))
const partial = computed(() => view.stage.value.stage === 'shown' && view.stage.value.partial)
const headers = computed(() => {
  const model = view.checked.value
  if (!result.value || !model) return []
  const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
  if (!model.items) return result.value.columns.map((column) => upper(view.naming.value.word(column.name)))
  return model.items.map((item) => upper(itemWords(item, view.naming.value)))
})
// A long ID or path shortens in the middle, so a narrow window wraps at spaces and never scrolls sideways.
const shorten = (text: string) => (text.length > 40 && !/\s/.test(text) ? truncateMiddle(text, 18, 18) : text)
const numeric = (type: string) => type === 'number' || type === 'bytes' || type === 'minutes'
const page = ref(1)
const pageSize = ref(10)
watch(() => settings.value.expr, () => (page.value = 1))
const rows = computed(() => {
  const all = result.value?.rows ?? []
  return all.length > 10 ? all.slice((page.value - 1) * pageSize.value, page.value * pageSize.value) : all
})
const writers = computed(() => (result.value ? result.value.columns.map((column, index) => columnWriter(column.type, result.value!.rows.map((row) => row[index] ?? null))) : []))
const foot = computed(() => {
  const found = result.value
  if (!found) return ''
  const rowsWord = (n: number) => `${formatCount(n)} ${n === 1 ? 'row' : 'rows'}`
  const shownRows = found.rows.length < found.count ? `${formatCount(found.rows.length)} of ${rowsWord(found.count)}` : rowsWord(found.count)
  return found.matched < found.total && view.checked.value?.group === null ? `${shownRows}, from ${formatCount(found.total)}` : shownRows
})
const partialLine = computed(() => (view.missing.value.length ? `${view.missing.value.join(', ')} did not answer. These are the rows of the nodes that answered.` : (view.note.value ?? '')))

function save(next: ElementSettings, title: string | null) {
  win.setSettings(next)
  if (title !== win.spec.value.title) win.setTitle(title)
}
</script>

<template>
  <div class="grid min-w-0" data-table>
    <template v-if="result">
      <Notice v-if="partial" tone="warning" class="m-3 mb-0" data-partial>{{ partialLine }}</Notice>
      <p v-if="!result.rows.length" class="px-4 py-3 text-sm" data-empty>
        <span class="font-medium">No rows match.</span>
        <span class="block text-xs text-muted-foreground">Change the conditions in the settings.</span>
      </p>
      <table v-else class="w-full text-sm">
        <thead>
          <tr class="border-b text-left text-xs text-muted-foreground">
            <th v-for="(name, index) in headers" :key="index" class="px-3 py-2 font-medium first:pl-4 last:pr-4" :class="numeric(result.columns[index]!.type) ? 'text-right' : ''">{{ name }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, at) in rows" :key="at" class="border-b border-border/60 last:border-0">
            <td
              v-for="(cell, index) in row"
              :key="index"
              class="px-3 py-1.5 align-top first:pl-4 last:pr-4"
              :class="numeric(result.columns[index]!.type) ? 'whitespace-nowrap text-right tabular-nums' : 'break-words'"
            >{{ shorten(writers[index]!(cell)) }}</td>
          </tr>
        </tbody>
      </table>
      <ListPager v-if="result.rows.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="result.rows.length" />
      <p class="px-4 py-2 text-xs text-muted-foreground" data-foot>{{ foot }}</p>
    </template>
    <StageNote v-else-if="view.stage.value.stage !== 'shown'" :stage="view.stage.value" />
  </div>
  <SettingsDialog v-model:open="editing" kind="table" :settings="settings" :title="win.spec.value.title" :group-id="win.groupId.value" @save="save" />
</template>
