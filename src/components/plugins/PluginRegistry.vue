<script setup lang="ts">
// The plugins published to the realm: in the realm administration with publishing, under a group
// read only, where a group admin installs one. Any realm token may read the registry.
import { computed, ref, watch } from 'vue'
import { Blocks, FileText, Plug, Upload } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import KindTile from '@/components/compute/KindTile.vue'
import ActionMenu, { type MenuAction } from './ActionMenu.vue'
import PublishDialog from './PublishDialog.vue'
import VersionsDialog from './VersionsDialog.vue'
import { pluginClient, useLoaded, usePersonName } from './usePlugins'
import { featureAnswer, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { sessionEpoch } from '@/composables/aruna/state'
import { ApiError } from '@/lib/api/client'
import { listPlugins, previewInstall } from '@/lib/api/plugins'
import { byPlugin } from '@/lib/plugins/rules'
import { formatBytes, formatDateTime } from '@/lib/utils'

const props = defineProps<{
  mode: 'admin' | 'group'
  groupId?: string
  groupName?: string
  group?: string
  isAdmin?: boolean
  /** The plugins the group has installed; null while not known. */
  installed?: string[] | null
}>()
const emit = defineEmits<{ (e: 'installed-list'): void; (e: 'install', name: string): void }>()
const personName = usePersonName()

watch(() => props.mode, () => void (props.mode === 'admin' && loadFeatures(null)), { immediate: true })
const realmOff = computed(() => props.mode === 'admin' && featureAnswer(null)?.features?.plugins?.state === 'off')
const round = ref(0)
const registry = useLoaded(() => [props.mode, round.value] as const, (_key, client) => listPlugins(client), (key) => key[0])
const grouped = computed(() => byPlugin(registry.value.value ?? []))
const text = ref('')
const page = ref(1)
const size = ref(10)
const names = computed(() => [...grouped.value.keys()].filter((name) => !text.value || `${name} ${grouped.value.get(name)![0]!.title ?? ''}`.toLowerCase().includes(text.value.trim().toLowerCase())))
const rows = computed(() => (names.value.length > 10 ? names.value.slice((page.value - 1) * size.value, page.value * size.value) : names.value))
watch(text, () => (page.value = 1))

// A plugin the node refuses for every group before any setting (it runs jobs) is not offered.
const refusedHere = ref(new Set<string>())
let checkRound = 0
watch(() => [props.installed, grouped.value] as const, async ([installed]) => {
  const mine = ++checkRound
  const epoch = sessionEpoch.value
  if (props.mode !== 'group' || !props.isAdmin || !installed || !props.groupId) return
  const client = await pluginClient()
  for (const name of grouped.value.keys()) {
    if (installed.includes(name)) continue
    try {
      await previewInstall(name, { group: props.groupId }, client)
    } catch (cause) {
      if (mine === checkRound && epoch === sessionEpoch.value && cause instanceof ApiError && /jobs\.run/.test(cause.message)) refusedHere.value = new Set(refusedHere.value).add(name)
    }
  }
})
const canInstall = (name: string) => props.mode === 'group' && Boolean(props.isAdmin) && Boolean(props.installed) && !props.installed!.includes(name) && !refusedHere.value.has(name)
const hint = computed(() => {
  if (!props.isAdmin) return 'A group admin installs them in a group.'
  if (props.installed) return `Install one in ${props.groupName} from its menu.`
  return `Could not check which plugins are installed in ${props.groupName} right now.`
})

const say = ref<{ tone: 'success' | 'warning'; text: string } | null>(null)
const publishOpen = ref(false)
const versionsOf = ref('')
const versionsOpen = ref(false)
function menu(name: string): MenuAction[][] {
  const first: MenuAction[] = [{ key: 'details', label: 'Details and versions', icon: FileText }]
  if (props.mode === 'admin' && !realmOff.value) first.push({ key: 'publish', label: 'Publish a version', icon: Upload })
  if (canInstall(name)) first.push({ key: 'install', label: `Install in ${props.groupName}`, icon: Plug })
  return [first]
}
function pick(name: string, key: string) {
  if (key === 'publish') publishOpen.value = true
  else if (key === 'install') emit('install', name)
  else {
    versionsOf.value = name
    versionsOpen.value = true
  }
}
function published(tone: 'success' | 'warning', value: string) {
  say.value = { tone, text: value }
  round.value++
}
</script>

<template>
  <section class="space-y-3" aria-labelledby="plugins-registry-heading">
    <Notice v-if="say" :tone="say.tone" data-say>{{ say.text }}</Notice>
    <Notice v-if="realmOff" tone="warning" title="Plugins are off in this realm">Nothing can be published or installed while it is off. Published versions stay stored.</Notice>
    <SectionHeading id="plugins-registry-heading" title="Published plugins" :icon="Blocks" :count="registry.value.value ? String(grouped.size) : undefined">
      <template #actions>
        <Button v-if="mode === 'group' && isAdmin" variant="outline" size="sm" @click="emit('installed-list')"><Plug class="size-3.5" /> Installed plugins</Button>
        <Button v-if="mode === 'admin' && !realmOff" size="sm" @click="publishOpen = true"><Upload class="size-3.5" /> Publish a version</Button>
      </template>
    </SectionHeading>
    <p v-if="mode === 'group'" class="text-xs text-muted-foreground">Plugins a realm admin published for every group. {{ hint }}</p>

    <SectionSkeleton v-if="registry.state.value === 'loading' && !registry.value.value" :lines="4" />
    <ErrorPanel v-else-if="registry.state.value === 'error'" :message="`The published plugins could not be read. ${registry.error.value}`" @retry="registry.reload" />
    <EmptyState v-else-if="!grouped.size" title="No plugins are published yet" :description="mode === 'admin' ? 'Publish an artifact built with aruna-cli plugin build.' : 'A realm admin publishes plugins for every group.'" />
    <div v-else class="surface overflow-hidden">
      <div class="border-b border-border px-4 py-2.5"><Input v-model="text" type="search" placeholder="Find a plugin" aria-label="Find a plugin" class="h-8 w-full max-w-xs text-xs" /></div>
      <div class="overflow-x-auto">
        <table class="data-table data-table-tall">
          <thead>
            <tr>
              <th class="hidden w-12 pl-4 pr-0 sm:table-cell"><span class="sr-only">Kind</span></th>
              <th class="pl-4">Plugin</th>
              <th class="whitespace-nowrap">Latest version</th>
              <th v-if="mode === 'admin'" class="hidden text-right sm:table-cell">Versions</th>
              <th v-if="mode === 'admin'" class="hidden text-right md:table-cell">Size</th>
              <th class="hidden md:table-cell">Published</th>
              <th v-if="mode === 'group' && isAdmin && installed" class="hidden sm:table-cell">In {{ groupName }}</th>
              <th class="text-right"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="name in rows" :key="name" :data-plugin="name">
              <td class="hidden w-12 pl-4 pr-0 sm:table-cell"><KindTile :icon="Plug" label="Plugin" /></td>
              <td class="w-full max-w-0 pl-4">
                <button type="button" class="block max-w-full truncate text-left font-medium text-foreground hover:underline" @click="pick(name, 'details')">{{ grouped.get(name)![0]!.title || name }}</button>
                <p class="truncate font-mono text-xs text-muted-foreground">{{ name }}</p>
              </td>
              <td class="whitespace-nowrap font-mono text-xs">{{ grouped.get(name)![0]!.version }}</td>
              <td v-if="mode === 'admin'" class="hidden text-right text-xs tabular-nums sm:table-cell">{{ grouped.get(name)!.length }}</td>
              <td v-if="mode === 'admin'" class="hidden whitespace-nowrap text-right text-xs tabular-nums md:table-cell">{{ formatBytes(grouped.get(name)![0]!.size) }}</td>
              <td class="hidden whitespace-nowrap text-xs md:table-cell">
                {{ formatDateTime(grouped.get(name)![0]!.published_at_ms) }}
                <p class="text-muted-foreground">{{ personName(grouped.get(name)![0]!.published_by) }}</p>
              </td>
              <td v-if="mode === 'group' && isAdmin && installed" class="hidden whitespace-nowrap sm:table-cell">
                <Badge v-if="installed.includes(name)" variant="success" size="sm">Installed</Badge>
                <span v-else class="text-xs text-muted-foreground">Not installed</span>
              </td>
              <td class="whitespace-nowrap pr-3 text-right"><ActionMenu :name="grouped.get(name)![0]!.title || name" :groups="menu(name)" @pick="(key) => pick(name, key)" /></td>
            </tr>
            <tr v-if="!rows.length"><td colspan="8" class="py-6 text-center text-xs text-muted-foreground">No plugin matches.</td></tr>
          </tbody>
        </table>
      </div>
      <div v-if="names.length > 10" class="border-t border-border px-4 py-2"><ListPager v-model:page="page" v-model:page-size="size" :total="names.length" /></div>
    </div>

    <PublishDialog v-if="mode === 'admin'" v-model:open="publishOpen" :published="registry.value.value ?? []" @done="published" />
    <VersionsDialog
      v-if="versionsOf"
      v-model:open="versionsOpen"
      :versions="grouped.get(versionsOf) ?? []"
      :group-id="groupId"
      :group-name="groupName"
      :group="group"
      :may-check="mode === 'group' && Boolean(isAdmin)"
      :can-install="canInstall(versionsOf)"
      @install="(name) => { versionsOpen = false; emit('install', name) }"
    />
  </section>
</template>
