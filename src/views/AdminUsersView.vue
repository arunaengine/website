<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import PersonAvatar from '@/components/ui/PersonAvatar.vue'
import Button from '@/components/ui/Button.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Notice from '@/components/ui/Notice.vue'
import { hasRealmGrant } from '@/composables/aruna/identity'
import { refreshContext, sessionEpoch } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useAuth } from '@/composables/useAuth'
import { useRefresh } from '@/composables/useRefresh'
import { copyToClipboard, errorMessage, shortUserId, spaced, truncateMiddle } from '@/lib/utils'
import { DEACTIVATED_ATTRIBUTE, INSTALL_ATTRIBUTE, MERGED_ATTRIBUTE, SERVICE_GROUP_ATTRIBUTE, revokeUserTokens, setAccountActive, setRealmAdmin, type ApiUser } from '@/lib/api'
import { ownRolesWrite } from '@/lib/groupAdmin'
import { useDebounceFn } from '@vueuse/core'
import { Ban, Copy, Ellipsis, KeyRound, Search, ShieldCheck, ShieldOff, UserCheck, UserRound, Users, UserSearch } from '@lucide/vue'

const { bootstrapped, currentUser, userInfo, canInspectUsers, isRealmAdmin, apiGroups, listUsers, getUser, loadAuthenticated } = useAruna()
const { isAuthenticated } = useAuth()

const ready = computed(() => bootstrapped.value && !!currentUser.value && canInspectUsers.value)

// Revoking every token of the user shown in the details dialog.
const revokeOpen = ref(false)
const revokeBusy = ref(false)
const revokeError = ref<string | null>(null)
const revokeDone = ref<string | null>(null)

async function revokeTokens(userId: string) {
  if (revokeBusy.value) return
  const { epoch, client } = refreshContext()
  revokeBusy.value = true
  revokeError.value = null
  try {
    await revokeUserTokens(userId, client)
    if (epoch !== sessionEpoch.value) return
    revokeOpen.value = false
    revokeDone.value = userId
  } catch (err) {
    if (epoch === sessionEpoch.value) revokeError.value = errorMessage(err)
  } finally {
    revokeBusy.value = false
  }
}

// Ban and unban of the user shown in the details dialog.
const banOpen = ref(false)
const banBusy = ref(false)
const banError = ref<string | null>(null)

function isMerged(user: ApiUser): boolean {
  return Boolean(user.attributes?.[MERGED_ATTRIBUTE])
}

function isBanned(user: ApiUser): boolean {
  return Boolean(user.attributes?.[DEACTIVATED_ATTRIBUTE])
}

async function setBanned(user: ApiUser, banned: boolean) {
  if (banBusy.value) return
  const { epoch, client } = refreshContext()
  banBusy.value = true
  banError.value = null
  try {
    await setAccountActive(user.user_id, !banned, client)
    if (epoch !== sessionEpoch.value) return
    banOpen.value = false
    await loadDetail(user.user_id)
  } catch (err) {
    if (epoch === sessionEpoch.value) banError.value = errorMessage(err)
  } finally {
    banBusy.value = false
  }
}

// The caller's own admin role names every realm admin; a change here answers a newer list.
const changedAdmins = ref<string[] | null>(null)
const knownAdmins = computed(() => changedAdmins.value ?? userInfo.value?.realm.roles.find((role) => role.name === 'realm_admin')?.assigned_users ?? null)
const adminBusy = ref<string | null>(null)
const adminError = ref<string | null>(null)
watch(sessionEpoch, () => (changedAdmins.value = null))

function realmAdmin(userId: string): boolean | null {
  if (knownAdmins.value) return knownAdmins.value.includes(userId)
  return userId === currentUser.value?.id ? true : null
}

/** The role of a realm admin can change; the account of a plugin takes none. */
const mayChangeAdmin = (user: ApiUser) => isRealmAdmin.value && adminBusy.value === null && !user.attributes?.[INSTALL_ATTRIBUTE]
/** Whom the question asks about: realm admin rights reach every group and node, so a click alone gives none. */
const askAdmin = ref<{ user: ApiUser; admin: boolean } | null>(null)
async function setAdmin(userId: string, admin: boolean) {
  if (adminBusy.value) return
  const { epoch, client } = refreshContext()
  adminBusy.value = userId
  adminError.value = null
  try {
    const admins = await setRealmAdmin(userId, admin, client)
    if (epoch !== sessionEpoch.value) return
    changedAdmins.value = admins
    if (!admin && userId === currentUser.value?.id) await loadAuthenticated().catch(() => undefined)
  } catch (err) {
    if (epoch === sessionEpoch.value) adminError.value = errorMessage(err)
  } finally {
    adminBusy.value = null
  }
}

