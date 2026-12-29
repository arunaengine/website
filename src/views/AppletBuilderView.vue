<script setup lang="ts">
// A new applet (`/app/compute/applets/new`): built by hand in four parts or with the assistant, the
// name asked last. Save makes it on its host node in three calls, each sent once; when one has no
// answer the page says what exists and goes on from there only when the person asks.
import { computed, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAppletAccess } from '@/components/applets/access'
import BuilderParts from '@/components/applets/builder/BuilderParts.vue'
import BuilderPreview from '@/components/applets/builder/BuilderPreview.vue'
import WizardSteps from '@/components/onboarding/WizardSteps.vue'
import { appletBridge } from '@/components/applets/builder/bridge'
import { useBuilderChoices } from '@/components/applets/builder/choices'
import { provideBuilderPage, SAVE_MESSAGE } from '@/components/applets/builder/page'
import { useBuilder, type BuildWay } from '@/components/applets/builder/state'
import { assistantAvailable, assistantOpen } from '@/composables/assistantState'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { provideAppletBridge } from '@/composables/useAssistantApplet'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId } from '@/composables/useGroupSelection'
import { providePageContext } from '@/composables/usePageContext'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { listMetadataPage } from '@/composables/aruna/catalog'
import { createMetadata } from '@/composables/aruna/documents'
import type { CreateMetadataRequest } from '@/lib/api'
import { commitSource, createApplet, getApplet, getSource, listApplets, releaseVersion } from '@/lib/api/applets'
import { makeApplet, madeWords, STEP_WORDS, type MakeCalls, type MakeFailure } from '@/lib/applets/making'
import { APPLET_ROOT, savedFiles } from '@/lib/applets/page'
import { datasetName, NEW_DATASET, partHead, PARTS } from '@/lib/applets/steps'
import { GRAPH_GROUND } from '@/lib/graphGround'
import { APPLET_PAGE } from '@/lib/assistant/prompt'
import { AppWindow, Pencil, Save, Sparkles } from '@lucide/vue'
import { useSectionLink } from '@/components/workbench/switched'

const router = useRouter()
const { userInfo } = useAruna()
const groupId = computed(() => activeGroupId.value ?? '')
const groupName = computed(() => userInfo.value?.groups.find((group) => group.group_id === groupId.value)?.display_name ?? 'this group')
const builder = useBuilder(groupId)
const choices = useBuilderChoices(groupId)
const page = provideBuilderPage(builder, choices, groupId, groupName)
const draft = builder.draft
const { access } = useAppletAccess()
const writes = computed(() => access(groupId.value).write)

// ── Build with the assistant ─────────────────────────────────────────────────

const portalFeatures = usePortalFeatures()
const assistantOffered = computed(() => portalFeatures.shown('assistant'))
const offersWay = computed(() => gate.value === 'open' && !locked.value && (assistantOffered.value || draft.way === 'guided'))
const chatSubject = computed(() => `New applet ${draft.chat}`)
providePageContext(() => ({ kind: APPLET_PAGE, title: 'New applet', details: { group: groupName.value, applet: 'not saved yet' } }))
provideAppletBridge(appletBridge(page))

// Lazy, so the chat module stays out of this page's chunk until it is used.
async function openAssistant() {
  const { useAssistantChat } = await import('@/composables/useAssistantChat')
  const { until } = await import('@vueuse/core')
  const chat = useAssistantChat()
  chat.openPanel()
  await until(chat.historyReady).toBe(true)
  const going = chat.chats.value.some((entry) => entry.subject === chatSubject.value && entry.messages.length > 0)
  chat.openWith(going ? '' : 'Help me build this applet.', chatSubject.value)
}
function setWay(way: string) {
  draft.way = way as BuildWay
  if (way === 'guided') void openAssistant()
}

// ── Save ─────────────────────────────────────────────────────────────────────

const making = ref(false)
const failure = ref<MakeFailure | null>(null)
// A taken address is no longer the question once the address is edited.
watch(() => draft.slug, () => {
  if (failure.value?.taken) failure.value = null
})
const ready = computed(() => page.done(0) && page.done(1))
const locked = computed(() => Boolean(draft.made.applet))
const steps = computed(() => PARTS.map((_, index) => partHead(index, draft.spec.kind)))
// By hand the steps follow the open part; with the assistant they follow what is done so far.
const current = computed(() => {
  if (locked.value) return PARTS.length
  if (draft.way === 'hand') return draft.open
  const open = PARTS.findIndex((_, index) => !page.done(index))
  return open < 0 ? PARTS.length : open
})
// No Dataset can be made or changed by this person, so Save would have nowhere to put the files.
const nowhere = computed(() => choices.datasetState.value === 'ready' && !choices.mayCreateDataset.value && !choices.writable.value.length)
const savable = computed(() => gate.value === 'open' && ready.value && !locked.value && !page.size.value && !nowhere.value)
// The last part has Save below its fields, so the header offers it only before that.
const lastPart = computed(() => draft.way === 'hand' && draft.open === PARTS.length - 1)
// A person who may not create a Dataset starts without that choice.
watch(() => [userInfo.value, choices.mayCreateDataset.value] as const, ([info, may]) => {
  if (info && !may && draft.dataset === NEW_DATASET && !draft.made.dataset) draft.dataset = null
}, { immediate: true })

