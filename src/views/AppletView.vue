<script setup lang="ts">
// The workspace of one applet (`?node=` is the node that hosts it, `?tab=` the open tab): its state,
// Open, Pause or Resume and Take down in the header, then the tabs of tabs.ts. Every change goes to
// the host node with the revision that was read; the line above the tabs says how it went.
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import { WORKSPACE_TABS } from '@/components/applets/tabs'
import { useApplet } from '@/components/applets/record'
import { provideWorkspace } from '@/components/applets/workspace'
import { featureAnswer } from '@/composables/aruna/effectiveFeatures'
import { changeApplet, takeDown } from '@/lib/api/applets'
import { addressOf } from '@/lib/applets/access'
import { mayPause, mayResume, mayTakeDown } from '@/lib/applets/rights'
import { pauseAsks, PAUSE_TEXT } from '@/lib/applets/outcome'
import { featureText } from '@/lib/automations/refusals'
import { copyToClipboard } from '@/lib/utils'
import { AppWindow, Ban, Copy, Ellipsis, Pause, Play, RefreshCw } from '@lucide/vue'
import { useSectionLink } from '@/components/workbench/switched'

const route = useRoute()
const router = useRouter()
const appletId = computed(() => String(route.params.appletId ?? ''))
const nodeId = computed(() => (typeof route.query.node === 'string' && route.query.node ? route.query.node : null))
const record = useApplet(appletId, nodeId)
const workspace = provideWorkspace(record)
const applet = computed(() => record.applet.value)
const access = workspace.access
const said = workspace.said

const tabs = computed(() => (applet.value ? WORKSPACE_TABS.filter((entry) => !entry.shown || entry.shown(workspace)) : []))
const tab = computed(() => {
  const asked = tabs.value.find((entry) => entry.value === route.query.tab)
  return (asked ?? tabs.value[0])?.value ?? 'overview'
})
function setTab(next: string) {
  const query = { ...route.query }
  if (next === tabs.value[0]?.value) delete query.tab
  else query.tab = next
  void router.replace({ query })
}

const gone = computed(() => applet.value?.lifecycle === 'taken_down')
const canPause = computed(() => Boolean(applet.value && mayPause(applet.value, access.value)))
const canResume = computed(() => Boolean(applet.value && mayResume(applet.value, access.value)))
const canTakeDown = computed(() => Boolean(applet.value && mayTakeDown(applet.value, access.value)))
const opens = computed(() => applet.value?.serving === 'live')
const hosting = computed(() => record.settings.value?.hosting ?? null)
const appletsOff = computed(() => {
  const found = applet.value ? featureAnswer(applet.value.group_id, applet.value.host_node)?.features?.applets : null
  return found?.state === 'off' ? featureText('applets', found.reason) : null
})

// Pausing an applet that serves visitors asks first; the question shows its own failure.
const pausing = ref(false)
const pauseError = ref<string | null>(null)
function pause() {
  pauseError.value = null
  if (applet.value && pauseAsks(applet.value)) pausing.value = true
  else void pauseNow()
}
async function pauseNow() {
  const result = await workspace.change('pause', (client, target) => changeApplet(target.applet_id, 'pause', target.revision, client), (next) => `${next.name} is paused. It serves nothing until it is resumed.`, 'applet', pausing.value ? 'dialog' : 'page')
  if (result.ok) pausing.value = false
  else if (pausing.value) pauseError.value = result.text
}
function resume() {
  void workspace.change('resume', (client, target) => changeApplet(target.applet_id, 'resume', target.revision, client), (next) => `${next.name} is live again.`)
}

const takingDown = ref(false)
const takeDownError = ref<string | null>(null)
async function confirmTakeDown() {
  takeDownError.value = null
  const result = await workspace.change('takedown', (client, target) => takeDown(target.applet_id, null, target.revision, client), (next) => `${next.name} is taken down. Its address serves nothing from now on.`, 'applet', 'dialog')
  if (result.ok) takingDown.value = false
  else takeDownError.value = result.text
}
const copied = ref(false)
async function copyAddress() {
  if (!applet.value) return
  await copyToClipboard(addressOf(applet.value.host))
  copied.value = true
}
// The lines and questions above belong to one applet; another applet opens without them.
watch([appletId, nodeId], () => {
  said.value = null
  copied.value = false
  pausing.value = false
  pauseError.value = null
  takingDown.value = false
  takeDownError.value = null
})
// The applets list of the Monitor, while it shows or can say that applets are off.
const appletsLink = useSectionLink('applets', '#monitor-applets')
</script>

