<script setup lang="ts">
// Desktop first run, once a realm is known: signing in is the way into the
// app, so it owns the window instead of sitting on a guest dashboard. The
// panel itself is the portal's, and the redirect returns through /auth/callback.
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import AppLogo from '@/components/layout/AppLogo.vue'
import RealmUnreachable from '@/components/layout/RealmUnreachable.vue'
import SignInPanel from '@/components/auth/SignInPanel.vue'
import Button from '@/components/ui/Button.vue'
import { useAruna } from '@/composables/useAruna'
import { probeRealm, realmOrigin, realmReach } from '@/lib/desktopBoot'

// Follows the shell: a realm switched under this window renames it in place.
const origin = computed(() => realmOrigin())
const { authToken, bootstrapped, currentUser, refresh } = useAruna()
if (typeof window !== 'undefined' && !bootstrapped.value) void refresh()
const route = useRoute()
const router = useRouter()
const followed = computed(() => (typeof route.query.from === 'string' ? route.query.from : null))
// This page boots the app for a returning owner, so a dead realm is named here
// rather than behind a sign-in button that can only fail.
const unreachable = computed(() => realmReach.value === 'unreachable')

let active = true
onUnmounted(() => { active = false })

// A start without network left the stored token untouched; try it once a probe succeeds.
watch(realmReach, async (next, previous) => {
  if (next !== 'reachable' || previous === 'reachable' || authToken.value) return
  await refresh()
  if (active && (authToken.value || currentUser.value)) void router.replace({ name: 'dashboard' })
})

onMounted(() => void probeRealm())
</script>

<template>
  <div class="relative flex min-h-full items-center justify-center overflow-hidden px-4 py-10">
    <div class="empty-ground pointer-events-none absolute inset-0" aria-hidden="true" />
    <RealmUnreachable v-if="unreachable" class="relative" />

    <div v-else class="relative w-full max-w-3xl space-y-4">
      <div class="flex flex-col items-center gap-1">
        <AppLogo :size="26" />
        <p class="hash break-all text-center">{{ origin }}</p>
        <p v-if="followed" class="max-w-md text-center text-xs text-muted-foreground">
          Aruna Desktop followed {{ followed }} here: this is one of the realm's management nodes, the only kind
          that signs a device in and enrolls it.
        </p>
      </div>

      <SignInPanel />

      <div class="text-center">
        <Button variant="ghost" size="sm" as-child>
          <RouterLink :to="{ name: 'welcome', query: { change: '1' } }">Change realm</RouterLink>
        </Button>
      </div>
    </div>
  </div>
</template>