/** The Dataset made for an applet's files: the smallest valid document, private, below applets/. */
function datasetRequest(name: string, slug: string) {
  return {
    group_id: groupId.value,
    path: `applets/${slug}`,
    name: datasetName(name),
    description: `The files of the applet ${name}. The applet builder made this Dataset to keep them and their history.`,
    date_published: new Date().toISOString().slice(0, 10),
    public: false,
    message: SAVE_MESSAGE,
  }
}

const CALLS: MakeCalls = {
  createDataset: (body) => createMetadata(body as CreateMetadataRequest),
  async findDataset(group, path) {
    const page = await listMetadataPage({ group_id: group, path_prefix: path, limit: 10 })
    return page.documents.find((entry) => entry.group_id === group && entry.document_path === path)?.document_id ?? null
  },
  createApplet, listApplets, getApplet, getSource, commitSource, releaseVersion,
}

async function save() {
  failure.value = null
  // Once the applet exists, going on talks to the node that holds it, whatever the form says now.
  const made = draft.made.applet
  if (!made && !page.done(3)) {
    draft.way = 'hand'
    draft.open = 3
    draft.reach = 3
    return
  }
  if (page.size.value && !made) return
  // Files that are not saved yet need the data the draft shows, so a missing table is read again first.
  const source = draft.spec.source
  if (made && !draft.made.commit && source?.type === 'file' && !builder.table.value) {
    making.value = true
    const read = await builder.loadFile(source)
    making.value = false
    if (typeof read === 'string') failure.value = { step: 'commit', text: read, unconfirmed: false, taken: false }
    if (!read || typeof read === 'string') return
  }
  const hostNode = made ? made.host_node : page.host.value?.nodeId ?? null
  const name = draft.name.trim()
  const rooted = Object.fromEntries(Object.entries(savedFiles(draft, name, builder.table.value)).map(([path, content]) => [`${APPLET_ROOT}/${path}`, content]))
  const fresh = draft.dataset === NEW_DATASET
  const epoch = sessionEpoch.value
  // The make belongs to the draft and group it started from, whichever group is open later.
  const owner = builder.ownerKey()
  const input = {
    dataset: fresh ? datasetRequest(name, draft.slug) : null,
    create: { group_id: groupId.value, name, slug: draft.slug, repository: fresh ? null : draft.dataset },
    files: rooted,
    message: SAVE_MESSAGE,
    root: APPLET_ROOT,
  }
  const progress = draft.made
  making.value = true
  try {
    const client = await nodeClientReady(hostNode, epoch)
    const result = await makeApplet(progress, input, CALLS, client, (next) => {
      if (epoch === sessionEpoch.value) builder.updateFor(owner, (value) => (value.made = next))
    })
    if (epoch !== sessionEpoch.value) return
    if (result.failed && builder.ownerKey() !== owner) return
    if (result.failed) {
      failure.value = result.failed
      if (result.failed.taken) {
        draft.way = 'hand'
        draft.open = 3
      }
      return
    }
    const applet = result.made.applet!
    // A web app goes on with its code, any other applet with its overview.
    const next = draft.spec.kind === 'app' ? { tab: 'source' } : {}
    builder.discard(owner)
    if (builder.ownerKey() !== owner) return
    await router.push({ name: 'applet', params: { appletId: applet.applet_id }, query: { node: applet.host_node, ...next } })
  } catch {
    failure.value = { step: 'create', text: 'The node that hosts it could not be reached. Nothing was sent.', unconfirmed: false, taken: false }
  } finally {
    making.value = false
  }
}

const gate = computed<'loading' | 'no-group' | 'no-write' | 'no-host' | 'unknown' | 'open'>(() => {
  if (!groupId.value) return 'no-group'
  if (writes.value === false) return 'no-write'
  if (writes.value === null || choices.hostState.value === 'loading') return 'loading'
  if (choices.hostState.value === 'failed') return 'unknown'
  if (!choices.hosts.value.length) return choices.hostsUnread.value.length ? 'unknown' : 'no-host'
  return 'open'
})
const workspaceOf = computed(() => (draft.made.applet ? { name: 'applet', params: { appletId: draft.made.applet.applet_id }, query: { node: draft.made.applet.host_node } } : null))
// The applets list of the Monitor, while it shows or can say that applets are off.
const appletsLink = useSectionLink('applets', '#monitor-applets')
</script>