async function confirmAdmin() {
  const asked = askAdmin.value
  if (!asked) return
  await setAdmin(asked.user.user_id, asked.admin)
  if (!adminError.value) askAdmin.value = null
}

// Rows from GET /access/users are complete in both modes, the directory and a search.
interface UserRow {
  user: ApiUser
}

// ── Directory paging (cursor-based: start_after from GET /users) ────────────
const pageSize = ref(10)
// Another page size starts the list again, as each cursor belongs to one size.
watch(pageSize, () => {
  cursors.value = [undefined]
  searchCursors.value = [undefined]
  void (searching.value ? runSearch(query.value.trim()) : loadPage(0))
})

// cursors[i] is the exclusive start_after for page i; page 0 starts unset.
const cursors = ref<Array<string | undefined>>([undefined])
const pageIndex = ref(0)
const listRows = ref<UserRow[]>([])
const nextCursor = ref<string | null>(null)
const listLoading = ref(false)
const listError = ref<string | null>(null)

let listSeq = 0
async function loadPage(index: number) {
  const seq = ++listSeq
  listLoading.value = true
  listError.value = null
  try {
    const response = await listUsers({ limit: pageSize.value, startAfter: cursors.value[index] })
    if (seq !== listSeq) return
    listRows.value = response.users.map((user) => ({ user }))
    nextCursor.value = response.next_start_after ?? null
    pageIndex.value = index
  } catch (err) {
    if (seq === listSeq) listError.value = errorMessage(err)
  } finally {
    if (seq === listSeq) listLoading.value = false
  }
}

// Both modes page by `start_after`: a page seen before has its cursor, the one after it is new.
const shownPage = computed(() => (searching.value ? searchPage.value : pageIndex.value))
const following = computed(() => (searching.value ? searchNext.value : nextCursor.value))
/** The rows up to this page, and one more while the node has further ones; the whole number is not known then. */
const knownTotal = computed(() => shownPage.value * pageSize.value + visibleRows.value.length + (following.value ? 1 : 0))
function openPage(page: number) {
  const index = page - 1
  const list = searching.value ? searchCursors : cursors
  if (activeLoading.value) return
  if (index > shownPage.value) {
    if (!following.value) return
    list.value = [...list.value.slice(0, index), following.value]
  }
  void (searching.value ? runSearch(query.value.trim(), index) : loadPage(index))
}

// ── Search (GET /access/users?q=, min 2 chars): names, ids and attributes, private ones too ──
const query = ref('')
const searching = computed(() => query.value.trim().length >= 2)
const searchRows = ref<UserRow[]>([])
const searchLoading = ref(false)
const searchError = ref<string | null>(null)
// searchCursors[i] is the exclusive start_after for page i of the search.
const searchCursors = ref<Array<string | undefined>>([undefined])
const searchPage = ref(0)
const searchNext = ref<string | null>(null)

let searchSeq = 0
async function runSearch(term: string, index = 0) {
  const seq = ++searchSeq
  searchLoading.value = true
  searchError.value = null
  try {
    const response = await listUsers({ limit: pageSize.value, startAfter: searchCursors.value[index], query: term })
    if (seq !== searchSeq) return
    searchNext.value = response.next_start_after ?? null
    searchPage.value = index
    searchRows.value = response.users.map((user) => ({ user }))
  } catch (err) {
    if (seq === searchSeq) {
      searchError.value = errorMessage(err)
      searchRows.value = []
    }
  } finally {
    if (seq === searchSeq) searchLoading.value = false
  }
}

const debouncedSearch = useDebounceFn((term: string) => void runSearch(term), 250)
watch(query, (value) => {
  const term = value.trim()
  if (term.length < 2) {
    searchSeq++
    searchRows.value = []
    searchLoading.value = false
    searchError.value = null
    searchNext.value = null
    return
  }
  // A cursor of the last term must not page the new one.
  searchCursors.value = [undefined]
  searchPage.value = 0
  searchNext.value = null
  void debouncedSearch(term)
})

