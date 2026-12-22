<script setup lang="ts">
// The plugins published to the realm: in the realm administration with publishing, under a group
// read only, where a group admin installs one. Any realm token may read the registry.
import { computed, ref, watch } from 'vue'
import { Plug, Upload, List } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionBar from '@/components/settings/SectionBar.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ActionMenu, { type MenuAction } from './ActionMenu.vue'
import PublishDialog from './PublishDialog.vue'
import VersionsDialog from './VersionsDialog.vue'
import { useLoaded, usePersonName } from './usePlugins'
import { featureAnswer, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { listPlugins } from '@/lib/api/plugins'
import { byPlugin } from '@/lib/plugins/rules'
import { formatBytes, formatDateTime, relativeTime } from '@/lib/utils'

const props = defineProps<{
  mode: 'admin' | 'group'
  groupId?: string
  groupName?: string
  group?: string
  isAdmin?: boolean
  /** The plugins the group has installed; null while not known. */
  installed?: string[] | null
  /** The refresh in the page header reads the list again. */
  revision?: number
}>()
const emit = defineEmits<{ (e: 'installed-list'): void; (e: 'install', name: string): void }>()
const personName = usePersonName()

watch(() => props.mode, () => void (props.mode === 'admin' && loadFeatures(null)), { immediate: true })
const realmOff = computed(() => props.mode === 'admin' && featureAnswer(null)?.features?.plugins?.state === 'off')
const round = ref(0)
const registry = useLoaded(() => [props.mode, round.value, props.revision] as const, (_key, client) => listPlugins(client), (key) => key[0])
const grouped = computed(() => byPlugin(registry.value.value ?? []))
const text = ref('')
const page = ref(1)
const size = ref(10)
const names = computed(() => [...grouped.value.keys()].filter((name) => !text.value || `${name} ${grouped.value.get(name)![0]!.title ?? ''}`.toLowerCase().includes(text.value.trim().toLowerCase())))
const rows = computed(() => (names.value.length > 10 ? names.value.slice((page.value - 1) * size.value, page.value * size.value) : names.value))
watch(text, () => (page.value = 1))

const canInstall = (name: string) => props.mode === 'group' && Boolean(props.isAdmin) && Boolean(props.installed) && !props.installed!.includes(name)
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
  const first: MenuAction[] = [{ key: 'details', label: 'Details and versions', icon: List }]
  if (props.mode === 'admin' && !realmOff.value) first.push({ key: 'publish', label: 'Publish version', icon: Upload })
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
  <section class="space-y-3" aria-label="Published plugins">
    <Notice v-if="say" :tone="say.tone" data-say>{{ say.text }}</Notice>
    <Notice v-if="realmOff" tone="warning" title="Plugins are off in this realm">Nothing can be published or installed while it is off. Published versions stay stored.</Notice>
    <!-- In Admin the menu names the list; on a group it stands beside the installed ones. -->
    <SectionHeading v-if="mode === 'group'" id="plugins-registry-heading" title="Published plugins" :icon="Plug" :info="`Plugins a realm admin published for every group. ${hint}`" :count="registry.value.value ? String(grouped.size) : undefined">
      <template v-if="isAdmin" #actions>
        <Button variant="outline" size="sm" @click="emit('installed-list')">Installed plugins</Button>
      </template>
    </SectionHeading>

    <SectionSkeleton v-if="registry.state.value === 'loading' && !registry.value.value" :lines="4" />
    <ErrorPanel v-else-if="registry.state.value === 'error'" :message="`The published plugins could not be read. ${registry.error.value}`" @retry="registry.reload" />
    <EmptyState :icon="Plug" v-else-if="!grouped.size" title="No published plugins" :description="mode === 'admin' ? 'Publish an artifact built with aruna-cli plugin build.' : 'A realm admin publishes plugins for every group.'">
      <Button v-if="mode === 'admin' && !realmOff" size="sm" @click="publishOpen = true"><Upload class="size-3.5" /> Publish version</Button>
    </EmptyState>
    <div v-else class="surface overflow-hidden">
      <SectionBar name="published plugins">
        <Input v-model="text" type="search" placeholder="Find a plugin" aria-label="Find a plugin" class="h-8 w-full sm:w-72" />
        <template v-if="mode === 'admin' && !realmOff" #actions><Button size="sm" @click="publishOpen = true"><Upload class="size-3.5" /> Publish version</Button></template>
      </SectionBar>
      <div class="overflow-x-auto">
        <table class="data-table data-table-tall">
          <thead class="max-sm:hidden">
            <tr>
              <th class="pl-5!">Plugin</th>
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
              <td class="w-full max-w-0 pl-5!">
                <div class="flex items-center gap-3">
                  <IconTile :icon="Plug" size="sm" class="max-sm:self-start" />
                  <div class="min-w-0">
                    <button type="button" class="block text-left font-medium text-foreground hover:underline" @click="pick(name, 'details')">{{ grouped.get(name)![0]!.title || name }}</button>
                    <p class="flex flex-wrap gap-x-4 type-secondary"><span class="font-mono text-xs leading-[18px]">{{ name }}</span><span class="whitespace-nowrap sm:hidden">Version {{ grouped.get(name)![0]!.version }}</span><span class="whitespace-nowrap md:hidden">By {{ personName(grouped.get(name)![0]!.published_by) }}</span></p>
                  </div>
                </div>
              </td>
              <td class="whitespace-nowrap font-mono text-xs max-sm:hidden">{{ grouped.get(name)![0]!.version }}</td>
              <td v-if="mode === 'admin'" class="hidden text-right text-[13px] tabular-nums sm:table-cell">{{ grouped.get(name)!.length }}</td>
              <td v-if="mode === 'admin'" class="hidden whitespace-nowrap text-right text-[13px] tabular-nums md:table-cell">{{ formatBytes(grouped.get(name)![0]!.size) }}</td>
              <td class="hidden whitespace-nowrap text-[13px] md:table-cell" :title="formatDateTime(grouped.get(name)![0]!.published_at_ms)">
                {{ relativeTime(new Date(grouped.get(name)![0]!.published_at_ms).toISOString()) }}
                <p class="text-muted-foreground">{{ personName(grouped.get(name)![0]!.published_by) }}</p>
              </td>
              <td v-if="mode === 'group' && isAdmin && installed" class="hidden whitespace-nowrap sm:table-cell">
                <span v-if="installed.includes(name)" class="text-xs text-foreground">Installed</span>
                <span v-else class="text-xs text-muted-foreground">Not installed</span>
              </td>
              <td class="whitespace-nowrap pr-3! text-right"><ActionMenu :name="grouped.get(name)![0]!.title || name" :groups="menu(name)" @pick="(key) => pick(name, key)" /></td>
            </tr>
            <tr v-if="!rows.length"><td colspan="7" class="py-6 text-center text-xs text-muted-foreground">No plugin matches.</td></tr>
          </tbody>
        </table>
      </div>
      <div v-if="names.length > 10" class="border-t border-border-subtle"><ListPager v-model:page="page" v-model:page-size="size" :total="names.length" /></div>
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
