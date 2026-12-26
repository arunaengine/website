<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import PersonAvatar from '@/components/ui/PersonAvatar.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import GroupMark from '@/components/groups/GroupMark.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { providePageContext } from '@/composables/usePageContext'
import { useAruna } from '@/composables/useAruna'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { tokenClaims } from '@/lib/federation/secret'
import { shortUserId } from '@/lib/utils'
import type { GetUserResponse, ResolveUserResult } from '@/lib/api'
import { ChevronRight, Pencil, RefreshCw, UserRound, Users } from '@lucide/vue'

const route = useRoute()
const { currentUser, bootstrapped, authToken, sessionEpoch, apiGroups, canInspectUsers, resolveUsers: readDirectory } = useAruna()
const { resolveUser, resolveUsers, cachedUser } = useUserDirectory()

const userId = computed(() => (route.params.id as string) || '')
const user = ref<GetUserResponse | null>(null)
/** What the directory shows every member of this user, and the account a merged one belongs to. */
const listed = ref<ResolveUserResult | null>(null)
const loading = ref(false)
const failed = ref(false)
// Wait for the account before reading the record so the own page never flashes private fields. An
// account that could not be read does not come any more, so the token tells whose page this is.
const accountKnown = computed(() => Boolean(currentUser.value) || bootstrapped.value)
const isSelf = computed(() => (currentUser.value?.id ?? tokenClaims(authToken.value).sub) === userId.value)

// Only the newest read shows: the one before the account is known may answer last, with the private fields.
let reads = 0
async function load(id: string, force = false) {
  if (!accountKnown.value) return
  const read = ++reads
  const epoch = sessionEpoch.value
  loading.value = true
  failed.value = false
  user.value = null
  listed.value = null
  // The own page shows what others see, never the private fields of the own record.
  const self = isSelf.value
  const [record, entry] = await Promise.all([
    self ? null : resolveUser(id, { force }),
    readDirectory([id]).then((found) => found.find((one) => one.user_id === id) ?? null, () => null),
  ])
  const resolved = self ? entry && { user_id: id, name: entry.name, attributes: entry.attributes, subject_ids: [] } : record
  // Only apply if the route hasn't moved on meanwhile.
  if (read === reads && userId.value === id && epoch === sessionEpoch.value) {
    user.value = resolved
    listed.value = entry
    failed.value = resolved === null
    loading.value = false
  }
}

// Wait for the account to be known before loading, then read again on route or session changes.
watch([userId, sessionEpoch, accountKnown, isSelf], ([id, , ready]) => {
  if (!id) return
  if (!ready) {
    reads++
    loading.value = true
    failed.value = false
    user.value = null
    listed.value = null
    return
  }
  void load(id)
}, { immediate: true })

const attributes = computed(() => user.value?.attributes ?? {})
// A merged account is closed; its sign-ins and roles moved to the account it names.
const mergedInto = computed(() => attributes.value['aruna-engine.org/merged-into'] || listed.value?.merged_into || null)
watch(mergedInto, (id) => { if (id) void resolveUsers([id]) }, { immediate: true })
const mergedName = computed(() => (mergedInto.value ? cachedUser(mergedInto.value)?.name || shortUserId(mergedInto.value) : ''))
const crumbs = computed(() => [
  ...(canInspectUsers.value ? [{ label: 'Users', to: { name: 'admin-users' } }] : []),
  { label: user.value?.name ?? 'User profile' },
])
// The groups whose roles name this user among those the caller can read.
const sharedGroups = computed(() =>
  apiGroups.value
    .map((group) => ({
      groupId: group.group_id,
      name: group.display_name,
      roles: (group.roles ?? []).filter((role) => role.assigned_users?.includes(userId.value)).map((role) => role.name),
    }))
    .filter((entry) => entry.roles.length > 0),
)
// What the round assistant button knows of this page.
providePageContext(() => ({ kind: 'user profile', title: user.value?.name ?? userId.value, details: { id: userId.value } }))
</script>

<template>
  <div>
    <PageHeader :title="user?.name ?? 'User profile'" :crumbs="crumbs" :docs="{ topic: 'portal-tour' }">
      <template v-if="user" #title>
        <span class="inline-flex flex-wrap items-center gap-3">
          <PersonAvatar :id="user.user_id" :name="user.name" :own="isSelf" size="md" />
          {{ user.name }}
          <span v-if="isSelf" class="text-sm font-normal text-muted-foreground">(you)</span>
        </span>
      </template>
      <template v-if="user" #description>
        <span class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span v-if="attributes.affiliation">{{ attributes.affiliation }}</span>
          <a v-if="attributes.email" :href="`mailto:${attributes.email}`" class="hover:text-foreground hover:underline">{{ attributes.email }}</a>
          <a
            v-if="attributes.orcid"
            :href="`https://orcid.org/${attributes.orcid}`"
            target="_blank"
            rel="noopener"
            class="inline-flex items-center gap-1.5 hover:text-foreground hover:underline"
          >
            ORCID {{ attributes.orcid }}
          </a>
          <span class="inline-flex items-center gap-1.5 font-mono text-xs" :title="user.user_id">{{ shortUserId(user.user_id) }}<CopyButton :value="user.user_id" label="Copy user ID" /></span>
        </span>
      </template>
      <template #actions>
        <Button v-if="isSelf" size="sm" variant="outline" as-child>
          <RouterLink :to="{ name: 'settings', query: { tab: 'profile' } }"><Pencil class="h-4 w-4" /> Edit profile</RouterLink>
        </Button>
      </template>
    </PageHeader>

    <div class="w-full page-x py-6">
      <Notice v-if="!loading && mergedInto" class="mb-6">
        This account was merged into
        <RouterLink :to="{ name: 'user', params: { id: mergedInto } }" class="font-medium text-primary hover:underline">{{ mergedName }}</RouterLink>.
      </Notice>
      <div v-if="loading" class="space-y-3">
        <Skeleton class="h-20" />
        <Skeleton class="h-32" />
      </div>

      <EmptyState v-else-if="failed" title="User absent or inaccessible">
        <template #icon><UserRound class="size-6" /></template>
        <Button variant="outline" size="sm" @click="load(userId, true)"><RefreshCw class="h-3.5 w-3.5" /> Try again</Button>
      </EmptyState>

      <section v-else-if="user" aria-labelledby="shared-groups-heading">
        <SectionHeading id="shared-groups-heading" :title="isSelf ? 'My groups' : 'Shared groups'" :icon="Users" />
        <EmptyState v-if="!sharedGroups.length" :title="isSelf ? 'No groups' : 'No shared groups'">
          <template #icon><Users class="size-6" /></template>
          <Button variant="outline" size="sm" as-child>
            <RouterLink :to="{ name: 'groups' }"><Users class="h-3.5 w-3.5" /> Browse groups</RouterLink>
          </Button>
        </EmptyState>
        <ul v-else class="surface divide-y divide-border-subtle overflow-hidden">
          <li v-for="entry in sharedGroups" :key="entry.groupId">
            <RouterLink :to="{ name: 'group', params: { id: entry.groupId } }" class="flex items-center gap-3 px-5 py-3 hover:bg-muted/40">
              <GroupMark :id="entry.groupId" :name="entry.name || entry.groupId" size="sm" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium text-foreground">{{ entry.name || entry.groupId }}</span>
                <span class="flex flex-wrap gap-x-3 type-secondary"><span v-for="role in entry.roles" :key="role" class="inline-block first-letter:uppercase">{{ role }}</span></span>
              </span>
              <ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" />
            </RouterLink>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