const visibleRows = computed(() => (searching.value ? searchRows.value : listRows.value))
const activeLoading = computed(() => (searching.value ? searchLoading.value : listLoading.value))
const activeError = computed(() => (searching.value ? searchError.value : listError.value))

function reload(): Promise<void> {
  return searching.value ? runSearch(query.value.trim(), searchPage.value) : loadPage(pageIndex.value)
}

const { busy: refreshBusy, refresh: onRefresh } = useRefresh(reload)
const spinning = computed(() => refreshBusy.value || activeLoading.value)

// Load once the permission gate opens; never before, so the forbidden and
// signed-out states stay HTTP-free.
let loaded = false
watch(
  ready,
  (ok) => {
    if (ok && !loaded) {
      loaded = true
      void loadPage(0)
    }
  },
  { immediate: true },
)

/** The email, the ID only where two people of this page share a name, and more than one linked account. */
function secondLine(user: ApiUser, email = true): string {
  const twin = visibleRows.value.some((row) => row.user.user_id !== user.user_id && row.user.name === user.name)
  const accounts = user.subject_ids.length
  return spaced([email && user.attributes?.email, (twin || !user.name) && shortUserId(user.user_id, visibleRows.value.map((row) => row.user.user_id)), accounts > 1 && `${accounts} linked accounts`])
}

// ── Detail dialog (centered modal; side sheets are banned in this app) ───────
const detailOpen = ref(false)
const selected = ref<ApiUser | null>(null)
const detail = ref<ApiUser | null>(null)
const detailLoading = ref(false)
const detailError = ref<string | null>(null)

let detailSeq = 0
async function loadDetail(userId: string) {
  const seq = ++detailSeq
  detailLoading.value = true
  detailError.value = null
  try {
    const fresh = await getUser(userId)
    if (seq === detailSeq) detail.value = fresh
  } catch (err) {
    if (seq === detailSeq) detailError.value = errorMessage(err)
  } finally {
    if (seq === detailSeq) detailLoading.value = false
  }
}

function inspect(row: UserRow) {
  selected.value = row.user
  detail.value = row.user
  detailOpen.value = true
  void loadDetail(row.user.user_id)
}

// The node refuses a revoke without WRITE on the user's admin path, a ban or unban without the
// realm admin grant (for a service account: without the admin right in its group), and a ban of
// oneself or of a realm admin (409).
function maySetStatus(user: ApiUser): boolean {
  const groupId = user.attributes?.[SERVICE_GROUP_ATTRIBUTE]
  if (!groupId) return isRealmAdmin.value
  const info = userInfo.value
  const own = info?.groups.find((group) => group.group_id === groupId)?.roles ?? []
  return Boolean(info && ownRolesWrite([...info.realm.roles, ...own], `/${info.realm.realm_id}/g/${groupId}/admin`))
}
const canRevoke = computed(() => Boolean(detail.value && hasRealmGrant(`admin/u/${detail.value.user_id}`, 'Write')))
const canUnban = computed(() => Boolean(detail.value && maySetStatus(detail.value) && isBanned(detail.value) && !isMerged(detail.value)))
const canBan = computed(() => {
  const user = detail.value
  if (!user || !maySetStatus(user) || isBanned(user)) return false
  return user.user_id !== currentUser.value?.id && realmAdmin(user.user_id) !== true
})

// Hide attributes whose value is empty or unset so they do not render as blank rows.
const detailAttributes = computed(() =>
  Object.entries(detail.value?.attributes ?? {})
    .filter(([, value]) => value != null && String(value).trim() !== '')
    .sort(([a], [b]) => a.localeCompare(b)),
)

// Member lists are only served for groups the caller belongs to (backend
// map_roles_with_visibility), so this join covers exactly the groups the
// admin shares with the inspected user, never the user's full memberships.
const sharedGroups = computed(() => {
  const userId = selected.value?.user_id
  if (!userId) return []
  return apiGroups.value
    .map((group) => ({
      groupId: group.group_id,
      name: group.display_name,
      roles: (group.roles ?? [])
        .filter((role) => role.assigned_users?.includes(userId))
        .map((role) => role.name),
    }))
    .filter((entry) => entry.roles.length > 0)
})
</script>

