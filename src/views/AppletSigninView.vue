<script setup lang="ts">
// The page an applet's host sends a visitor to (/applets/signin, the gateway's signin.rs): which applet
// asks and what it learns, then one code per Continue that goes back to the applet's own host only.
// The answer of the node that hosts the applet decides every fact; the page address decides none.
import { computed, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import VisitorConsent from '@/components/applets/VisitorConsent.vue'
import { useAruna } from '@/composables/useAruna'
import { useAuth } from '@/composables/useAuth'
import { nodeClientReady } from '@/composables/aruna/state'
import { appletRefusal, getSigninInfo, signinCode, type SigninInfo } from '@/lib/api/applets'
import { callbackAddress, readAsk, refusedWords, returnPath, type Refused } from '@/lib/applets/signin'
import { AppWindow, Globe2, LogIn } from '@lucide/vue'

const props = withDefaults(defineProps<{ go?: (address: string) => void }>(), { go: (address: string) => window.location.assign(address) })

const route = useRoute()
const { currentUser, realm, bootstrapped, sessionEpoch, authToken, refresh } = useAruna()
// Outside the app shell nothing else reads the session and the realm.
if (!bootstrapped.value) void refresh()
const { requestSignIn } = useAuth()

const ask = computed(() => readAsk(route.query))
const back = computed(() => (ask.value ? returnPath(ask.value.back, ask.value.host) : null))
const signedIn = computed(() => Boolean(authToken.value && currentUser.value))

const info = shallowRef<SigninInfo | null>(null)
const infoNode = ref<string | null>(null)
const refused = shallowRef<Refused | null>(null)
const busy = ref(false)
const leaving = ref(false)
const codeError = ref<string | null>(null)
let generation = 0

// The gateway names the host node; a node that answers that another one hosts it is asked once more.
async function read() {
  const asked = ask.value
  const id = ++generation
  info.value = null
  refused.value = null
  codeError.value = null
  if (!asked || back.value === null || !signedIn.value) return
  const epoch = sessionEpoch.value
  let node = asked.node
  try {
    let answer: SigninInfo
    try {
      answer = await getSigninInfo(asked.applet, asked.host, await nodeClientReady(node, epoch))
    } catch (cause) {
      const refusal = appletRefusal(cause)
      if (refusal?.kind !== 'elsewhere' || !refusal.node || refusal.node === node) throw cause
      node = refusal.node
      answer = await getSigninInfo(asked.applet, asked.host, await nodeClientReady(node, epoch))
    }
    if (id !== generation || epoch !== sessionEpoch.value) return
    info.value = answer
    infoNode.value = node
  } catch (cause) {
    if (id !== generation || epoch !== sessionEpoch.value) return
    refused.value = refusedWords(appletRefusal(cause))
  }
}

watch([ask, () => (signedIn.value ? sessionEpoch.value : -1)], () => void read(), { immediate: true })

// One code per click; an answer that does not come is said, and only another click asks again.
async function allow() {
  const asked = ask.value
  const shown = info.value
  const path = back.value
  if (busy.value || !asked || !shown || path === null) return
  const epoch = sessionEpoch.value
  busy.value = true
  codeError.value = null
  try {
    const code = await signinCode(asked.applet, shown.host, asked.preview, await nodeClientReady(infoNode.value, epoch))
    if (epoch !== sessionEpoch.value || info.value !== shown) return
    leaving.value = true
    props.go(callbackAddress(shown, code.code, asked.state, path))
  } catch (cause) {
    if (epoch !== sessionEpoch.value || info.value !== shown) return
    const refusal = appletRefusal(cause)
    codeError.value = refusal ? refusedWords(refusal).text : 'The node did not answer, so no code came. Continue asks again.'
  } finally {
    busy.value = false
  }
}

function signIn() {
  void requestSignIn({ redirectTo: route.fullPath })
}
</script>

<template>
  <div class="flex min-h-full justify-center bg-background px-4 py-6" data-applet-signin>
    <div class="surface w-full max-w-md self-start overflow-hidden">
      <header class="flex items-center gap-2 border-b border-border-subtle px-5 py-3">
        <span class="grid h-6 w-6 place-items-center rounded text-white" :style="{ backgroundColor: realm.color }">
          <Globe2 class="h-3.5 w-3.5" />
        </span>
        <div class="min-w-0 leading-tight">
          <p class="truncate text-sm font-semibold text-foreground">{{ realm.name }}</p>
          <p class="text-xs font-semibold text-muted-foreground">Realm {{ realm.id.slice(0, 8) }}</p>
        </div>
      </header>
      <div class="p-5">
        <EmptyState v-if="!ask" title="This sign-in is not complete" description="Start it again from the applet." class="border-0 shadow-none" data-applet-refused>
          <template #icon><AppWindow class="h-6 w-6" /></template>
        </EmptyState>
        <Notice v-else-if="back === null" tone="error" data-applet-return-refused>This sign-in names a return address outside the applet, so it was stopped.</Notice>
        <Spinner v-else-if="!bootstrapped" show-label label="Reading your sign-in" class="justify-center py-6 text-sm" />
        <div v-else-if="!signedIn" class="flex flex-col items-center gap-3 py-2 text-center" data-applet-signin-first>
          <span class="grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary"><LogIn class="h-5 w-5" /></span>
          <h1 class="font-display text-base font-semibold text-foreground">Sign in to {{ realm.name }} first</h1>
          <p class="text-sm text-muted-foreground">An applet asks who you are. After you sign in, you come back to this page.</p>
          <Button class="w-full" @click="signIn"><LogIn class="h-4 w-4" /> Sign in</Button>
        </div>
        <EmptyState v-else-if="refused" :title="refused.title" :description="refused.text" class="border-0 shadow-none" data-applet-refused>
          <template #icon><AppWindow class="h-6 w-6" /></template>
          <div class="flex flex-wrap justify-center gap-2">
            <Button v-if="refused.retry" variant="outline" size="sm" @click="read">Try again</Button>
            <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'dashboard' }">To the dashboard</RouterLink></Button>
          </div>
        </EmptyState>
        <Spinner v-else-if="!info || !currentUser" show-label label="Reading the applet" class="justify-center py-6 text-sm" />
        <Spinner v-else-if="leaving" show-label :label="`Going back to ${info.host}`" class="justify-center py-6 text-sm" data-applet-leaving />
        <VisitorConsent v-else :info="info" :user="currentUser" :preview="ask.preview" :busy="busy" :error="codeError" @allow="allow" />
      </div>
      <footer class="border-t border-border-subtle px-5 py-2.5 text-xs">
        <DocsLink topic="applets" section="What a visitor meets" label="About applets and visitors" />
      </footer>
    </div>
  </div>
</template>
