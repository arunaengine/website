<script setup lang="ts">
// The consent card of an applet sign-in: which applet asks, at which address, what it learns about
// the person and what it may do on its own. Every fact comes from the node's answer (signin.rs).
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Avatar from '@/components/ui/Avatar.vue'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import type { User } from '@/data/types'
import type { SigninInfo } from '@/lib/api/applets'
import { ACCESS_WORDS, addressOf } from '@/lib/applets/access'
import { durationWords, grantLines } from '@/lib/applets/grants'
import { visitorFacts } from '@/lib/applets/signin'
import { Check, FolderOpen, KeyRound } from '@lucide/vue'

const props = defineProps<{ info: SigninInfo; user: User; preview: boolean; busy: boolean; error: string | null }>()
const emit = defineEmits<{ (e: 'allow'): void }>()

const facts = computed(() => visitorFacts(props.info))
const lines = computed(() => grantLines(props.info.grants))
const access = computed(() => ACCESS_WORDS[props.info.access]?.label ?? 'Not known')
</script>

<template>
  <div class="flex flex-col gap-4" data-applet-consent>
    <div>
      <h1 class="font-display text-lg font-semibold text-foreground">{{ preview ? `Preview ${info.name} as ${user.name}?` : `Sign in to ${info.name} as ${user.name}?` }}</h1>
      <p class="mt-1 break-all font-mono text-xs text-muted-foreground" data-applet-address>{{ addressOf(info.host) }}</p>
    </div>
    <div class="flex items-center gap-3 rounded-md bg-muted/60 px-3 py-2">
      <Avatar :user="user" size="md" />
      <div class="min-w-0">
        <p class="truncate text-sm font-medium text-foreground">{{ user.name }}</p>
        <p class="truncate font-mono text-xs text-muted-foreground" :title="user.id">{{ user.id }}</p>
      </div>
    </div>
    <Notice v-if="preview">A preview for its creator and the people who approve it. It shows the newest private version.</Notice>
    <div>
      <p class="text-xs font-semibold text-foreground">{{ info.name }} will get</p>
      <ul class="mt-2 grid gap-2 text-sm" data-applet-gets>
        <li v-for="(fact, index) in facts" :key="fact" class="flex items-start gap-2.5">
          <component :is="index === 0 ? KeyRound : FolderOpen" class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />{{ fact }}
        </li>
        <li class="flex items-start gap-2.5 text-muted-foreground"><Check class="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />No sign-in of the portal and no access to your data.</li>
      </ul>
    </div>
    <dl class="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      <div><dt class="text-xs text-muted-foreground">Group</dt><dd class="text-foreground" data-applet-group>{{ info.group_name }}</dd></div>
      <div><dt class="text-xs text-muted-foreground">Published by</dt><dd class="text-foreground">{{ info.published_by ?? 'Not live yet' }}</dd></div>
      <div><dt class="text-xs text-muted-foreground">Who can open it</dt><dd class="text-foreground" data-applet-who>{{ access }}</dd></div>
      <div><dt class="text-xs text-muted-foreground">Session</dt><dd class="text-foreground">{{ durationWords(info.session_ttl_s * 1000) }}, for this applet only</dd></div>
    </dl>
    <div>
      <p class="text-xs font-semibold text-foreground">What the applet can do on its own</p>
      <dl v-if="lines.length" class="mt-2 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <div v-for="([label, value], index) in lines" :key="index"><dt class="text-xs text-muted-foreground">{{ label }}</dt><dd class="break-words text-foreground">{{ value }}</dd></div>
      </dl>
      <p v-else class="mt-1 text-sm text-muted-foreground">It reads, starts and takes in nothing.</p>
    </div>
    <Notice>Only continue if you trust {{ info.name }}.</Notice>
    <Notice v-if="error" tone="error" role="status" data-applet-code-error>{{ error }}</Notice>
    <div class="flex gap-2">
      <Button variant="outline" class="flex-1" as-child><RouterLink :to="{ name: 'dashboard' }">Cancel</RouterLink></Button>
      <Button class="flex-1" :disabled="busy" data-applet-continue @click="emit('allow')">
        <Spinner v-if="busy" class="text-current" aria-hidden="true" /> Continue
      </Button>
    </div>
  </div>
</template>
