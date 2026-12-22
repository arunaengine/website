<script setup lang="ts">
// The releases of a database bucket and a form to publish one. A release is a tagged file that
// pins the exact version of every file under a folder; the node that holds the bucket lists them.
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { apiErrorMessage, getRun, releasePreparation, type ReleaseItem, type ReleaseListResponse } from '@/lib/api'
import { ARUNA_CONTENT_W3ID_PREFIX, versionObjectId } from '@/lib/contentIdentity'
import { pageIdentifier } from '@/lib/databases'
import { releaseKey, versionTime } from '@/lib/releases'
import { crateGraph, crateRootId, stringProp } from '@/lib/dataEntities'
import { Plus, Tag } from '@lucide/vue'
import { formatDate } from '@/lib/utils'

const props = defineProps<{ bucket: string; nodeId: string | null; canPublish: boolean; page?: string }>()

const { listReleases, publishRelease, sessionEpoch, nodeInfo, fetchRoCrateRaw } = useAruna()

const listed = ref<ReleaseListResponse | null>(null)
const failure = ref<string | null>(null)
const publishing = ref(false)
const form = ref({ label: '', prefix: '', page: '', key: '' })
const keyEdited = ref(false)
const busy = ref(false)
const published = ref<string | null>(null)
let runs = 0

// Who made each release: the preparation runs its crate names, linked to their run records. The
// release route writes the crate file itself, so the file's own origin says nothing about this.
type Maker = { text: string; record: string | null }
const makers = ref<Record<string, Maker>>({})
const UNKNOWN: Maker = { text: 'Unknown', record: null }

async function makerOf(item: ReleaseItem): Promise<Maker> {
  try {
    const client = await nodeClientReady(props.nodeId)
    const realmId = nodeInfo.value?.node.realm_id
    const node = props.nodeId ?? nodeInfo.value?.node.peer_id
    if (!realmId || !node) return UNKNOWN
    const objectId = `${ARUNA_CONTENT_W3ID_PREFIX}${versionObjectId(realmId, node, props.bucket, item.key, item.version_id)}`
    const runIds = await releasePreparation(objectId, client)
    if (!runIds.length) return { text: 'By hand', record: null }
    const more = runIds.length > 1 ? ` and ${runIds.length - 1} more` : ''
    const run = await getRun(runIds[0]!, client).catch(() => null)
    if (!run?.run_crate) return { text: `A run${more}`, record: null }
    const name = await fetchRoCrateRaw(run.run_crate).then((crate) => {
      const root = crateRootId(crate)
      return stringProp(crateGraph(crate).find((entity) => entity['@id'] === root)?.name)
    }, () => undefined)
    return { text: `${name ?? 'A run, open its record'}${more}`, record: run.run_crate }
  } catch {
    return UNKNOWN
  }
}

async function load() {
  const run = ++runs
  try {
    const answer = await listReleases(props.bucket, props.nodeId)
    if (run !== runs) return
    listed.value = answer
    failure.value = null
    const found = await Promise.all(answer.releases.map(async (item) => [item.version_id, await makerOf(item)] as const))
    if (run === runs) makers.value = Object.fromEntries(found)
  } catch (cause) {
    if (run === runs) failure.value = apiErrorMessage(cause)
  }
}

watch(() => [props.bucket, props.nodeId], () => {
  listed.value = null
  publishing.value = false
  void load()
}, { immediate: true })
watch(() => sessionEpoch.value, () => void load())

watch(() => form.value.label, (label) => {
  if (!keyEdited.value) form.value.key = releaseKey(label)
})

function open() {
  form.value = { label: '', prefix: '', page: props.page ?? '', key: '' }
  keyEdited.value = false
  published.value = null
  publishing.value = true
}

const ready = computed(() => form.value.label.trim() && form.value.key.trim() && !busy.value)

