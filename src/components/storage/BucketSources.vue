<script setup lang="ts">
// How files got into this bucket, from the node's bounded list of incoming paths: buckets that a
// sync copies from and storage folders registered in place. Files from an external source or a
// database name it in their own origin, so this list never claims to cover every file.
import { computed, ref, watch } from 'vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import ListPager from '@/components/ui/ListPager.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useAruna } from '@/composables/useAruna'
import { useBucketSources } from '@/composables/useBucketSources'
import { usePagedList } from '@/composables/usePagedList'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { GroupBackendResponse } from '@/lib/api'
import { sourceRows } from '@/lib/bucketSources'
import { splitPath } from '@/lib/storageRules'
import { truncateMiddle } from '@/lib/utils'
import { FolderInput, FolderSync, HardDrive } from '@lucide/vue'

const ABOUT = 'Syncs that copy into this bucket and storage folders linked in it'

// `nodes`: the nodes that own the bucket, null for this node; null while they are not known.
const props = defineProps<{ bucket: string; nodes: (string | null)[] | null; groupId?: string | null }>()

const { listGroupBackends } = useAruna()
const bucket = computed(() => props.bucket)
const nodes = computed(() => props.nodes)
const { displayName } = useRealmNodes()
const listed = useBucketSources(bucket, nodes)

// The storage backends of the group, for the folders registered in place.
const backends = ref<GroupBackendResponse[]>([])
watch(
  () => [props.groupId, listed.sources.value.some((source) => source.kind === 'storage')],
  async ([groupId, any]) => {
    if (!groupId || !any) return
    try {
      const answer = await listGroupBackends(String(groupId))
      backends.value = answer.backends
    } catch {
      backends.value = []
    }
  },
  { immediate: true },
)

function storageOf(id: string, prefix: string) {
  const backend = backends.value.find((entry) => entry.backend_id === id)
  if (!backend) return { name: truncateMiddle(id, 8, 4), place: prefix }
  const { bucket: store, folder } = splitPath(backend, prefix)
  return { name: backend.name, place: folder ? `${store}/${folder}` : store }
}
const rows = computed(() => sourceRows(listed.sources.value, displayName, storageOf))
const { page, pageSize, shown, total, paged } = usePagedList(rows)
const loading = computed(() => listed.state.value === 'loading')
// A failed read or a node without the list says so; it never reads as "no sources".
const unknown = computed(() => {
  if (listed.state.value === 'missing') return 'The node does not list the sources of a bucket.'
  if (listed.state.value === 'failed') return `The sources could not be read: ${listed.error.value}`
  return null
})
const none = computed(() => !loading.value && !rows.value.length && !unknown.value && listed.complete.value)
</script>

<template>
  <section aria-label="File sources">
    <!-- Without a source the whole section is one row, like the other settings that are not set. -->
    <div v-if="none" class="surface">
      <SettingRow label="File sources" :icon="FolderInput">
        <template #hint><InfoHint :label="ABOUT" name="About File sources" /></template>
        No sync or linked folder
      </SettingRow>
    </div>
    <template v-else>
    <SectionHeading title="File sources" :icon="FolderInput" :info="ABOUT" />
    <div class="surface">
      <div v-if="loading && !rows.length" class="p-5"><Skeleton class="h-8 w-64" /></div>
      <ul v-else-if="rows.length" class="divide-y divide-border-subtle">
        <li v-for="row in shown" :key="row.key">
          <SettingRow :label="row.label" :icon="row.question === 'sync' ? FolderSync : HardDrive">
            <span v-if="row.place" class="break-all font-mono text-[13px] text-foreground">{{ row.place }}</span>
            <span class="break-words">{{ row.value }}</span>
          </SettingRow>
        </li>
      </ul>
      <p v-if="unknown" class="px-5 py-4 text-[13px] text-muted-foreground">{{ unknown }}</p>
      <p v-else-if="!loading && !listed.complete.value" class="border-t border-border-subtle px-5 py-3 text-[13px] text-muted-foreground first:border-t-0">More sources exist than are listed</p>
      <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="total" class="border-t border-border-subtle" />
    </div>
    </template>
  </section>
</template>
