<script setup lang="ts">
// A Number on the Desk: one value from its source, or "Not known" while a node does not answer.
// A card with a title shows the value alone; the sentence under it shows without a title or on demand.
import { computed, ref } from 'vue'
import { Settings2 } from '@lucide/vue'
import { columnWriter, numberText, useElementView, type ElementSettings } from '../element'
import { useDeskWindow } from '../frame'
import SettingsDialog from '../elements/SettingsDialog.vue'
import StageNote from '../elements/StageNote.vue'

const win = useDeskWindow()
const settings = computed(() => win.spec.value.settings as ElementSettings)
const view = useElementView('number', settings, win.groupId)
const editing = ref(false)
win.menu.value = [{ label: 'Settings', icon: Settings2, run: () => (editing.value = true) }]

const shown = computed(() => {
  const stage = view.stage.value
  if (stage.stage !== 'shown' || stage.partial) return null
  const column = stage.result.columns[0]!
  const value = stage.result.rows[0]?.[0] ?? null
  const item = view.checked.value?.items?.[0]
  const counted = item?.kind === 'summary' && (item.summary === 'count' || item.summary === 'distinct')
  return { value, text: value === null ? '' : counted ? numberText(value, column.type, true) : columnWriter(column.type, [value])(value) }
})
const partialLine = computed(() => {
  const stage = view.stage.value
  if (stage.stage !== 'shown' || !stage.partial) return ''
  return view.missing.value.length ? `${view.missing.value.join(', ')} did not answer.` : (view.note.value ?? 'Not every row could be read.')
})
const caption = computed(() => (!win.spec.value.title || settings.value.caption === true ? view.sentence.value : ''))

function save(next: ElementSettings, title: string | null) {
  win.setSettings(next)
  if (title !== win.spec.value.title) win.setTitle(title)
}
</script>

<template>
  <div class="grid gap-1 px-4 pb-3 pt-1" data-number>
    <template v-if="view.stage.value.stage === 'shown'">
      <template v-if="partialLine">
        <p class="font-display text-2xl font-semibold" data-value="unknown">Not known</p>
        <p class="text-xs text-muted-foreground">{{ partialLine }}</p>
      </template>
      <template v-else-if="shown && shown.value !== null">
        <p class="font-display text-3xl font-semibold tabular-nums" data-value>{{ shown.text }}</p>
      </template>
      <template v-else>
        <p class="font-display text-2xl font-semibold" data-value="none">No value</p>
        <p class="text-xs text-muted-foreground">No row has a value to work it out from.</p>
      </template>
    </template>
    <StageNote v-else :stage="view.stage.value" small class="!px-0 !py-0" />
    <p v-if="caption" class="text-xs text-muted-foreground" data-caption>{{ caption }}</p>
  </div>
  <SettingsDialog v-model:open="editing" kind="number" :settings="settings" :title="win.spec.value.title" :group-id="win.groupId.value" @save="save" />
</template>
