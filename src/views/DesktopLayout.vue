<script setup lang="ts">
// App shell of Aruna Desktop. Same bones as AppLayout and the same navigation
// definition, with this computer's own surfaces behind it. No mobile bar: this
// shell only ever runs in a desktop window.
import SideNav from '@/components/layout/SideNav.vue'
import TopBar from '@/components/dashboard/TopBar.vue'
import GlobalErrorBanner from '@/components/layout/GlobalErrorBanner.vue'
import KeyIssueNotice from '@/components/storage/KeyIssueNotice.vue'
import RealmUnreachable from '@/components/layout/RealmUnreachable.vue'
import NodeDown from '@/components/layout/NodeDown.vue'
import UpdateRequiredView from '@/views/desktop/UpdateRequiredView.vue'
import FeatureHidden from '@/components/layout/FeatureHidden.vue'
import Notice from '@/components/ui/Notice.vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { bootRestoring } from '@/composables/aruna/restoreGate'
import { accountChanges } from '@/composables/aruna/state'
import Spinner from '@/components/ui/Spinner.vue'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { uploadQueueItems } from '@/composables/uploadQueueState'
import { assistantOffered, assistantOpen, assistantPageOpen } from '@/composables/assistantState'
import { useAssistantDesk } from '@/composables/useAssistantDesk'
import { bindTourRouter, tourActive } from '@/composables/useTour'
import { bindTutorialRouter, tutorialActive } from '@/lib/tutorial/session'
import { useDeviceStatus } from '@/composables/useDeviceStatus'
import { isDesktop } from '@/lib/desktop'
import { appQuit } from '@/lib/desktopBridge'
import { probeRealm, realmReach } from '@/lib/desktopBoot'
import { asyncChunkError } from '@/lib/chunk-recovery'
import { errorMessage } from '@/lib/utils'
import { navEntries, navRowClass, type NavEntry } from '@/components/layout/nav'
import { Power } from '@lucide/vue'

const TransfersPanel = defineAsyncComponent({
  loader: () => import('@/components/data/TransfersPanel.vue'),
  onError: asyncChunkError,
})

import AssistantLauncher from '@/components/assistant/AssistantLauncher.vue'

const AssistantPanel = defineAsyncComponent({
  loader: () => import('@/components/assistant/AssistantPanel.vue'),
  onError: asyncChunkError,
})
const { chatWindow: deskChat } = useAssistantDesk()

const TourOverlay = defineAsyncComponent({
  loader: () => import('@/components/docs/TourOverlay.vue'),
  onError: asyncChunkError,
})

const TutorialOverlay = defineAsyncComponent({
  loader: () => import('@/components/tutorial/TutorialOverlay.vue'),
  onError: asyncChunkError,
})

const route = useRoute()
const router = useRouter()
bindTourRouter(router)
bindTutorialRouter(router)
const mainEl = ref<HTMLElement | null>(null)
const unreachable = computed(() => realmReach.value === 'unreachable')
const quitting = ref(false)
const quitError = ref<string | null>(null)

const { bootstrapped, refresh, isRealmAdmin, canInspectUsers } = useAruna()
const { shown } = usePortalFeatures()
if (typeof window !== 'undefined' && !bootstrapped.value) void refresh()
const { status, loaded, state, start: watchNode, stop: unwatchNode } = useDeviceStatus()
// The shell starts no node while the app and the realm differ; only this screen is left.
const update = computed(() => status.value?.updateRequired ?? null)
const nodeDown = computed(
  () =>
    loaded.value &&
    route.name !== 'device' &&
    ((state.value === 'stopped' && status.value?.realmMismatch != null) ||
      (status.value?.enrolled === true && (state.value === 'stopped' || state.value === 'error'))),
)

async function quit(): Promise<void> {
  quitting.value = true
  quitError.value = null
  try {
    await appQuit()
  } catch (err) {
    quitError.value = errorMessage(err)
    quitting.value = false
  }
}

const items = computed<NavEntry[]>(() =>
  navEntries({
    desktop: true,
    isRealmAdmin: isRealmAdmin.value,
    canInspectUsers: canInspectUsers.value,
    assistant: assistantOffered.value,
    shown,
  }),
)

// The tauri:// protocol caches nothing, so the main pages load once while the app is idle.
function prefetchPages(): void {
  for (const item of items.value) {
    if ('separator' in item) continue
    for (const record of router.resolve(item.to).matched) {
      const load = record.components?.default
      if (typeof load === 'function') void (load as () => Promise<unknown>)().catch(() => undefined)
    }
  }
}

onMounted(() => {
  void probeRealm()
  watchNode()
  if (!isDesktop()) return
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(prefetchPages, { timeout: 5_000 })
  else window.setTimeout(prefetchPages, 2_000)
})
onUnmounted(unwatchNode)

// Same focus hand-off as the portal shell: a route change moves focus to the
// main landmark unless a hash owns the scroll position.
watch(
  () => route.path,
  () => {
    if (route.hash) return
    void nextTick(() => mainEl.value?.focus({ preventScroll: true }))
  },
)
</script>

<template>
  <UpdateRequiredView v-if="update" :local="update.local" :realm="update.realm" />
  <div v-else class="app-shell flex min-h-full bg-background">
    <a
      href="#main-content"
      class="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:ring-2 focus:ring-ring"
      >Skip to content</a
    >
    <SideNav :items="items" :back-link="false">
      <template #footer="{ collapsed }">
        <button
          type="button"
          :disabled="quitting"
          :title="collapsed ? 'Quit Aruna Desktop' : undefined"
          :aria-label="collapsed ? 'Quit Aruna Desktop' : undefined"
          :class="[
            navRowClass(collapsed),
            'text-destructive/80 hover:bg-destructive/[0.08] hover:text-destructive disabled:opacity-60',
          ]"
          @click="quit"
        >
          <Power class="h-4 w-4 shrink-0" />
          <span v-if="!collapsed">{{ quitting ? 'Quitting…' : 'Quit Aruna Desktop' }}</span>
        </button>
        <Notice v-if="quitError" tone="error" class="mt-1 break-all">{{ quitError }}</Notice>
      </template>
    </SideNav>
    <div class="flex min-w-0 flex-1 flex-col">
      <TopBar variant="desktop" />
      <GlobalErrorBanner />
      <main id="main-content" ref="mainEl" tabindex="-1" class="flex flex-1 flex-col overflow-x-clip outline-none" :class="route.name === 'assistant' ? 'pb-20 md:pb-0' : 'pb-32 md:pb-20'">
        <RealmUnreachable v-if="unreachable" />
        <NodeDown v-else-if="nodeDown" />
        <template v-else>
          <!-- Pages start once the stored sign-in is back, so their first load is not discarded. -->
          <Spinner v-if="bootRestoring" label="Signing in" class="m-6" />
          <!-- A page whose feature is off for the group says why instead of opening. -->
          <div v-else class="page-body"><FeatureHidden><RouterView :key="accountChanges" /></FeatureHidden></div>
        </template>
        <!-- Its least height is the room that `main` keeps free, so a tall page ends where it did. -->
        <div class="page-ground -mb-20 min-h-20" aria-hidden="true"><div class="empty-ground" /></div>
      </main>
    </div>
    <TransfersPanel v-if="uploadQueueItems.length" />
    <KeyIssueNotice />
    <!-- While the Desk shows the Assistant window, the window holds the chat. -->
    <AssistantPanel v-if="assistantOpen && !deskChat && !assistantPageOpen" />
    <AssistantLauncher />
    <TourOverlay v-if="tourActive" />
    <TutorialOverlay v-if="tutorialActive" />
  </div>
</template>
