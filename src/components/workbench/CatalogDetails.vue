<script setup lang="ts">
// One item of the Catalog in the shared centered modal: what it is, where it comes from, what the
// node says of it, and Pin, Run or Open. A start offered here is the same as in the item's row.
import StatusPill from '@/components/ui/StatusPill.vue'
import { Library } from '@lucide/vue'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { languageLabel } from '@/lib/api/workflows'
import { ACCESS_WORDS, servedAt } from '@/lib/applets/access'
import { appletState } from '@/lib/applets/states'
import { triggerSummary } from '@/lib/automations/words'
import { formatLabel } from '@/lib/workflows/portCompat'
import { formatBytes, formatDateTime, truncateMiddle } from '@/lib/utils'
import { CATALOG_KINDS, CURATION_WORDS, launchRoute, type CatalogItem } from './catalog'
import { usePins } from './pins'

const props = defineProps<{ open: boolean; item: CatalogItem | null }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const pins = usePins()
const { displayName } = useRealmNodes()
const kindWord = computed(() => CATALOG_KINDS.find((entry) => entry.kind === props.item?.kind)?.one ?? '')
const launch = computed(() => (props.item ? launchRoute(props.item) : null))
const action = computed(() => (props.item?.kind === 'notebook' || props.item?.kind === 'applet' ? 'Open' : 'Run'))
const formats = (terms: readonly string[] | undefined) => (terms ?? []).map((term) => formatLabel(term)).join(', ')
const ports = (list: ReadonlyArray<{ name: string; title?: string | null; formats?: string[] }>) =>
  list.length ? list.map((port) => `${port.title || port.name}${port.formats?.length ? ` (${formats(port.formats)})` : ''}`).join(', ') : 'None'

/** The facts of the item, each with its label; a fact the node does not state says so. */
const facts = computed<Array<[string, string]>>(() => {
  const item = props.item
  if (!item) return []
  const list: Array<[string, string]> = [['Kind', kindWord.value], ['From', item.from]]
  if (item.kind === 'workflow') {
    if (item.workflow) list.push(['Language', languageLabel(item.workflow.language)], ['Latest version', item.workflow.latest_version ?? 'Not stated'])
    if (item.automation) list.push(['Starts when', item.automation.spec.triggers.map((trigger) => triggerSummary(trigger, new Date())).join('. ')])
  }
  if (item.kind === 'tool') {
    list.push(['Curation level', CURATION_WORDS[item.tool.curation ?? 'unchecked']], ['Version', item.tool.version])
    list.push(['Image', item.tool.image ? truncateMiddle(item.tool.image, 34, 20) : 'Not stated'])
    list.push(['Takes', ports(item.tool.inputs)], ['Gives', ports(item.tool.outputs)])
  }
  if (item.kind === 'notebook') {
    list.push(['Node', displayName(item.notebook.nodeId ?? null)])
    list.push(['Size', item.notebook.size !== undefined ? formatBytes(item.notebook.size) : 'Not stated'])
    list.push(['Last saved', item.notebook.lastModified ? formatDateTime(item.notebook.lastModified) : 'Not stated'])
  }
  if (item.kind === 'applet') {
    list.push(['State', appletState(item.applet).label], ['Address', servedAt(item.applet)[0] ?? item.applet.host])
    list.push(['Who can open it', ACCESS_WORDS[item.applet.access]?.label ?? 'Not stated'], ['Node', displayName(item.applet.host_node)])
  }
  if (item.kind === 'template') {
    if (item.saved) list.push(['Runs with', item.saved.task.executors?.[0]?.image ?? 'Not stated'], ['Saved', formatDateTime(item.saved.savedAt)])
    if (item.builtIn) list.push(['Runs with', item.builtIn.runsWith])
  }
  return list
})
</script>

<template>
  <DetailDialog :open="open && Boolean(item)" fit @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle :icon="Library" class="font-sans text-base font-semibold tracking-normal text-foreground">{{ item?.name }}</DialogTitle>
      <DialogDescription class="mt-0.5 text-xs text-muted-foreground">{{ kindWord }}</DialogDescription>
    </template>
    <div v-if="item" class="space-y-4 text-sm" data-catalog-details>
      <StatusPill v-if="item.state" :state="item.state" class="mb-2" />
      <p class="text-foreground">{{ item.about }}</p>
      <dl class="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <div v-for="[label, value] in facts" :key="label" class="min-w-0">
          <dt class="text-xs text-muted-foreground">{{ label }}</dt>
          <dd class="break-words text-foreground">{{ value }}</dd>
        </div>
      </dl>
    </div>
    <template #footer>
      <div class="flex flex-wrap justify-end gap-2">
        <Button v-if="item && pins.ready.value" variant="outline" size="sm" @click="pins.toggle(item.key)">{{ pins.isPinned(item.key) ? 'Unpin' : 'Pin' }}</Button>
        <Button v-if="launch && 'to' in launch" variant="outline" size="sm" as-child>
          <RouterLink :to="launch.to">{{ action }}</RouterLink>
        </Button>
        <Button v-else-if="launch" variant="outline" size="sm" as-child>
          <a :href="launch.href" target="_blank" rel="noopener">{{ action }}</a>
        </Button>
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Close</Button>
      </div>
    </template>
  </DetailDialog>
</template>