<template>
  <div>
    <PageHeader
      :title="applet?.name ?? 'Applet'"
      :icon="AppWindow"
      :crumbs="[...(appletsLink ? [{ label: 'Applets', to: appletsLink }] : []), ...(applet ? [{ label: applet.name }] : [])]"
      :docs="{ topic: 'applets', section: 'What an applet is' }"
    >
      <template v-if="applet" #actions>
        <Button v-if="opens" size="sm" as-child>
          <a :href="addressOf(applet.host)" target="_blank" rel="noopener" data-applet-open><AppWindow class="h-3.5 w-3.5" /> Open</a>
        </Button>
        <Button v-if="canPause" variant="outline" size="sm" :disabled="Boolean(record.acting.value)" @click="pause"><Pause class="h-3.5 w-3.5" /> Pause</Button>
        <Button v-else-if="canResume" variant="outline" size="sm" :disabled="Boolean(record.acting.value)" @click="resume"><Play class="h-3.5 w-3.5" /> Resume</Button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="outline" size="icon" class="h-8 w-8" :title="`More actions for ${applet.name}`" :aria-label="`More actions for ${applet.name}`"><Ellipsis class="size-3.5" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem v-if="!gone" @click="copyAddress"><Copy class="h-3.5 w-3.5" /> Copy the address</DropdownMenuItem>
            <DropdownMenuItem @click="record.reload()"><RefreshCw class="h-3.5 w-3.5" /> Refresh</DropdownMenuItem>
            <template v-if="canTakeDown">
              <DropdownMenuSeparator />
              <DropdownMenuItem class="text-destructive focus:text-destructive" data-applet-takedown @click="takeDownError = null; takingDown = true"><Ban class="h-3.5 w-3.5" /> Take the applet down</DropdownMenuItem>
            </template>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
    </PageHeader>

    <div class="w-full page-x py-6">
      <SectionSkeleton v-if="record.loadState.value === 'loading'" />
      <EmptyState v-else-if="record.loadState.value === 'missing'" title="No such applet" :description="record.error.value ?? undefined">
        <Button v-if="appletsLink" variant="outline" size="sm" @click="router.push(appletsLink)">All applets</Button>
      </EmptyState>
      <Notice v-else-if="record.loadState.value === 'error'" tone="error" title="The applet is not known right now" class="flex flex-wrap items-center gap-2" data-applet-unread>
        <span class="flex-1">{{ record.error.value }}</span>
        <Button variant="outline" size="sm" @click="record.reload()">Try again</Button>
      </Notice>
      <template v-else-if="applet">
        <div class="mb-4 space-y-2 empty:hidden">
          <Notice v-if="said" :tone="said.ok ? 'success' : 'error'" role="status" class="flex flex-wrap items-center gap-2" data-applet-said>
            <span class="flex-1">{{ said.text }}</span>
            <Button v-if="said.unconfirmed" variant="outline" size="sm" @click="said = null; record.reload()">Read it again</Button>
          </Notice>
          <Notice v-if="copied" tone="success" role="status">The address is copied.</Notice>
          <Notice v-if="record.error.value" tone="warning" class="flex flex-wrap items-center gap-2">
            <span class="flex-1">It could not be read again: {{ record.error.value }} What shows is the last answer.</span>
            <Button variant="outline" size="sm" @click="record.reload()">Try again</Button>
          </Notice>
          <Notice v-if="gone" tone="info">This applet was taken down for good. Its address serves nothing and it takes no new versions.</Notice>
          <Notice v-if="appletsOff && !gone" tone="warning">{{ appletsOff }} The applet is not served until applets are on again.</Notice>
          <Notice v-if="record.settingsLoad.value === 'failed'" tone="warning">The settings of its node are not known right now. Changes that depend on them are left out.</Notice>
          <Notice v-else-if="record.settingsLoad.value === 'ready' && !hosting && !gone" tone="warning">Its node hosts no applets now, so it serves nothing.</Notice>
          <Notice v-if="access.write === false" tone="info">You may read this applet, but not change it.</Notice>
        </div>
        <Tabs :model-value="tab" @update:model-value="setTab">
          <TabsList aria-label="Applet sections" :picker="tabs.map((entry) => ({ value: entry.value, label: entry.label, icon: entry.icon }))">
            <TabsTrigger v-for="entry in tabs" :key="entry.value" :value="entry.value" :icon="entry.icon">{{ entry.label }}</TabsTrigger>
          </TabsList>
          <TabsContent v-for="entry in tabs" :key="entry.value" :value="entry.value" class="mt-6">
            <component :is="entry.component" />
          </TabsContent>
        </Tabs>
      </template>
    </div>

    <ConfirmDialog
      v-if="applet"
      :open="pausing"
      :title="`Pause ${applet.name}`"
      :description="PAUSE_TEXT"
      confirm-label="Pause"
      :busy="record.acting.value === 'pause'"
      :error="pauseError"
      @update:open="(open: boolean) => (pausing = open)"
      @confirm="pauseNow"
    />
    <ConfirmDialog
      v-if="applet"
      :open="takingDown"
      :title="`Permanently retire ${applet.name}`"
      description="Permanently closes the address, cancels pending approval and blocks new versions. The record stays. The address cannot be reused."
      confirm-label="Take down"
      :typed="applet.host"
      :busy="record.acting.value === 'takedown'"
      :error="takeDownError"
      @update:open="(open: boolean) => (takingDown = open)"
      @confirm="confirmTakeDown"
    />
  </div>
</template>
