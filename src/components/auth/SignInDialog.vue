<script setup lang="ts">
// The login chooser: the configured logins, or the realm's plain sign-in, then another Aruna realm
// when this realm accepts logins from other realms.
import { computed, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import RealmPicker from '@/components/federation/RealmPicker.vue'
import LoginOptions from '@/components/auth/LoginOptions.vue'
import { signInChoice } from '@/composables/signInChoice'
import { useAruna } from '@/composables/useAruna'
import { useAuth } from '@/composables/useAuth'
import { loginWithRealm } from '@/composables/useFederation'
import { featureEnabled, type LoginOption } from '@/lib/config'
import type { VerifiedRealm } from '@/lib/federation/descriptor'
import { ChevronDown, Globe2, LogIn, RefreshCw } from '@lucide/vue'

const { signIn } = useAuth()
const { realm, realmInfo } = useAruna()
const router = useRouter()

const open = computed({
  get: () => signInChoice.value !== null,
  set: (value: boolean) => {
    if (!value) signInChoice.value = null
  },
})

function choose(choice: LoginOption) {
  const options = signInChoice.value
  if (!options) return
  signInChoice.value = null
  const params = Object.keys(choice.params).length ? choice.params : undefined
  const upstream = choice.upstream
  void signIn({ ...options, ...(params && { params }), ...(upstream && { upstream }) })
}

// Login with an account of another realm: a popup at that realm, then a session here.
// A backend without the field accepts none as far as the portal knows.
const accepted = computed(() => realmInfo.value?.accepted_realms ?? { mode: 'none' as const })
const acceptedIds = computed(() => (accepted.value.mode === 'only' ? accepted.value.realms : undefined))
const pickerOpen = ref(false)
const homeRealm = shallowRef<VerifiedRealm | null>(null)
const federating = ref(false)
const federationError = ref<string | null>(null)

// The first-admin secret rides on the pending sign-in, so a secret typed elsewhere shows here.
const onboardingSecret = computed({
  get: () => signInChoice.value?.onboardingSecret ?? '',
  set: (value: string) => {
    if (signInChoice.value) signInChoice.value = { ...signInChoice.value, onboardingSecret: value }
  },
})
// The first administrator signs in at an identity provider of this realm, never through another realm.
const claiming = computed(() => Boolean(onboardingSecret.value.trim()))
const secretOpen = ref(false)
watch(open, (shown) => (secretOpen.value = shown && claiming.value), { immediate: true })
watch(claiming, (yes) => yes && (pickerOpen.value = false))
// The shell has no guest surface to fall back to.
const desktop = featureEnabled('desktop')

function browsePublic() {
  signInChoice.value = null
  void router.push('/app/datasets')
}

async function loginElsewhere(home: VerifiedRealm) {
  if (claiming.value) return
  const redirectTo = signInChoice.value?.redirectTo ?? '/app'
  homeRealm.value = home
  federating.value = true
  federationError.value = null
  const failure = await loginWithRealm(home, realm.value.name)
  federating.value = false
  if (homeRealm.value !== home) return
  federationError.value = failure
  if (failure) return
  signInChoice.value = null
  void router.push(redirectTo)
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-w-md">
      <DialogHeader>
        <DialogTitle :icon="LogIn">Continue sign-in with</DialogTitle>
        <DialogDescription class="sr-only">Choose how you want to sign in.</DialogDescription>
      </DialogHeader>
      <LoginOptions v-slot="{ rowClass }" @choose="choose">
        <li v-if="accepted.mode !== 'none' && !claiming">
          <button
            type="button"
            title="Use your account of another Aruna realm"
            :class="rowClass"
            :aria-expanded="pickerOpen"
            :disabled="federating"
            @click="pickerOpen = !pickerOpen"
          >
            <span class="flex h-8 w-14 shrink-0 items-center justify-center">
              <Globe2 class="h-6 w-6 text-muted-foreground" aria-hidden="true" />
            </span>
            <span class="w-44 text-left">Another Aruna realm</span>
          </button>
        </li>
      </LoginOptions>
      <div v-if="pickerOpen && !federating && accepted.mode !== 'none' && !claiming" class="rounded-lg border border-border bg-muted/30 p-1">
        <RealmPicker
          action-label="Choose"
          :exclude-realm-id="realm.id"
          :only-realm-ids="acceptedIds"
          :check-pick="false"
          @pick="loginElsewhere"
        />
      </div>
      <Spinner v-if="federating && homeRealm" show-label :label="`Waiting for ${homeRealm.name}…`" class="text-xs" />
      <Notice v-if="federationError" tone="error" class="flex items-center justify-between gap-3">
        <span>{{ federationError }}</span>
        <Button v-if="homeRealm" size="sm" variant="outline" @click="loginElsewhere(homeRealm)">
          <RefreshCw class="h-3.5 w-3.5" /> Try again
        </Button>
      </Notice>
      <p class="text-xs leading-relaxed text-muted-foreground">
        New sign-in with the email of an existing account? You sign in once with that account to link both.
      </p>
      <div class="border-t border-border-subtle pt-3">
        <button
          type="button"
          class="flex w-full items-center gap-3 text-left text-sm font-medium text-foreground"
          :aria-expanded="secretOpen"
          @click="secretOpen = !secretOpen"
        >
          <span class="flex-1">Claim initial administrator</span>
          <ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform" :class="secretOpen ? 'rotate-180' : ''" aria-hidden="true" />
        </button>
        <div v-if="secretOpen" class="mt-3">
          <label class="text-xs font-medium text-foreground" for="signin-dialog-onboarding-secret">Onboarding secret</label>
          <Input
            id="signin-dialog-onboarding-secret"
            v-model="onboardingSecret"
            type="password"
            class="mt-1"
            placeholder="Paste onboarding secret"
          />
          <p class="mt-1 text-xs text-muted-foreground">
            Claims the realm admin role for the first account. Applied when you sign in.
          </p>
        </div>
        <p v-if="claiming && accepted.mode !== 'none'" class="mt-2 text-xs text-muted-foreground">
          The first administrator signs in with an identity provider of this realm, not with another Aruna realm.
        </p>
      </div>
      <Button v-if="!desktop" variant="ghost" size="sm" @click="browsePublic">Browse public data without signing in</Button>
    </DialogContent>
  </Dialog>
</template>
