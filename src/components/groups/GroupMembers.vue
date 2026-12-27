<script setup lang="ts">
import Notice from '@/components/ui/Notice.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import Dialog from '@/components/ui/Dialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Select from '@/components/ui/Select.vue'
import AccessBadge from '@/components/ui/AccessBadge.vue'
import PersonAvatar from '@/components/ui/PersonAvatar.vue'
import Popover from '@/components/ui/Popover.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { computed, ref, watch } from 'vue'
import { Ellipsis, ArrowRight, Copy, KeyRound, ShieldCheck, UserMinus, UserPlus, Users, X } from '@lucide/vue'
import { useUserPicker } from '@/composables/useUserPicker'
import { useAruna } from '@/composables/useAruna'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { homeRealmLabel } from '@/composables/useFederation'
import { refreshContext } from '@/composables/aruna/state'
import { copyToClipboard, errorMessage, shortUserId, spaced } from '@/lib/utils'
import { revokeMemberTokens, type ApiRole, type GroupMember, type UserSearchHit } from '@/lib/api'

const props = defineProps<{
  groupId: string
  members: GroupMember[]
  roles: ApiRole[]
  /** Accounts of workflows and applets, which are no people and are not listed. */
  accounts?: number
  canManage: boolean
  /** Ending all tokens of a member needs the right on the group itself, not on its members. */
  canRevoke: boolean
  /** The Add member dialog is open; the button stands with the section's heading. */
  adding?: boolean
}>()

const emit = defineEmits<{ (e: 'changed'): void; (e: 'revoked'): void; (e: 'update:adding', open: boolean): void }>()

const { addGroupMember, removeGroupMember, searchUsers, saving, canInspectUsers, currentUser, sessionEpoch, realm } = useAruna()
const { resolveUser, resolveUsers, cachedUser } = useUserDirectory()

// The members endpoint only carries ids; names come from GET /users/{id}
// through the shared directory cache (reactive, so rows fill in as resolved).
watch(
  () => props.members,
  (members) => void resolveUsers(members.map((member) => member.user_id)),
  { immediate: true },
)

const memberIdList = computed(() => props.members.map((member) => member.user_id))

// A member of another realm reads `name (realm name)`; a merged account names its new account.
function displayName(member: GroupMember): string {
  const cached = cachedUser(member.user_id)
  const merged = Boolean(cached?.merged_into)
  const name = (merged ? cached?.name : member.name) ?? cached?.name ?? shortUserId(member.user_id, memberIdList.value)
  const home = homeRealmLabel(member.user_id, realm.value.id)
  const shown = home ? `${name} (${home})` : name
  return merged ? `${shown} (merged)` : shown
}

/** The email as far as this person may see it, and the ID only where two members share a name. */
function secondLine(member: GroupMember): string {
  const twin = props.members.some((other) => other.user_id !== member.user_id && displayName(other) === displayName(member))
  return spaced([attribute(member, 'email'), twin && shortUserId(member.user_id, memberIdList.value)])
}

const roleClass = (role: GroupMember['roles'][number]) => (role.name.toLowerCase() === 'admin' ? 'font-medium text-tone-quiet' : 'text-muted-foreground')

function attribute(member: GroupMember, key: string): string | undefined {
  const value = cachedUser(member.user_id)?.attributes[key]
  return value || undefined
}

const memberError = ref<string | null>(null)
// The member, or member and role, whose removal is on its way.
const removing = ref<string | null>(null)
const removalKey = (userId: string, roleId?: string) => `${userId}/${roleId ?? ''}`
const query = ref('')
const selectedUser = ref<UserSearchHit | null>(null)
const selectedRoleId = ref('')

const roleOptions = computed(() =>
  props.roles.map((role) => ({ value: role.role_id, label: role.name })),
)
const memberIds = computed(() => new Set(props.members.map((member) => member.user_id)))
// Members already in the group are left out of each page; Next reaches the people after them.
const people = useUserPicker(searchUsers, () => memberIds.value, () => [props.groupId, sessionEpoch.value])
const visibleResults = people.items

