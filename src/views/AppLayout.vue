<script setup lang="ts">
import SideNav from '@/components/layout/SideNav.vue'
import TopBar from '@/components/dashboard/TopBar.vue'
import GlobalErrorBanner from '@/components/layout/GlobalErrorBanner.vue'
import KeyIssueNotice from '@/components/storage/KeyIssueNotice.vue'
import MobileNav from '@/components/dashboard/MobileNav.vue'
import RealmUnreachable from '@/components/layout/RealmUnreachable.vue'
import LinkOffer from '@/components/federation/LinkOffer.vue'
import FeatureHidden from '@/components/layout/FeatureHidden.vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { bootRestoring } from '@/composables/aruna/restoreGate'
import { accountChanges } from '@/composables/aruna/state'
import Spinner from '@/components/ui/Spinner.vue'
import { assistantOpen, assistantPageOpen } from '@/composables/assistantState'
import { useAssistantDesk } from '@/composables/useAssistantDesk'
import { bindTourRouter, tourActive } from '@/composables/useTour'
import { bindTutorialRouter, tutorialActive } from '@/lib/tutorial/session'
import { uploadQueueItems } from '@/composables/uploadQueueState'
import { asyncChunkError } from '@/lib/chunk-recovery'
import { probeRealm, realmReach } from '@/lib/desktopBoot'
import { legalLinks } from '@/lib/config'

const legal = legalLinks()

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
const prefetchedRoutes = new Set<string>()
const { bootstrapped, refresh } = useAruna()
if (typeof window !== 'undefined' && !bootstrapped.value) void refresh()
// A realm that never answered blocks every view here; on the web it never does.
const unreachable = computed(() => realmReach.value === 'unreachable')

onMounted(() => void probeRealm())

// Warm only route chunks from an already-mounted app shell. The shell has
// loaded the shared session module before this handler can run, so importing a
// destination cannot start another bootstrap request; no API work is done for
// links outside the app shell.
function prefetchRoute(event: Event) {
  if (typeof window === 'undefined') return
  const target = event.target
  if (!(target instanceof Element)) return
  const anchor = target.closest<HTMLAnchorElement>('a[href]')
  if (!anchor || anchor.origin !== window.location.origin) return
  const path = `${anchor.pathname}${anchor.search}${anchor.hash}`
  if (path !== '/app' && !path.startsWith('/app/')) return

  const resolved = router.resolve(path)
  if (resolved.fullPath === route.fullPath || prefetchedRoutes.has(resolved.fullPath)) return
  const loaders: Array<() => unknown> = []
  for (const record of resolved.matched) {
    const component = record.components?.default
    if (typeof component === 'function') loaders.push(component as () => unknown)
  }
  if (!loaders.length) return

  prefetchedRoutes.add(resolved.fullPath)
  for (const load of loaders) {
    void Promise.resolve(load()).catch(() => {
      prefetchedRoutes.delete(resolved.fullPath)
    })
  }
}

// On SPA route change move focus to the main landmark so keyboard/SR users
// land on the new content instead of a stale control. Skip when a hash is
// present so the established one-shot post-load anchor-scroll patterns
// (#storage, #join-requests, …) are not disturbed; preventScroll leaves the
// router's scrollBehavior in charge of scrolling.
watch(
  () => route.path,
  () => {
    if (route.hash) return
    void nextTick(() => mainEl.value?.focus({ preventScroll: true }))
  },
)
</script>

<template>
  <div
    class="app-shell flex min-h-full bg-background"
    @pointerover.capture="prefetchRoute"
    @focusin.capture="prefetchRoute"
  >
    <a
      href="#main-content"
      class="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:ring-2 focus:ring-ring"
      >Skip to content</a
    >
    <SideNav />
    <div class="flex min-w-0 flex-1 flex-col">
      <TopBar />
      <GlobalErrorBanner />
      <main
        id="main-content"
        ref="mainEl"
        tabindex="-1"
        class="flex flex-1 flex-col overflow-x-clip outline-none"
        :class="legal.length ? '' : route.name === 'assistant' ? 'pb-20 md:pb-0' : 'pb-32 md:pb-20'"
      >
        <RealmUnreachable v-if="unreachable" />
        <template v-else>
          <LinkOffer />
          <!-- Pages start once the stored sign-in is back, so their first load is not discarded. -->
          <Spinner v-if="bootRestoring" label="Signing in" class="m-6" />
          <!-- A page whose feature is off for the group says why instead of opening. -->
          <div v-else class="page-body"><FeatureHidden><RouterView :key="accountChanges" /></FeatureHidden></div>
        </template>
        <!-- Its least height is the room that `main` keeps free, so a tall page ends where it did. -->
        <div class="page-ground" :class="legal.length ? '' : '-mb-20 min-h-20'" aria-hidden="true"><div class="empty-ground" /></div>
      </main>
      <!-- One quiet line at the end of every page. The room below the content keeps every control
           clear of the assistant button and, on mobile, of the bottom bar. -->
      <nav v-if="legal.length" aria-label="Legal" class="flex flex-wrap justify-end gap-x-3 page-x pb-32 pt-6 text-[11px] md:pb-20">
        <template v-for="(link, index) in legal" :key="index">
          <a v-if="link.external" :href="link.href" target="_blank" rel="noopener noreferrer" class="whitespace-nowrap text-muted-foreground/75 hover:underline">{{ link.label }}</a>
          <RouterLink v-else :to="link.href" class="whitespace-nowrap text-muted-foreground/75 hover:underline">{{ link.label }}</RouterLink>
        </template>
      </nav>
    </div>
    <MobileNav />
    <!-- Uploads run through the shared queue and survive navigation, so the
         floating transfers panel lives at the layout, bottom-right. -->
    <TransfersPanel v-if="uploadQueueItems.length" />
    <KeyIssueNotice />
    <!-- While the Desk shows the Assistant window, the window holds the chat. -->
    <AssistantPanel v-if="assistantOpen && !deskChat && !assistantPageOpen" />
    <AssistantLauncher />
    <TourOverlay v-if="tourActive" />
    <TutorialOverlay v-if="tutorialActive" />
  </div>
</template>
