<script setup lang="ts">
import Select from '@/components/ui/Select.vue'
import { PAGE_SIZES } from '@/composables/useListPages'
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import PersonAvatar from '@/components/ui/PersonAvatar.vue'
import Button from '@/components/ui/Button.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Input from '@/components/ui/Input.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Notice from '@/components/ui/Notice.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import { hasRealmGrant } from '@/composables/aruna/identity'
import { refreshContext, sessionEpoch } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useAuth } from '@/composables/useAuth'
import { useRefresh } from '@/composables/useRefresh'
import { errorMessage, truncateMiddle, shortUserId } from '@/lib/utils'
import { DEACTIVATED_ATTRIBUTE, revokeUserTokens, setAccountActive, setRealmAdmin, type ApiUser } from '@/lib/api'
import { useDebounceFn } from '@vueuse/core'
import { Ban, ChevronLeft, ChevronRight, Ellipsis, KeyRound, Search, ShieldCheck, ShieldOff, UserCheck, UserRound, Users, UserSearch } from '@lucide/vue'

const { bootstrapped, currentUser, canInspectUsers, isRealmAdmin, apiGroups, listUsers, getUser, loadAuthenticated } = useAruna()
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

// No route reads the realm admins; until a change answers the full list, only the caller is known.
const knownAdmins = ref<string[] | null>(null)
const adminBusy = ref<string | null>(null)
const adminError = ref<string | null>(null)
watch(sessionEpoch, () => (knownAdmins.value = null))

function realmAdmin(userId: string): boolean | null {
  if (knownAdmins.value) return knownAdmins.value.includes(userId)
  return userId === currentUser.value?.id ? true : null
}

// The node names its admins only after a change here, so until then the role is not known.
function roleOf(userId: string): { word: string; class: string; why?: string } {
  const admin = realmAdmin(userId)
  if (admin) return { word: 'Realm admin', class: 'font-medium text-tone-navy' }
  if (admin === false) return { word: 'Member', class: 'text-muted-foreground' }
  return { word: 'Unknown', class: 'text-muted-foreground', why: 'This node does not say whether this person is a realm admin.' }
}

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
    knownAdmins.value = admins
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