<template>
  <div>
    <PageHeader title="Users" :docs="{ topic: 'realm-nodes-groups' }">
      <template #actions>
        <RefreshButton :busy="spinning" :disabled="!ready" @click="onRefresh" />
      </template>
    </PageHeader>

    <div v-if="!bootstrapped" class="w-full page-x space-y-3 py-6">
      <Skeleton class="h-24" />
      <Skeleton class="h-64" />
    </div>

    <div v-else-if="!ready" class="w-full page-x py-6">
      <EmptyState :icon="ShieldCheck" title="Realm admin access required" :description="isAuthenticated ? undefined : 'Sign in as a realm admin.'" />
    </div>

    <div v-else class="w-full page-x py-6">
      <section aria-labelledby="realm-users-heading">
        <h2 id="realm-users-heading" class="sr-only">Users</h2>
        <div class="surface overflow-hidden">
          <div class="flex flex-wrap items-center gap-3 border-b border-border-subtle px-5 py-2.5">
            <label for="user-directory-search" class="sr-only">Search users by name, user ID, email or attribute</label>
            <Input
              id="user-directory-search"
              v-model="query"
              type="search"
              class="h-8 w-full sm:w-72"
              placeholder="Find a user"
              :aria-describedby="query.trim().length === 1 ? 'user-search-hint' : undefined"
            />
            <span v-if="query.trim().length === 1" id="user-search-hint" role="status" class="whitespace-nowrap text-xs text-muted-foreground">Type at least 2 characters</span>
          </div>

        <div v-if="activeLoading && !visibleRows.length" class="space-y-2 p-5" aria-hidden="true">
          <Skeleton v-for="i in 5" :key="i" class="h-10" />
        </div>

        <div v-else-if="activeError" class="p-5">
          <ErrorPanel :message="activeError" @retry="reload" />
        </div>

        <EmptyState
          v-else-if="!visibleRows.length && searching"
          title="No matching users"
          :description="`No matches for “${query.trim()}”`"
        >
          <template #icon><UserSearch class="h-8 w-8" /></template>
        </EmptyState>

        <EmptyState
          v-else-if="!visibleRows.length"
          title="No users registered"
          description="Users appear after their first sign-in."
        >
          <template #icon><Users class="h-8 w-8" /></template>
        </EmptyState>

        <div v-else class="relative overflow-x-auto">
          <table class="data-table data-table-tall">
            <caption class="sr-only">Realm users</caption>
            <thead class="max-sm:hidden">
              <tr>
                <th scope="col" class="px-5! sm:w-1/2 lg:w-[34%]"><span class="inline-flex items-center gap-1.5">Name <InfoHint label="Find a user by name, ID, email or attribute." name="About this list" /></span></th>
                <th scope="col" class="px-5! max-lg:hidden">Email</th>
                <th scope="col" class="px-5!">Affiliation</th>
                <th scope="col" class="w-12"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in visibleRows"
                :key="row.user.user_id"
                class="cursor-pointer"
                @click="inspect(row)"
              >
                <td class="px-5!">
                  <span class="flex items-center gap-3">
                    <PersonAvatar :id="row.user.user_id" :name="row.user.name" :own="row.user.user_id === currentUser?.id" />
                    <span class="min-w-0">
                      <RouterLink :to="{ name: 'user', params: { id: row.user.user_id } }" class="font-medium text-foreground hover:underline" @click.stop>{{ row.user.name || 'Unnamed user' }}</RouterLink>
                      <span v-if="row.user.user_id === currentUser?.id" class="ml-1 text-xs font-normal text-muted-foreground">(you)</span>
                      <span v-if="isRealmAdmin && realmAdmin(row.user.user_id)" class="ml-2 inline-block text-[13px] leading-[18px] text-muted-foreground">Realm admin</span>
                      <!-- The email has a column of its own in a wide window. -->
                      <span class="block type-secondary break-all empty:hidden lg:hidden">{{ secondLine(row.user) }}</span>
                      <span class="block type-secondary empty:hidden max-lg:hidden">{{ secondLine(row.user, false) }}</span>
                    </span>
                  </span>
                </td>
                <td class="break-all px-5! text-muted-foreground max-lg:hidden">{{ row.user.attributes?.email || 'Not set' }}</td>
                <td class="px-5! text-muted-foreground max-sm:hidden">{{ row.user.attributes?.affiliation || 'Not set' }}</td>
                <td class="space-x-1 whitespace-nowrap pr-3! text-right" @click.stop>
                  <Spinner v-if="adminBusy === row.user.user_id" :label="realmAdmin(row.user.user_id) ? 'Removing realm admin' : 'Granting admin'" />
                  <DropdownMenu>
                    <DropdownMenuTrigger as-child>
                      <Button variant="ghost" size="icon-sm" class="text-muted-foreground" :aria-label="`Actions for ${row.user.name || row.user.user_id}`"><Ellipsis class="size-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem @click="inspect(row)"><Search class="h-3.5 w-3.5" /> Inspect</DropdownMenuItem>
                      <DropdownMenuItem @click="copyToClipboard(row.user.user_id)"><Copy class="h-3.5 w-3.5" /> Copy ID</DropdownMenuItem>
                      <DropdownMenuItem v-if="mayChangeAdmin(row.user) && !realmAdmin(row.user.user_id)" @click="askAdmin = { user: row.user, admin: true }"><ShieldCheck class="h-3.5 w-3.5" /> Make admin</DropdownMenuItem>
                      <DropdownMenuItem v-if="mayChangeAdmin(row.user) && realmAdmin(row.user.user_id)" aria-label="Remove realm admin" class="text-destructive focus:text-destructive" @click="askAdmin = { user: row.user, admin: false }"><ShieldOff class="h-3.5 w-3.5" /> Remove realm admin role</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="adminError && !askAdmin" class="border-t border-border-subtle px-5 py-2 text-xs text-destructive">{{ adminError }}</div>

        <ListPager
          v-if="!activeError && (shownPage > 0 || following)"
          :page="shownPage + 1"
          :page-size="pageSize"
          :total="knownTotal"
          :more="Boolean(following)"
          :aria-busy="activeLoading"
          class="border-t border-border-subtle"
          @update:page="openPage"
          @update:page-size="(size: number) => (pageSize = size)"
        />
        </div>
      </section>
    </div>

    <Dialog :open="detailOpen" @update:open="(v: boolean) => (detailOpen = v)">
      <DialogContent class="max-w-2xl">
        <DialogHeader>
          <DialogTitle :icon="UserRound">{{ detail?.name || selected?.name || 'Unnamed user' }}</DialogTitle>
          <DialogDescription v-if="selected"><span class="flex items-center gap-1.5 font-mono text-xs"><span class="min-w-0 truncate">{{ selected.user_id }}</span><CopyButton :value="selected.user_id" label="Copy user id" /></span></DialogDescription>
        </DialogHeader>

        <div v-if="detailLoading && !detail" class="space-y-4">
          <Skeleton class="h-28" />
          <Skeleton class="h-28" />
        </div>

        <ErrorPanel
          v-else-if="detailError && !detail"
          :message="detailError"
          @retry="selected && loadDetail(selected.user_id)"
        />

        <div v-else-if="detail" class="space-y-6">
          <p v-if="detailError" class="text-xs text-status-warn">
            Refresh failed ({{ detailError }}), showing the last loaded state.
          </p>

          <section class="space-y-2">
            <h2 v-if="canRevoke || canBan || canUnban" class="font-display text-sm font-semibold text-foreground">Account actions</h2>
            <div class="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'user', params: { id: detail.user_id } }"><UserRound class="h-3.5 w-3.5" /> Open profile</RouterLink></Button>
              <Button v-if="canRevoke" variant="outline" size="sm" @click="revokeError = null; revokeOpen = true">
                <KeyRound class="h-3.5 w-3.5" /> Revoke all tokens
              </Button>
              <Button v-if="canUnban" variant="outline" size="sm" :disabled="banBusy" @click="setBanned(detail, false)">
                <UserCheck class="h-3.5 w-3.5" /> Unban
              </Button>
              <Button v-else-if="canBan" variant="outline" size="sm" @click="banError = null; banOpen = true">
                <Ban class="h-3.5 w-3.5" /> Ban
              </Button>
            </div>
            <p v-if="isMerged(detail)" class="text-xs text-muted-foreground">Merged into another account</p>
            <p v-else-if="isBanned(detail)" class="text-xs text-muted-foreground">Banned from signing in</p>
            <Notice v-if="banError && !banOpen" tone="error">{{ banError }}</Notice>
            <Notice v-if="revokeDone === detail.user_id" tone="success">Every token of this user is revoked.</Notice>
          </section>

          <section class="space-y-2">
            <h2 class="font-display text-sm font-semibold text-foreground">Identity subjects</h2>
            <p v-if="!detail.subject_ids.length" class="text-xs text-muted-foreground">No linked identity subjects.</p>
            <ul v-else class="space-y-1">
              <li
                v-for="subject in detail.subject_ids"
                :key="subject"
                class="flex items-center gap-1.5 rounded-md bg-muted/40 px-2.5 py-1.5 font-mono text-xs text-foreground"
              >
                <span class="min-w-0 break-all">{{ subject }}</span>
                <CopyButton :value="subject" label="Copy subject id" />
              </li>
            </ul>
          </section>

          <section class="space-y-2">
            <h2 class="font-display text-sm font-semibold text-foreground">Attributes</h2>
            <p v-if="!detailAttributes.length" class="text-xs text-muted-foreground">No attributes set.</p>
            <dl v-else class="grid grid-cols-[minmax(8rem,auto)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
              <template v-for="[key, value] in detailAttributes" :key="key">
                <dt class="break-all font-mono text-muted-foreground">{{ key }}</dt>
                <dd class="break-all text-foreground">{{ value }}</dd>
              </template>
            </dl>
          </section>

          <section class="space-y-2">
            <h2 class="font-display text-sm font-semibold text-foreground">Shared groups</h2>
            <p v-if="!sharedGroups.length" class="text-xs text-muted-foreground">
              No shared groups
            </p>
            <ul v-else class="space-y-1.5">
              <li v-for="entry in sharedGroups" :key="entry.groupId" class="flex flex-wrap items-center gap-1.5 text-xs">
                <RouterLink class="font-medium text-primary hover:underline" :to="{ name: 'group', params: { id: entry.groupId } }">
                  {{ entry.name || truncateMiddle(entry.groupId) }}
                </RouterLink>
                <span v-for="role in entry.roles" :key="role" class="text-xs font-normal text-muted-foreground">{{ role }}</span>
              </li>
            </ul>
            <p class="text-xs text-muted-foreground">
              Only the groups you share
            </p>
          </section>
        </div>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="askAdmin !== null"
      :title="askAdmin?.admin ? `Make ${askAdmin.user.name || 'this person'} realm admin` : `Remove ${askAdmin?.user.name || 'this person'} as realm admin`"
      :icon="askAdmin?.admin ? ShieldCheck : undefined"
      :description="askAdmin ? secondLine(askAdmin.user) || shortUserId(askAdmin.user.user_id) : undefined"
      :confirm-label="askAdmin?.admin ? 'Make realm admin' : 'Remove realm admin'"
      :busy="adminBusy !== null"
      :error="adminError"
      @update:open="(open: boolean) => { if (!open) { askAdmin = null; adminError = null } }"
      @confirm="confirmAdmin"
    >
      <p class="text-sm text-foreground">{{ askAdmin?.admin ? 'Full control over groups, nodes and settings' : 'Keeps the account and the groups, but may no longer manage the realm' }}</p>
    </ConfirmDialog>
    <ConfirmDialog
      :open="banOpen && detail !== null"
      title="Ban this user"
      description="All nodes sign this user out and block sign-in and new tokens. Enrolled devices are removed and must be enrolled again. Memberships and data stay. You can unban later."
      confirm-label="Ban"
      :busy="banBusy"
      :error="banError"
      @update:open="(open) => (banOpen = open)"
      @confirm="detail && setBanned(detail, true)"
    />

    <ConfirmDialog
      :open="revokeOpen && detail !== null"
      title="Revoke all tokens"
      :description="detail?.user_id === currentUser?.id
        ? 'Every session, API token, S3 key and S3 session of your account stops working on every node. Enrolled devices are removed and must be enrolled again. This ends your current session at once, so you have to sign in again.'
        : 'Every session, API token, S3 key and S3 session of this user stops working on every node. Enrolled devices are removed and must be enrolled again. The user can sign in again.'"
      confirm-label="Revoke all tokens"
      :busy="revokeBusy"
      :error="revokeError"
      @update:open="(open) => (revokeOpen = open)"
      @confirm="detail && revokeTokens(detail.user_id)"
    />
  </div>
</template>