const usualRole = () => props.roles.find((role) => role.name === 'user')?.role_id ?? ''
watch(
  () => props.roles,
  (roles) => {
    if (!selectedRoleId.value || !roles.some((role) => role.role_id === selectedRoleId.value)) selectedRoleId.value = usualRole()
  },
  { immediate: true },
)
// The role chosen for one person is no choice for the next one.
watch(() => props.adding, (open) => {
  if (open) selectedRoleId.value = usualRole()
})

watch(query, (term) => {
  if (selectedUser.value && term.trim() === selectedUser.value.name) return
  selectedUser.value = null
  people.search(term)
})

watch([() => props.groupId, sessionEpoch], () => {
  query.value = ''
  selectedUser.value = null
  memberError.value = null
})

function isAdmin(member: GroupMember): boolean {
  return member.admin ?? member.roles.some((role) => role.name === 'admin')
}

// The member whose group access waits for confirmation, and the outcome.
const revokeTarget = ref<GroupMember | null>(null)
const revokeBusy = ref(false)
const revokeError = ref<string | null>(null)
const revokeResult = ref<string | null>(null)

function askRevoke(member: GroupMember) {
  revokeError.value = null
  revokeResult.value = null
  revokeTarget.value = member
}

async function confirmRevoke() {
  const member = revokeTarget.value
  if (!member || revokeBusy.value) return
  const { epoch, client } = refreshContext()
  const groupId = props.groupId
  revokeBusy.value = true
  revokeError.value = null
  try {
    const result = await revokeMemberTokens(groupId, member.user_id, client)
    if (epoch !== sessionEpoch.value || groupId !== props.groupId) return
    revokeTarget.value = null
    revokeResult.value = result.all_tokens
      ? `Every token of ${displayName(member)} is revoked.`
      : `${result.revoked} ${result.revoked === 1 ? 'token' : 'tokens'} of ${displayName(member)} revoked.`
    emit('revoked')
  } catch (err) {
    if (epoch === sessionEpoch.value) revokeError.value = errorMessage(err)
  } finally {
    revokeBusy.value = false
  }
}

async function addMember() {
  if (!selectedUser.value || !selectedRoleId.value) return
  const groupId = props.groupId
  const epoch = sessionEpoch.value
  memberError.value = null
  try {
    await addGroupMember(groupId, {
      user_id: selectedUser.value.user_id,
      role_ids: [selectedRoleId.value],
    })
    if (groupId !== props.groupId || epoch !== sessionEpoch.value) return
    query.value = ''
    people.reset()
    selectedUser.value = null
    emit('update:adding', false)
    emit('changed')
  } catch (err) {
    if (groupId === props.groupId && epoch === sessionEpoch.value) memberError.value = errorMessage(err)
  }
}

// An existing member gains the admin role through the same add call, which keeps their other roles.
const adminRoleId = computed(() => props.roles.find((role) => role.name === 'admin')?.role_id)
const granting = ref<string | null>(null)

async function makeAdmin(member: GroupMember) {
  const roleId = adminRoleId.value
  if (!roleId || granting.value) return
  const groupId = props.groupId
  const epoch = sessionEpoch.value
  memberError.value = null
  granting.value = member.user_id
  try {
    await addGroupMember(groupId, { user_id: member.user_id, role_ids: [roleId] })
    if (groupId === props.groupId && epoch === sessionEpoch.value) emit('changed')
  } catch (err) {
    if (groupId === props.groupId && epoch === sessionEpoch.value) memberError.value = errorMessage(err)
  } finally {
    granting.value = null
  }
}

const changing = (member: GroupMember) => [undefined, ...member.roles.map((role) => role.role_id)].some((roleId) => removing.value === removalKey(member.user_id, roleId))

// The member whose removal waits for confirmation.
const removeTarget = ref<GroupMember | null>(null)

