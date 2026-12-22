<script setup lang="ts">
// Where the files of a linked bucket are, with Change opening its Edit in the group Storage tab.
import FactTile from '@/components/ui/FactTile.vue'
import { HardDrive, Pencil, Upload, Folder } from '@lucide/vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import { useAruna } from '@/composables/useAruna'
import { listBackendImports, type BackendImport } from '@/lib/api'
import { shownPattern } from '@/lib/bucketNaming'
import { splitPath } from '@/lib/storageRules'

const props = defineProps<{ bucket: string; groupId: string | null }>()

const { apiBaseUrl, authToken, sessionEpoch, listGroupBackends } = useAruna()

const lines = ref<{ link: BackendImport; storage: string; place: string }[]>([])
let generation = 0

// Only group admins can read the links; for everyone else, or on an older node, the line stays away.
async function load() {
  const id = ++generation
  lines.value = []
  const groupId = props.groupId
  if (!groupId) return
  try {
    const [links, listed] = await Promise.all([
      listBackendImports(groupId, { baseUrl: apiBaseUrl.value, token: authToken.value }),
      listGroupBackends(groupId),
    ])
    if (id !== generation) return
    lines.value = links
      .filter((link) => link.bucket === props.bucket)
      .map((link) => {
        const backend = listed.backends.find((entry) => entry.backend_id === link.backend_id)
        if (!backend) return { link, storage: 'Your storage', place: link.backend_prefix }
        const { bucket, folder } = splitPath(backend, link.backend_prefix)
        const path = folder.replace(/\/+$/, '')
        return { link, storage: backend.name, place: path ? `${bucket}/${path}` : bucket }
      })
  } catch {
    if (id === generation) lines.value = []
  }
}

watch(() => [props.bucket, props.groupId, sessionEpoch.value], load, { immediate: true })
</script>

<template>
  <section v-for="{ link, storage, place } in lines" :key="link.import_id" class="lg:col-span-2" data-testid="link-note">
    <SectionHeading title="Storage location" :icon="HardDrive">
      <template #actions>
        <Button as-child variant="outline" size="sm">
          <RouterLink :to="{ name: 'group', params: { id: groupId! }, query: { tab: 'storage', link: link.import_id } }"><Pencil class="size-3.5" /> Change storage</RouterLink>
        </Button>
      </template>
    </SectionHeading>
    <dl class="surface grid grid-cols-2 gap-x-4 gap-y-5 p-5 sm:grid-cols-3">
      <FactTile :icon="HardDrive" label="Storage">{{ storage }}</FactTile>
      <FactTile :icon="Folder" label="Folder" class="max-sm:order-last max-sm:col-span-2"><span class="break-all font-mono text-[13px]">{{ place }}</span></FactTile>
      <FactTile :icon="Upload" label="New uploads"><template v-if="shownPattern(link.write_pattern) === '{name}'">Original names</template><span v-else class="break-all font-mono text-[13px]">{{ shownPattern(link.write_pattern) }}</span></FactTile>
    </dl>
  </section>
</template>