<template>
  <div>
    <PageHeader title="New applet" :icon="AppWindow" :crumbs="[...(appletsLink ? [{ label: 'Applets', to: appletsLink }] : []), { label: 'New applet' }]" :docs="{ topic: 'applets', section: 'Make an applet' }">
      <template v-if="offersWay || (savable && !lastPart)" #actions>
        <template v-if="offersWay">
          <Button v-if="draft.way === 'hand'" variant="outline" size="sm" data-builder-way="guided" @click="setWay('guided')"><Sparkles class="size-3.5" /> Build with the assistant</Button>
          <template v-else>
            <Button v-if="assistantAvailable && !assistantOpen" variant="outline" size="sm" data-builder-assistant @click="openAssistant"><Sparkles class="size-3.5" /> Open the assistant</Button>
            <Button variant="outline" size="sm" data-builder-way="hand" @click="setWay('hand')"><Pencil class="size-3.5" /> Back to the form</Button>
          </template>
        </template>
        <Button v-if="savable && !lastPart" variant="outline" size="sm" :disabled="making" data-builder-save @click="save"><Save class="h-3.5 w-3.5" /> Save</Button>
      </template>
    </PageHeader>

    <div class="w-full space-y-6 page-x py-6">
      <SectionSkeleton v-if="gate === 'loading'" />
      <Notice v-else-if="gate === 'no-group'" tone="info" title="No group chosen">Choose a group</Notice>
      <EmptyState v-else-if="gate === 'no-write'" :icon="AppWindow" :title="`You may not create applets in ${groupName}`" description="Ask a group admin for data write access.">
        <Button v-if="appletsLink" variant="outline" size="sm" as-child><RouterLink :to="appletsLink">All applets</RouterLink></Button>
      </EmptyState>
      <EmptyState v-else-if="gate === 'no-host'" :icon="AppWindow" :title="`No node hosts applets for ${groupName}`">
        <Button v-if="appletsLink" variant="outline" size="sm" as-child><RouterLink :to="appletsLink">All applets</RouterLink></Button>
      </EmptyState>
      <Notice v-else-if="gate === 'unknown'" tone="error" title="Hosting nodes unknown" class="flex flex-wrap items-center gap-2">
        <span class="flex-1">{{ choices.hostsUnread.value.length ? `${choices.hostsUnread.value.join(', ')} did not answer.` : 'The nodes did not answer.' }}</span>
        <Button variant="outline" size="sm" @click="choices.reload()">Try again</Button>
      </Notice>

      <template v-else>
        <Notice v-if="making" tone="info" role="status" class="flex items-center gap-2" data-builder-making><Spinner class="size-3.5" /> {{ STEP_WORDS[draft.made.unsure ?? 'create'] }}</Notice>
        <Notice v-else-if="failure || locked" :tone="failure ? 'error' : 'warning'" role="status" class="flex flex-wrap items-center gap-2" data-builder-made>
          <span class="flex-1">
            <template v-if="failure && !failure.taken && !failure.unconfirmed">{{ failure.text }} </template>
            <template v-if="failure?.taken">This address is taken. Choose another one. {{ draft.made.dataset ? 'The Dataset made for its files is used when you save again.' : 'Nothing was made.' }}</template>
            <template v-else>{{ madeWords(draft.made, draft.name.trim()) }} Go on reads what exists first and sends only what is missing.</template>
          </span>
          <Button v-if="locked" variant="outline" size="sm" :disabled="making" data-builder-go-on @click="save">Go on</Button>
          <Button v-if="workspaceOf" variant="ghost" size="sm" as-child><RouterLink :to="workspaceOf">Open its workspace</RouterLink></Button>
          <Button v-if="locked && !making" variant="ghost" size="sm" data-builder-another @click="failure = null; builder.discard()">Start another applet</Button>
        </Notice>
        <Notice v-if="page.size.value && !locked" tone="error" role="alert" data-builder-size>{{ page.size.value }} Nothing is made until it fits.</Notice>

        <p v-if="!locked && draft.way === 'guided' && !assistantAvailable" class="text-xs text-muted-foreground">
          No provider ready <RouterLink :to="{ name: 'settings', query: { tab: 'assistant' } }" class="text-primary hover:underline">Assistant settings</RouterLink>
        </p>

        <section class="surface overflow-hidden" aria-label="Applet">
          <div class="border-b border-border-subtle px-5 py-4"><WizardSteps :steps="steps" :current="current" /></div>
          <div class="grid lg:grid-cols-2">
            <BuilderParts :taken="failure?.taken" :locked="locked" :savable="savable" :saving="making" @save="save" />
            <BuilderPreview class="border-t border-border-subtle lg:min-h-[400px] lg:border-l lg:border-t-0" :class="[GRAPH_GROUND, draft.way === 'hand' && draft.open === 0 && !draft.spec.source && !locked ? 'max-lg:hidden' : '']" />
          </div>
        </section>
      </template>
    </div>
  </div>
</template>