// Both modes page by `start_after`: the directory, and the search of a term.
function nextPage() {
  if (searching.value) {
    if (!searchNext.value || searchLoading.value) return
    searchCursors.value = [...searchCursors.value.slice(0, searchPage.value + 1), searchNext.value]
    void runSearch(query.value.trim(), searchPage.value + 1)
    return
  }
  if (!nextCursor.value || listLoading.value) return
  cursors.value = [...cursors.value.slice(0, pageIndex.value + 1), nextCursor.value]
  void loadPage(pageIndex.value + 1)
}
function prevPage() {
  if (searching.value) {
    if (searchPage.value > 0 && !searchLoading.value) void runSearch(query.value.trim(), searchPage.value - 1)
    return
  }
  if (pageIndex.value > 0 && !listLoading.value) void loadPage(pageIndex.value - 1)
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

function attributeKeys(user: ApiUser): string[] {
  // The portal keeps its own settings and the visibility choices here; they say nothing about the person.
  return Object.keys(user.attributes).filter((key) => !key.startsWith('ui.') && !key.startsWith('profile.visibility.')).sort()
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
// realm admin grant, and a ban of oneself or of a realm admin (409).
const canRevoke = computed(() => Boolean(detail.value && hasRealmGrant(`admin/u/${detail.value.user_id}`, 'Write')))
const canUnban = computed(() => Boolean(detail.value && isRealmAdmin.value && isBanned(detail.value)))
const canBan = computed(() => {
  const user = detail.value
  if (!user || !isRealmAdmin.value || isBanned(user)) return false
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
    <PageHeader title="Realm users" :docs="{ topic: 'realm-nodes-groups' }">
      <template #actions>
        <RefreshButton :busy="spinning" :disabled="!ready" @click="onRefresh" />
        <Button size="sm" variant="outline" as-child>
          <RouterLink :to="{ name: 'admin' }"><ShieldCheck class="h-4 w-4" /> Admin</RouterLink>
        </Button>
      </template>
    </PageHeader>

    <div v-if="!bootstrapped" class="w-full px-4 sm:px-6 space-y-3 py-6">
      <Skeleton class="h-24" />
      <Skeleton class="h-64" />
    </div>

    <div v-else-if="!ready" class="w-full px-4 sm:px-6 py-6">
      <section class="surface mx-auto max-w-xl p-8 text-center">
        <ShieldCheck class="mx-auto h-8 w-8 text-muted-foreground/70" />
        <h2 class="mt-3 font-display text-base font-semibold text-foreground">Realm admin access required</h2>
        <p v-if="!isAuthenticated" class="mt-1.5 text-sm text-muted-foreground">Sign in as a realm admin.</p>
      </section>
    </div>

    <div v-else class="w-full px-4 py-6 sm:px-6">
      <section aria-labelledby="realm-users-heading">
        <h2 id="realm-users-heading" class="sr-only">Users</h2>
        <div class="surface overflow-hidden">
          <div class="flex flex-wrap items-center gap-3 border-b border-border-subtle px-5 py-2.5">
            <label for="user-directory-search" class="sr-only">Search users by name, user ID, email or attribute</label>
            <span v-if="query.trim().length === 1" id="user-search-hint" role="status" class="whitespace-nowrap text-xs text-muted-foreground">Type at least 2 characters</span>
            <Input
              id="user-directory-search"
              v-model="query"
              type="search"
              class="h-8 w-full sm:w-72"
              placeholder="Name, ID, email or attribute"
              :aria-describedby="query.trim().length === 1 ? 'user-search-hint' : undefined"
            />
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
            <thead>
              <tr>
                <th scope="col" class="px-5! sm:w-2/5 sm:min-w-56">Name</th>
                <th v-if="isRealmAdmin" scope="col" class="whitespace-nowrap px-5! max-sm:hidden"><span class="inline-flex items-center gap-1.5">Realm role <InfoHint label="Blank where this node does not say." name="About the realm role" /></span></th>
                <th scope="col" class="px-5! max-lg:hidden">Linked accounts</th>
                <th scope="col" class="px-5! max-lg:hidden">Affiliation</th>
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
                    <PersonAvatar :id="row.user.user_id" :name="row.user.name" />
                    <span class="min-w-0">
                      <RouterLink :to="{ name: 'user', params: { id: row.user.user_id } }" class="block font-medium text-foreground hover:underline" @click.stop>{{ row.user.name || 'Unnamed user' }}</RouterLink>
                      <span class="flex flex-wrap items-center gap-x-3 type-secondary">
                        <span v-if="row.user.attributes?.email" class="min-w-0 break-all">{{ row.user.attributes.email }}</span>
                        <span class="inline-flex items-center gap-0.5 font-mono text-xs" :class="row.user.attributes?.email ? 'max-sm:hidden' : ''" :title="row.user.user_id" @click.stop>{{ shortUserId(row.user.user_id, visibleRows.map((entry) => entry.user.user_id)) }}<CopyButton :value="row.user.user_id" label="Copy user ID" class="-my-1" /></span>
                      </span>
                      <!-- A phone has no room for a role column. -->
                      <span v-if="isRealmAdmin && roleOf(row.user.user_id).word !== 'Unknown'" class="block text-[13px] leading-[18px] sm:hidden" :class="roleOf(row.user.user_id).class">{{ roleOf(row.user.user_id).word }}</span>
                    </span>
                  </span>
                </td>
                <td v-if="isRealmAdmin" class="whitespace-nowrap px-5! max-sm:hidden" @click.stop>
                  <span :class="roleOf(row.user.user_id).why ? 'sr-only' : roleOf(row.user.user_id).class">{{ roleOf(row.user.user_id).word }}</span>
                </td>
                <td class="px-5! tabular-nums text-muted-foreground max-lg:hidden">
                  {{ row.user.subject_ids.length }}
                </td>
                <td class="px-5! max-lg:hidden">
                  <span v-if="row.user.attributes?.affiliation" class="text-foreground">{{ row.user.attributes.affiliation }}</span>
                  <span v-else class="text-muted-foreground">-</span>
                </td>
                <td class="space-x-1 whitespace-nowrap pr-3! text-right" @click.stop>
                  <Spinner v-if="adminBusy === row.user.user_id" :label="realmAdmin(row.user.user_id) ? 'Removing realm admin' : 'Granting admin'" />
                  <DropdownMenu>
                    <DropdownMenuTrigger as-child>
                      <Button variant="ghost" size="icon-sm" class="text-muted-foreground" :aria-label="`Actions for ${row.user.name || row.user.user_id}`"><Ellipsis class="size-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem @click="inspect(row)"><Search class="h-3.5 w-3.5" /> Inspect</DropdownMenuItem>
                      <DropdownMenuItem v-if="isRealmAdmin && !realmAdmin(row.user.user_id) && adminBusy === null" @click="askAdmin = { user: row.user, admin: true }"><ShieldCheck class="h-3.5 w-3.5" /> Make admin</DropdownMenuItem>
                      <DropdownMenuItem v-if="isRealmAdmin && realmAdmin(row.user.user_id) && adminBusy === null" aria-label="Remove realm admin" class="text-destructive focus:text-destructive" @click="askAdmin = { user: row.user, admin: false }"><ShieldOff class="h-3.5 w-3.5" /> Remove realm admin role</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="adminError && !askAdmin" class="border-t border-border-subtle px-5 py-2 text-xs text-destructive">{{ adminError }}</div>

        <footer
          v-if="!activeError && (searching ? searchPage > 0 || searchNext : pageIndex > 0 || nextCursor)"
          class="flex items-center justify-between gap-3 border-t border-border-subtle px-5 py-2 text-xs text-muted-foreground"
          :aria-busy="activeLoading"
        >
          <span class="flex items-center gap-2" aria-live="polite">
            <Spinner v-if="activeLoading" label="Loading the user page" /> {{ (searching ? searchPage : pageIndex) * pageSize + 1 }}-{{ (searching ? searchPage : pageIndex) * pageSize + visibleRows.length }}, page {{ (searching ? searchPage : pageIndex) + 1 }}
          </span>
          <div class="flex items-center gap-1">
            <span class="mr-1 max-sm:hidden">Rows per page</span>
            <Select :model-value="String(pageSize)" :options="PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))" aria-label="Rows per page" class="mr-2 h-8 w-20 text-xs text-foreground max-sm:hidden" @update:model-value="(value: string) => (pageSize = Number(value))" />
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-md border border-border bg-background text-foreground/70 transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="(searching ? searchPage : pageIndex) <= 0 || activeLoading"
              aria-label="Previous page"
              @click="prevPage"
            >
              <ChevronLeft class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-md border border-border bg-background text-foreground/70 transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="!(searching ? searchNext : nextCursor) || activeLoading"
              aria-label="Next page"
              @click="nextPage"
            >
              <ChevronRight class="h-3.5 w-3.5" />
            </button>
          </div>
        </footer>
        </div>
      </section>
    </div>

    <Dialog :open="detailOpen" @update:open="(v: boolean) => (detailOpen = v)">
      <DialogContent class="flex w-[calc(100%-2rem)] max-w-2xl flex-col gap-0 overflow-hidden bg-background p-0 sm:w-[92vw]">
        <div class="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-6">
          <DialogTitle class="sr-only">User details</DialogTitle>
          <DialogDescription class="sr-only">Account actions, identity subjects, attributes and shared groups of this user.</DialogDescription>

        <div v-if="detailLoading && !detail" class="space-y-4">
          <Skeleton class="h-8 w-2/3" />
          <Skeleton class="h-28" />
          <Skeleton class="h-28" />
        </div>

        <ErrorPanel
          v-else-if="detailError && !detail"
          :message="detailError"
          @retry="selected && loadDetail(selected.user_id)"
        />

        <div v-else-if="detail" class="space-y-6">
          <div class="space-y-1.5 pr-8">
            <h2 class="font-display text-lg font-semibold text-foreground">{{ detail.name || 'Unnamed user' }}</h2>
            <div class="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
              <span class="truncate">{{ detail.user_id }}</span>
              <CopyButton :value="detail.user_id" label="Copy user id" />
            </div>
            <Button variant="outline" size="sm" class="mt-1" as-child>
              <RouterLink :to="{ name: 'user', params: { id: detail.user_id } }"><UserRound class="h-3.5 w-3.5" /> Open profile</RouterLink>
            </Button>
            <p v-if="detailError" class="text-xs text-status-warn">
              Refresh failed ({{ detailError }}), showing the last loaded state.
            </p>
          </div>

          <section v-if="canRevoke || canBan || canUnban" class="space-y-2">
            <h2 class="font-display text-sm font-semibold text-foreground">Account actions</h2>
            <div class="flex flex-wrap gap-2">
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
            <p v-if="isBanned(detail)" class="text-xs text-muted-foreground">Banned from signing in</p>
            <Notice v-if="banError && !banOpen" tone="error">{{ banError }}</Notice>
            <Notice v-if="revokeDone === detail.user_id" tone="success">Every token of this user is revoked.</Notice>
          </section>
          <p v-else-if="isBanned(detail)" class="text-xs text-muted-foreground">Banned from signing in</p>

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
        </div>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="askAdmin !== null"
      :title="askAdmin?.admin ? 'Grant realm admin' : 'Remove realm admin'"
      :description="askAdmin ? (askAdmin.admin ? `${askAdmin.user.name || 'This person'} can manage every group, node and realm setting.` : `${askAdmin.user.name || 'This person'} keeps the account and the groups, but may no longer manage the realm.`) : undefined"
      :confirm-label="askAdmin?.admin ? 'Make realm admin' : 'Remove realm admin'"
      :busy="adminBusy !== null"
      :error="adminError"
      @update:open="(open: boolean) => { if (!open) { askAdmin = null; adminError = null } }"
      @confirm="confirmAdmin"
    />
    <ConfirmDialog
      :open="banOpen && detail !== null"
      title="Ban this user"
      description="All nodes sign this user out and block sign-in and new tokens. Memberships and data stay. You can unban later."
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
        ? 'Every session, API token, S3 key and S3 session of your account stops working on every node. This ends your current session at once, so you have to sign in again.'
        : 'Every session, API token, S3 key and S3 session of this user stops working on every node. The user can sign in again.'"
      confirm-label="Revoke all tokens"
      :busy="revokeBusy"
      :error="revokeError"
      @update:open="(open) => (revokeOpen = open)"
      @confirm="detail && revokeTokens(detail.user_id)"
    />
  </div>
</template>
