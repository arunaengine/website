<script setup lang="ts">
// The one header of the public pages. On the landing page its words lead to the sections below it;
// `away` is a page beside it, such as the news.
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { BookOpen, Menu, Moon, Sun } from '@lucide/vue'
import GithubIcon from '@/components/icons/GithubIcon.vue'
import AppLogo from '@/components/layout/AppLogo.vue'
import { buttonVariants } from '@/components/ui/button'
import { useTheme } from '@/composables/useTheme'
import lockup from '@/assets/brand/lockup-horizontal-white.avif'

const props = defineProps<{ away?: boolean }>()

const SECTIONS = [['#top', 'Overview'], ['#why', 'Why Aruna'], ['#what', 'What it does'], ['#portal', 'Portal']] as const
const PHONE = [['#top', 'Overview'], ['#what', 'What it does'], ['#start', 'Run your own']] as const
const GITHUB = 'https://github.com/arunaengine/aruna'
const WORD = 'whitespace-nowrap transition-colors hover:text-foreground [&.router-link-active]:text-foreground'
const ENTRY = 'py-2.5 text-[15px]'

const { isDark, toggleTheme } = useTheme()
const menuOpen = ref(false)
const signingIn = ref(false)

const tag = props.away ? RouterLink : 'a'
const at = (hash: string) => (props.away ? { to: `/${hash}` } : { href: hash })

function closeMenu(event: MouseEvent) {
  if ((event.target as Element).closest('a')) menuOpen.value = false
}

let hasSession = false
try {
  // Tokens are stored per realm and API origin as `aruna.authToken:<realm>@<origin>`.
  hasSession = Object.keys(window.localStorage).some((key) => key.startsWith('aruna.authToken:'))
} catch {
  // Storage can be unavailable; the portal will resolve the session on entry.
}

async function onSignIn() {
  signingIn.value = true
  try {
    const { useAuth } = await import('@/composables/useAuth')
    await useAuth().requestSignIn({ redirectTo: '/app' })
  } finally {
    signingIn.value = false
  }
}
</script>

<template>
  <header class="sticky top-0 z-40 border-b border-border-subtle bg-background/90 text-foreground backdrop-blur">
    <div class="mx-auto grid h-14 max-w-[1264px] grid-cols-[1fr_auto] items-center gap-6 px-4 min-[901px]:grid-cols-[1fr_auto_1fr] min-[901px]:px-8">
      <component :is="tag" v-bind="at('#top')" class="justify-self-start">
        <AppLogo v-if="away" :size="26" />
        <img v-else alt="Aruna" class="h-[26px] w-auto" :src="lockup" />
      </component>
      <nav aria-label="Sections" class="hidden items-center gap-7 text-sm font-medium text-muted-foreground min-[901px]:flex">
        <component :is="tag" v-for="[hash, label] in SECTIONS" :key="hash" v-bind="at(hash)" :class="WORD">{{ label }}</component>
        <RouterLink to="/news" :class="WORD">News</RouterLink>
      </nav>
      <div class="flex items-center justify-end gap-1 min-[901px]:gap-2">
        <a aria-label="GitHub" title="GitHub" class="max-[900px]:hidden" :class="buttonVariants({ variant: 'ghost' })" :href="GITHUB" rel="noopener" target="_blank">
          <GithubIcon class="size-4" /><span class="max-lg:hidden">GitHub</span>
        </a>
        <RouterLink aria-label="Documentation" title="Documentation" class="max-[900px]:hidden" :class="buttonVariants({ variant: 'ghost' })" to="/app/docs/v1">
          <BookOpen class="size-4" /><span class="max-lg:hidden">Docs</span>
        </RouterLink>
        <button type="button" :aria-label="isDark ? 'Use light mode' : 'Use dark mode'" :class="buttonVariants({ variant: 'ghost', size: 'icon' })" @click="toggleTheme">
          <Sun v-if="isDark" class="size-4" /><Moon v-else class="size-4" />
        </button>
        <RouterLink v-if="hasSession" :class="buttonVariants({ variant: 'outline' })" to="/app">Open portal</RouterLink>
        <button v-else type="button" :class="buttonVariants({ variant: 'outline' })" :disabled="signingIn" @click="onSignIn">{{ signingIn ? 'Opening…' : 'Sign in' }}</button>
        <button type="button" aria-controls="mnav" aria-label="Sections" class="min-[901px]:hidden" :aria-expanded="menuOpen" :class="buttonVariants({ variant: 'ghost', size: 'icon' })" @click="menuOpen = !menuOpen">
          <Menu class="size-4" />
        </button>
      </div>
    </div>
    <div v-show="menuOpen" id="mnav" class="grid border-t border-border-subtle px-4 pb-3.5 pt-2 min-[901px]:hidden" @click="closeMenu">
      <component :is="tag" v-for="[hash, label] in PHONE" :key="hash" v-bind="at(hash)" :class="ENTRY">{{ label }}</component>
      <RouterLink to="/news" :class="ENTRY">News</RouterLink>
      <a :href="GITHUB" :class="ENTRY">GitHub</a>
      <RouterLink to="/app/docs/v1" :class="ENTRY">Docs</RouterLink>
    </div>
  </header>
</template>
