<script setup lang="ts">
// Rows of Linked sign-ins: logins of other realms that open this account, with removal. A user who came from
// another realm gets the link action here instead.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import Notice from '@/components/ui/Notice.vue'
import RealmTag from '@/components/federation/RealmTag.vue'
import { useAruna } from '@/composables/useAruna'
import { useAuth } from '@/composables/useAuth'
import { homeRealmLabel } from '@/composables/useFederation'
import { linkFailure, removeLogin, setPendingLink } from '@/composables/useLinking'
import { knownRealm } from '@/lib/federation/realms'
import { Globe } from '@lucide/vue'

const { currentUser, userInfo, realm, apiBaseUrl } = useAruna()
const { signIn } = useAuth()

const foreign = computed(() => Boolean(currentUser.value && homeRealmLabel(currentUser.value.id, realm.value.id)))
const logins = computed(() =>
  (userInfo.value?.linked_logins ?? []).map((login) => {
    const realmId = login.split('@')[1] ?? ''
    return { login, realmId, name: knownRealm(realmId)?.name }
  }),
)
const removing = ref('')
const failure = ref<string | null>(null)

async function remove(login: string) {
  const user = currentUser.value
  if (!user) return
  removing.value = login
  failure.value = null
  try {
    await removeLogin(user.id, login)
  } catch (error) {
    failure.value = linkFailure(error)
  } finally {
    removing.value = ''
  }
}

function linkHere() {
  const homeRealmId = currentUser.value?.id.split('@')[1]
  if (!homeRealmId) return
  setPendingLink({ apiBaseUrl: apiBaseUrl.value, homeRealmId })
  void signIn({ redirectTo: '/app/settings' })
}
</script>

<template>
  <div class="border-t border-border-subtle first:border-t-0">
    <div class="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
      <IconTile :icon="Globe" size="sm" />
      <span class="flex min-w-0 items-center gap-2 text-sm font-medium text-foreground sm:mr-3 sm:w-60">Other realms <InfoHint v-if="logins.length" label="Removing a sign-in ends its open sessions." name="About sign-ins from other realms" /></span>
      <template v-if="foreign">
        <span class="flex-1 basis-56 type-secondary">Have an account here too? Sign in to link it.</span>
        <Button size="sm" variant="outline" @click="linkHere">Link to my account here</Button>
      </template>
      <span v-else-if="!logins.length" class="flex-1 type-secondary">None</span>
    </div>
    <ul v-if="!foreign && logins.length" class="divide-y divide-border-subtle border-t border-border-subtle">
      <li v-for="entry in logins" :key="entry.login" class="flex flex-wrap items-center gap-3 px-5 py-3">
        <RealmTag :realm-id="entry.realmId" :name="entry.name" />
        <span class="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" :title="entry.login">{{ entry.login }}</span>
        <Button size="sm" variant="outline" :disabled="Boolean(removing)" @click="remove(entry.login)">Remove</Button>
      </li>
    </ul>
    <Notice v-if="failure" tone="error" class="mx-5 mb-3">{{ failure }}</Notice>
  </div>
</template>
