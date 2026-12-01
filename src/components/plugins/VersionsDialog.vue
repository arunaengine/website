<script setup lang="ts">
// Every published version of one plugin. The registry sends no part of what a version declares, so
// for a group admin the node's check shows what the picked version may do in that group instead.
import { computed, ref, toRef, watch } from 'vue'
import { History, ShieldCheck } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import SummaryView from './SummaryView.vue'
import { usePagedList } from '@/composables/usePagedList'
import { useLoaded, usePersonName } from './usePlugins'
import { previewInstall, type PluginView } from '@/lib/api/plugins'
import { ApiError } from '@/lib/api/client'
import { refusalText, settingRefusal, slotName } from '@/lib/plugins/words'
import { formatBytes, formatDateTime, truncateMiddle } from '@/lib/utils'

const props = defineProps<{ open: boolean; versions: PluginView[]; groupId?: string; groupName?: string; group?: string; mayCheck: boolean; canInstall: boolean }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'install', name: string): void }>()
const personName = usePersonName()

const { page, pageSize, total, shown: pageVersions, paged } = usePagedList(toRef(props, 'versions'))
const shown = ref('')
watch(() => [props.open, props.versions[0]?.digest], () => {
  shown.value = props.versions[0]?.digest ?? ''
  page.value = 1
}, { immediate: true })
const current = computed(() => props.versions.find((entry) => entry.digest === shown.value) ?? props.versions[0] ?? null)
const name = computed(() => props.versions[0]?.title || props.versions[0]?.name || 'Plugin')
const check = useLoaded(
  () => (props.open && props.mayCheck && props.groupId && current.value ? [current.value.name, current.value.digest, props.groupId] as const : null),
  ([plugin, digest, groupId], client) => previewInstall(plugin, { group: groupId, version: digest }, client).catch((cause: unknown) => {
    if (cause instanceof ApiError && cause.status === 400) return { refused: cause }
    throw cause
  }),
)
const summary = computed(() => (check.value.value && !('refused' in check.value.value) ? check.value.value : null))
const refused = computed(() => {
  const found = check.value.value
  if (!found || !('refused' in found)) return ''
  const setting = settingRefusal(found.refused)
  return setting?.why === 'missing' ? `Version ${current.value?.version} needs a value for ${slotName(setting.name)} before the node can check what it may do. The install asks for it.` : refusalText(found.refused, slotName)
})
</script>

<template>
  <DetailDialog :open="open" fit content-class="max-w-4xl" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <h2 class="text-base font-semibold text-foreground">{{ name }}</h2>
      <p class="mt-0.5 text-xs text-muted-foreground">Every published version of {{ versions[0]?.name }}. A version is never replaced; installs pin its digest.</p>
    </template>
    <div class="space-y-5 text-sm">
      <p class="text-xs text-muted-foreground">The registry does not send what a version declares.{{ mayCheck ? ` The node's check shows what it may do in ${groupName}.` : ' An admin of a group sees what it may do there before installing it.' }}</p>
      <section v-if="mayCheck && current" class="space-y-2" aria-label="What it may do">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold"><ShieldCheck class="size-4 text-muted-foreground" aria-hidden="true" />What version {{ current.version }} may do in {{ groupName }}</h3>
        <SectionSkeleton v-if="check.state.value === 'loading'" :lines="3" :header="false" />
        <Notice v-else-if="check.state.value === 'error'" tone="error">{{ check.error.value }}</Notice>
        <Notice v-else-if="refused" tone="info">{{ refused }}</Notice>
        <SummaryView v-else-if="summary && group" :summary="summary" :group="group" :group-name="groupName ?? ''" />
      </section>
      <section class="space-y-2" aria-label="Versions">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold"><History class="size-4 text-muted-foreground" aria-hidden="true" />Versions</h3>
        <div class="surface overflow-x-auto">
          <table class="data-table">
            <thead><tr><th class="pl-4">Version</th><th>Digest</th><th class="hidden text-right sm:table-cell">Size</th><th class="hidden md:table-cell">Published by</th><th class="hidden sm:table-cell">Published</th></tr></thead>
            <tbody>
              <tr v-for="entry in pageVersions" :key="entry.digest" data-plugin-version>
                <td class="whitespace-nowrap pl-4">
                  <span v-if="!mayCheck || entry.digest === current?.digest" class="font-medium">{{ entry.version }}</span>
                  <button v-else type="button" class="font-medium text-foreground hover:underline" @click="shown = entry.digest">{{ entry.version }}</button>
                  <p v-if="mayCheck && entry.digest === current?.digest" class="text-xs text-muted-foreground">Shown above</p>
                </td>
                <td class="whitespace-nowrap font-mono text-xs"><span :title="entry.digest">{{ truncateMiddle(entry.digest, 14, 8) }}</span><CopyButton :value="entry.digest" label="Copy the digest" class="ml-1" /></td>
                <td class="hidden whitespace-nowrap text-right text-xs tabular-nums sm:table-cell">{{ formatBytes(entry.size) }}</td>
                <td class="hidden text-xs md:table-cell">{{ personName(entry.published_by) }}</td>
                <td class="hidden whitespace-nowrap text-xs text-muted-foreground sm:table-cell">{{ formatDateTime(entry.published_at_ms) }}</td>
              </tr>
            </tbody>
          </table>
          <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="total" />
        </div>
      </section>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <Button variant="outline" size="sm" @click="emit('update:open', false)">{{ canInstall ? 'Cancel' : 'Close' }}</Button>
        <Button v-if="canInstall" size="sm" @click="emit('install', versions[0]!.name)">Install in {{ groupName }}</Button>
      </div>
    </template>
  </DetailDialog>
</template>