async function removeMember(member: GroupMember, roleId?: string) {
  if (removing.value) return
  memberError.value = null
  removing.value = removalKey(member.user_id, roleId)
  try {
    await removeGroupMember(props.groupId, member.user_id, roleId)
    removeTarget.value = null
    emit('changed')
  } catch (err) {
    memberError.value = errorMessage(err)
  } finally {
    removing.value = null
  }
}

const find = ref('')
const page = ref(1)
const pageSize = ref(10)
const found = computed(() => {
  const term = find.value.trim().toLowerCase()
  if (!term) return props.members
  return props.members.filter((member) => [displayName(member), member.user_id, attribute(member, 'email'), ...member.roles.map((role) => role.name)].some((text) => text?.toLowerCase().includes(term)))
})
const shownMembers = computed(() => found.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const affiliations = computed(() => props.members.some((member) => attribute(member, 'affiliation')))
// A shorter list never leaves an empty page open.
watch(() => found.value.length, (count) => {
  if ((page.value - 1) * pageSize.value >= count) page.value = 1
})
// Who reads the user directory of the realm sees here what it shows there, the email included.
watch(shownMembers, (members) => { if (canInspectUsers.value) for (const member of members) void resolveUser(member.user_id) }, { immediate: true })
</script>

<template>
  <div>
    <div v-if="members.length > 10" class="border-b border-border-subtle px-5 py-2.5">
      <Input v-model="find" type="search" class="h-8 w-full sm:w-72" placeholder="Find a member" aria-label="Find a member" />
    </div>
    <table class="data-table data-table-tall">
      <thead class="max-sm:hidden">
        <tr>
          <th scope="col" class="px-5!" :class="affiliations ? 'sm:w-2/5' : 'sm:w-1/2'">Member</th>
          <th scope="col" class="px-5!">Role</th>
          <th v-if="affiliations" scope="col" class="px-5! max-lg:hidden">Affiliation</th>
          <th v-if="canManage || canRevoke" scope="col"><span class="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="member in shownMembers" :key="member.user_id">
          <td class="px-5!">
            <div class="flex items-center gap-3">
              <PersonAvatar :id="member.user_id" :name="displayName(member)" :own="member.user_id === currentUser?.id" />
              <div class="min-w-0">
                <Popover>
                  <button type="button" class="max-w-full truncate text-left text-sm font-medium text-foreground decoration-dotted underline-offset-2 hover:underline">
                    {{ displayName(member) }}
                    <span v-if="member.user_id === currentUser?.id" class="text-xs font-normal text-muted-foreground">(you)</span>
                    <!-- A phone has no room for a role column. -->
                    <span v-for="role in member.roles" :key="role.role_id" class="ml-1.5 inline-block text-[13px] font-normal first-letter:uppercase sm:hidden" :class="roleClass(role)">{{ role.name }}</span>
                    <!-- An admin role under another name would not show that it is one. -->
                    <span v-if="isAdmin(member) && !member.roles.some((role) => role.name.toLowerCase() === 'admin')" class="ml-1 text-xs font-normal text-muted-foreground">Admin</span>
                  </button>
                  <template #content>
                    <div class="space-y-2">
                      <div>
                        <div class="text-sm font-semibold text-foreground">{{ displayName(member) }}</div>
                        <div v-if="attribute(member, 'email')" class="text-xs text-muted-foreground">{{ attribute(member, 'email') }}</div>
                        <div v-if="attribute(member, 'affiliation')" class="text-xs text-muted-foreground">{{ attribute(member, 'affiliation') }}</div>
                        <a
                          v-if="attribute(member, 'orcid')"
                          :href="`https://orcid.org/${attribute(member, 'orcid')}`"
                          target="_blank"
                          rel="noopener"
                          class="text-xs text-primary hover:underline"
                        >
                          ORCID {{ attribute(member, 'orcid') }}
                        </a>
                      </div>
                      <div class="rounded-md border border-border bg-muted/40 px-2 py-1.5">
                        <div class="text-xs text-muted-foreground">User ID</div>
                        <div class="flex items-center justify-between gap-2">
                          <span class="break-all font-mono text-xs text-foreground">{{ member.user_id }}</span>
                          <CopyButton :value="member.user_id" label="Copy user ID" />
                        </div>
                      </div>
                      <div v-if="member.roles.length" class="flex flex-wrap gap-1.5">
                        <AccessBadge v-for="role in member.roles" :key="role.role_id" :access="role.name" />
                      </div>
                      <RouterLink
                        :to="{ name: 'user', params: { id: member.user_id } }"
                        class="block text-xs font-medium text-primary hover:underline"
                      >
                        View profile <ArrowRight class="inline h-3 w-3 align-[-1px]" aria-hidden="true" />
                      </RouterLink>
                    </div>
                  </template>
                </Popover>
                <div class="type-secondary break-all empty:hidden">{{ secondLine(member) }}</div>
              </div>
            </div>
          </td>
          <td class="px-5! max-sm:hidden">
            <div class="flex flex-wrap gap-x-3 gap-y-1">
              <span v-for="role in member.roles" :key="role.role_id" class="inline-block first-letter:uppercase" :class="roleClass(role)">{{ role.name }}</span>
            </div>
          </td>
          <td v-if="affiliations" class="px-5! max-lg:hidden">
            <span v-if="attribute(member, 'affiliation')" class="text-muted-foreground">{{ attribute(member, 'affiliation') }}</span>
            <span v-else class="text-muted-foreground">Not reported</span>
          </td>
          <td v-if="canManage || canRevoke" class="w-12 pr-3! text-right">
            <Spinner v-if="granting === member.user_id || changing(member)" label="Changing the member" class="mr-2" />
            <DropdownMenu v-else-if="!saving && granting === null && removing === null">
              <DropdownMenuTrigger as-child>
                <Button variant="ghost" size="icon-sm" class="text-muted-foreground" :aria-label="`Actions for ${displayName(member)}`" :title="`Actions for ${displayName(member)}`"><Ellipsis class="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" class="w-56">
                <DropdownMenuItem @click="copyToClipboard(member.user_id)"><Copy class="h-3.5 w-3.5" /> Copy ID</DropdownMenuItem>
                <DropdownMenuItem v-if="canManage && adminRoleId && !isAdmin(member)" @click="makeAdmin(member)"><ShieldCheck class="h-3.5 w-3.5" /> Make admin</DropdownMenuItem>
                <DropdownMenuItem v-for="role in canManage ? member.roles : []" :key="role.role_id" :aria-label="`Revoke ${role.name}`" @click="removeMember(member, role.role_id)"><X class="h-3.5 w-3.5" /> Take away role {{ role.name }}</DropdownMenuItem>
                <DropdownMenuItem v-if="canRevoke && !revokeBusy" @click="askRevoke(member)"><KeyRound class="h-3.5 w-3.5" /> Revoke access</DropdownMenuItem>
                <DropdownMenuItem v-if="canManage" class="text-destructive focus:text-destructive" @click="memberError = null; removeTarget = member"><UserMinus class="h-3.5 w-3.5" /> Remove from the group</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </td>
        </tr>
        <tr v-if="!found.length">
          <td :colspan="4" class="p-0!"><EmptyState compact bare :icon="Users" :title="members.length ? 'No member matches' : 'No members'" /></td>
        </tr>
      </tbody>
    </table>
    <ListPager v-if="found.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="found.length" class="border-t border-border-subtle" />

    <p v-if="accounts" class="border-t border-border-subtle px-5 py-2.5 type-secondary" data-accounts>{{ accounts === 1 ? '1 approved workflow or applet runs under an account of its own' : `${accounts} approved workflows and applets run under accounts of their own` }}</p>
    <div v-if="memberError && !removeTarget" class="border-t border-border-subtle px-5 py-2 text-xs text-destructive">{{ memberError }}</div>
    <div v-if="revokeResult" class="border-t border-border-subtle px-5 py-2 text-xs text-muted-foreground" role="status">{{ revokeResult }}</div>

    <ConfirmDialog
      :open="revokeTarget !== null"
      title="Revoke access to this group"
      :description="revokeTarget ? `Revoke ${displayName(revokeTarget)}’s group S3 keys on this node. A group service account loses all tokens. Membership and other groups stay unchanged.` : undefined"
      confirm-label="Revoke access"
      :busy="revokeBusy"
      :error="revokeError"
      @update:open="(open) => { if (!open) revokeTarget = null }"
      @confirm="confirmRevoke"
    />
    <ConfirmDialog
      :open="removeTarget !== null"
      :title="`Remove ${removeTarget ? displayName(removeTarget) : 'this member'}`"
      description="This person loses the access that the group gives until an admin adds them again."
      confirm-label="Remove from the group"
      :busy="removing !== null"
      :error="memberError"
      @update:open="(open) => { if (!open) removeTarget = null }"
      @confirm="removeTarget && removeMember(removeTarget)"
    />

    <Dialog v-if="canManage" :open="adding" @update:open="(open: boolean) => emit('update:adding', open)">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="UserPlus">Add member</DialogTitle>
          <DialogDescription class="sr-only">A member works with the data, datasets and runs of the group, as far as the role allows.</DialogDescription>
        </DialogHeader>
        <div class="space-y-4">
          <label class="block">
            <span class="text-xs font-medium text-foreground">Person</span>
            <Input v-model="query" class="mt-1.5" placeholder="At least 2 characters" />
          </label>
          <div v-if="query.trim().length >= 2 && !selectedUser" class="overflow-hidden rounded-lg border border-border-subtle">
            <div v-if="people.state.value === 'loading'" class="px-3 py-2 text-xs text-muted-foreground">Searching…</div>
            <div v-else-if="people.error.value" class="px-3 py-2 text-xs text-destructive">{{ people.error.value }}</div>
            <div v-else-if="!visibleResults.length" class="px-3 py-2 text-xs text-muted-foreground">{{ people.excluded.value ? 'All listed users are members' : 'No matching users.' }}</div>
            <button
              v-for="hit in visibleResults"
              :key="hit.user_id"
              type="button"
              class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted"
              @click="selectedUser = hit; query = hit.name"
            >
              <PersonAvatar :id="hit.user_id" :name="hit.name" size="sm" />
              <span class="min-w-0 flex-1 truncate text-foreground">{{ hit.name }}</span>
              <span class="shrink-0 font-mono text-xs text-muted-foreground">{{ shortUserId(hit.user_id) }}</span>
            </button>
            <div v-if="people.hasPrevious.value || people.hasNext.value" class="flex justify-end gap-1 border-t border-border-subtle px-2 py-1">
              <Button v-if="people.hasPrevious.value" variant="ghost" size="sm" @click="people.previousPage()">Previous</Button>
              <Button v-if="people.hasNext.value" variant="ghost" size="sm" @click="people.nextPage()">Next</Button>
            </div>
          </div>
          <p v-if="selectedUser" class="text-xs text-muted-foreground">
            Adding <span class="font-medium text-foreground">{{ selectedUser.name }}</span>
            <span class="font-mono" :title="selectedUser.user_id">({{ shortUserId(selectedUser.user_id) }})</span>
          </p>
          <div>
            <span class="text-xs font-medium text-foreground">Role</span>
            <Select v-model="selectedRoleId" :options="roleOptions" placeholder="Choose a role" aria-label="Role" class="mt-1.5" />
          </div>
          <Notice v-if="memberError" tone="error">{{ memberError }}</Notice>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="emit('update:adding', false)">Cancel</Button>
          <Button :disabled="!selectedUser || !selectedRoleId || saving" @click="addMember"><UserPlus class="h-3.5 w-3.5" /> Add member</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