async function publish() {
  busy.value = true
  failure.value = null
  try {
    const page = pageIdentifier(form.value.page)
    const answer = await publishRelease(props.bucket, {
      key: form.value.key.trim(),
      label: form.value.label.trim(),
      prefix: form.value.prefix.trim(),
      upstream: page ? [page] : [],
      preparation: [],
    }, props.nodeId)
    published.value = answer.replayed ? 'This release was already published.' : `Published with ${answer.files} files.`
    publishing.value = false
    void load()
  } catch (cause) {
    failure.value = apiErrorMessage(cause)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section>
    <SectionHeading title="Releases" :icon="Tag" :count="listed ? String(listed.releases.length) : undefined">
      <template v-if="canPublish && !publishing" #actions>
        <Button size="sm" variant="outline" @click="open"><Plus class="h-3.5 w-3.5" /> Publish release</Button>
      </template>
    </SectionHeading>
    <div class="surface space-y-3 p-5">
    <Spinner v-if="!listed && !failure" show-label label="Reading the releases…" />
    <table v-else-if="listed?.releases.length" class="w-full text-left text-xs">
      <thead class="border-b border-border-subtle text-muted-foreground">
        <tr>
          <th class="py-2 font-medium">Version</th>
          <th class="py-2 font-medium">Files</th>
          <th class="py-2 font-medium">Made by</th>
          <th class="py-2 font-medium">Published</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-border-subtle">
        <tr v-for="item in listed.releases" :key="item.version_id">
          <td class="py-2.5 font-medium" :title="item.key">{{ item.label }}</td>
          <td class="py-2.5"><span v-if="item.prefix" class="font-mono">{{ item.prefix }}</span><template v-else>Whole bucket</template></td>
          <td class="py-2.5">
            <RouterLink
              v-if="makers[item.version_id]?.record"
              :to="{ name: 'dataset', params: { id: makers[item.version_id]!.record! } }"
              class="text-primary hover:underline"
            >{{ makers[item.version_id]!.text }}</RouterLink>
            <span v-else :class="makers[item.version_id] ? '' : 'text-muted-foreground'">{{ makers[item.version_id]?.text ?? '…' }}</span>
          </td>
          <td class="py-2.5 text-muted-foreground">{{ formatDate(versionTime(item.version_id) ?? NaN) || 'Unknown' }}</td>
        </tr>
      </tbody>
    </table>
    <p v-else-if="listed" class="text-xs text-muted-foreground">No releases yet.</p>
    <p v-if="listed && !listed.complete" class="text-xs text-muted-foreground">This node does not hold every part of the bucket, so releases may be missing.</p>
    <p v-if="published" role="status" class="text-xs text-muted-foreground">{{ published }}</p>

    <div v-if="publishing" class="space-y-3 rounded-md border border-border bg-muted/40 p-4">
      <div class="grid gap-3 text-sm sm:grid-cols-[11rem_1fr] sm:items-center">
        <label for="release-label" class="text-muted-foreground">Version</label>
        <Input id="release-label" v-model="form.label" placeholder="6.0 (full)" />
        <label for="release-prefix" class="text-muted-foreground">Folder with the files</label>
        <Input id="release-prefix" v-model="form.prefix" class="font-mono text-xs" placeholder="db/ (empty for the whole bucket)" />
        <label for="release-page" class="text-muted-foreground">Source (DOI or link)</label>
        <Input id="release-page" v-model="form.page" class="font-mono text-xs" />
        <label for="release-key" class="text-muted-foreground">Save the release file as</label>
        <Input id="release-key" v-model="form.key" class="font-mono text-xs" @input="keyEdited = true" />
      </div>
      <p class="text-xs text-muted-foreground">The release pins the exact version of every file and cannot be changed later.</p>
      <div class="flex items-center gap-2">
        <Button size="sm" :disabled="!ready" @click="publish">Publish</Button>
        <Button size="sm" variant="ghost" @click="publishing = false">Cancel</Button>
        <Spinner v-if="busy" />
      </div>
    </div>
    <Notice v-if="failure" tone="error">{{ failure }}</Notice>
  </div>
  </section>
</template>
