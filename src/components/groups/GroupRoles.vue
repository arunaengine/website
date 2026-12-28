<script setup lang="ts">
import Button from '@/components/ui/Button.vue'
import ListPager from '@/components/ui/ListPager.vue'
import SectionBar from '@/components/settings/SectionBar.vue'
import Badge from '@/components/ui/Badge.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ActionMenu, { type MenuAction } from '@/components/plugins/ActionMenu.vue'
import RoleBuilder from './RoleBuilder.vue'
import { describeTarget, pathProblem } from './permission-paths'
import { computed, ref, watch } from 'vue'
import { ChevronDown, Globe, IdCard, Info, Pencil, Plus, Trash2, Users } from '@lucide/vue'
import { useAruna } from '@/composables/useAruna'
import type { ApiRole, GroupDetailResponse } from '@/lib/api'
import { isRunRole } from '@/lib/groupAdmin'
import { escapePath, literalPath, permissionRegex } from '@/lib/permissionGlob'
import { errorMessage } from '@/lib/utils'

const props = defineProps<{
  group: GroupDetailResponse
  canManage: boolean
}>()

const emit = defineEmits<{ (e: 'changed'): void }>()

const { deleteGroupRole, saving } = useAruna()

const roleError = ref<string | null>(null)
// The role whose deletion is on its way.
const deletingId = ref<string | null>(null)
// null = builder closed; { role: null } = create; { role } = edit.
const editor = ref<{ role: ApiRole | null; isPublic?: boolean } | null>(null)

// Built-in role names the create API rejects, so edit-as-recreate cannot work.
const BUILTIN_NAMES = ['admin', 'user']

const pathPrefix = computed(() => `/${props.group.realm_id}/g/${props.group.group_id}/`)

const wellKnownOrder = ['group-wide access', 'group admin', 'metadata', 'data']

// The four broad scopes get a column each; every narrower path is a custom
// rule listed under one column, so the table never scrolls sideways.
function scopeLabel(path: string): string | null {
  if (!path.startsWith(pathPrefix.value)) return null
  const suffix = path.slice(pathPrefix.value.length)
  switch (suffix) {
    case '**':
      return 'group-wide access'
    case 'admin':
    case 'admin/**':
      return 'group admin'
    case 'meta':
    case 'meta/**':
      return 'metadata'
    case 'data':
    case 'data/**':
      return 'data'
    default:
      return null
  }
}

function customRules(role: ApiRole): { path: string; label: string; level: string }[] {
  return Object.entries(role.permissions)
    .filter(([path]) => scopeLabel(path) === null)
    .map(([path, level]) => {
      const suffix = path.startsWith(pathPrefix.value) ? path.slice(pathPrefix.value.length) : path
      return { path, label: pathProblem(suffix) ? suffix : describeTarget(suffix), level: level.toLowerCase() }
    })
}

// The role of a workflow's or applet's own account changes with its approval, never here.
const roles = computed(() => props.group.roles.filter((role) => !isRunRole(role)))
const anyCustom = computed(() => roles.value.some((role) => customRules(role).length > 0))

/** What a role may do at one of its paths: every rule that covers the path counts. */
function reachedLevel(role: ApiRole, path: string): string | null {
  const name = literalPath(path)
  const exact = escapePath(name) === path
  const covers = (rule: string) =>
    rule === path || (rule.endsWith('**') && path.startsWith(rule.slice(0, -2))) || (exact && Boolean(permissionRegex(rule)?.test(name)))
  return rankLevel(Object.entries(role.permissions).filter(([rule]) => covers(rule)).map(([, level]) => level))
}

// The column shows the widest level the custom paths have; the modal names each rule.
function customSummary(role: ApiRole): { level: string; count: number } {
  const rules = customRules(role)
  const levels = new Set(rules.map((rule) => reachedLevel(role, rule.path)))
  return { level: levels.has('write') ? 'write' : levels.has('read') ? 'read' : 'deny', count: rules.length }
}

const rulesOf = ref<ApiRole | null>(null)

const sortedRoles = computed(() => {
  const rank = (role: ApiRole) => {
    const index = ['admin', 'user', 'viewer'].indexOf(role.name)
    return index === -1 ? 3 : index
  }
  return [...roles.value].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
})
// More than ten roles show a page at a time.
const rolePage = ref(1)
const roleSize = ref(10)
const shownRoles = computed(() => sortedRoles.value.slice((rolePage.value - 1) * roleSize.value, rolePage.value * roleSize.value))
// A shorter list never leaves an empty page open.
watch(() => sortedRoles.value.length, (count) => {
  if ((rolePage.value - 1) * roleSize.value >= count) rolePage.value = 1
})

const scopes = computed(() => {
  const labels = new Map<string, string[]>()
  for (const role of roles.value) {
    for (const path of Object.keys(role.permissions)) {
      const label = scopeLabel(path)
      if (!label) continue
      const paths = labels.get(label) ?? []
      if (!paths.includes(path)) paths.push(path)
      labels.set(label, paths)
    }
  }
  return Array.from(labels.entries())
    .map(([label, paths]) => ({ label, paths }))
    .sort((a, b) => {
      const ra = wellKnownOrder.indexOf(a.label)
      const rb = wellKnownOrder.indexOf(b.label)
      return (ra === -1 ? wellKnownOrder.length : ra) - (rb === -1 ? wellKnownOrder.length : rb) || a.label.localeCompare(b.label)
    })
})

const LEVEL_RANK = { read: 1, write: 2, deny: 3 } as const

function rankLevel(levels: Array<string | undefined>): string | null {
  let best: keyof typeof LEVEL_RANK | null = null
  for (const raw of levels) {
    const level = raw?.toLowerCase()
    if (level && level in LEVEL_RANK) {
      const key = level as keyof typeof LEVEL_RANK
      if (!best || LEVEL_RANK[key] > LEVEL_RANK[best]) best = key
    }
  }
  return best
}

function cellLevel(role: ApiRole, paths: string[]): string | null {
  return rankLevel(paths.map((path) => role.permissions[path]))
}

/** Effective level for a scope: every matching rule counts, with deny > write > read. */
function effectiveLevel(role: ApiRole, paths: string[]): string | null {
  return rankLevel([...paths.map((path) => role.permissions[path]), role.permissions[`${pathPrefix.value}**`]])
}

function levelVariant(level: string) {
  switch (level) {
    case 'write':
      return 'royal'
    case 'deny':
      return 'destructive'
    default:
      return 'secondary'
  }
}

function closeEditor(changed: boolean) {
  editor.value = null
  if (changed) emit('changed')
}

// The role whose deletion waits for confirmation.
const removeTarget = ref<ApiRole | null>(null)

async function removeRole(role: ApiRole) {
  if (deletingId.value) return
  roleError.value = null
  deletingId.value = role.role_id
  try {
    await deleteGroupRole(props.group.group_id, role.role_id)
    removeTarget.value = null
    emit('changed')
  } catch (err) {
    roleError.value = errorMessage(err)
  } finally {
    deletingId.value = null
  }
}

const assigned = (role: ApiRole) => (role.public ? 'Everyone' : role.assigned_users ? role.assigned_users.length : 'Not reported')
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)
// A phone names the scopes once above the list; each role has its levels below them in the same columns.
const phoneScopes = computed(() => scopes.value.filter((scope) => scope.label !== 'group-wide access' || scopes.value.length === 1))
/** The access to the whole group, on phones in a line of its own above the scopes. */
const wholeScope = computed(() => scopes.value.find((scope) => !phoneScopes.value.includes(scope)) ?? null)
const phoneGrid = computed(() => ({ gridTemplateColumns: phoneScopes.value.map((_, index) => `minmax(0, ${index ? 1 : 1.5}fr)`).join(' ') }))
const levelOf = (role: ApiRole, paths: string[]) => capital(effectiveLevel(role, paths) ?? 'none')

// The rules of a built-in role are fixed, so it can only be deleted.
const actionsFor = (role: ApiRole): MenuAction[] => [
  ...(BUILTIN_NAMES.includes(role.name) ? [] : [{ key: 'edit', label: 'Edit', icon: Pencil }]),
  { key: 'delete', label: 'Delete', icon: Trash2, danger: true },
]
</script>

<template>
  <section aria-label="Roles">
    <SectionBar name="roles">
      <template v-if="canManage && !editor" #actions>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button size="sm"><Plus class="h-3.5 w-3.5" /> New role <ChevronDown class="h-3.5 w-3.5" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-64">
            <DropdownMenuItem @click="editor = { role: null }"><Users class="h-4 w-4" /> Group role</DropdownMenuItem>
            <DropdownMenuItem @click="editor = { role: null, isPublic: true }">
              <Globe class="h-4 w-4 self-start" /><span>Public role<span class="block type-secondary">Everyone can view, without an account</span></span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
    </SectionBar>
    <div class="surface overflow-hidden">
    <div class="overflow-x-auto">
      <table class="data-table data-table-tall">
        <thead>
          <tr>
            <th class="px-5!">
              <span class="max-sm:hidden">Role</span>
              <span v-if="phoneScopes.length" class="grid gap-x-3 pl-11 sm:hidden" :style="phoneGrid"><span v-for="scope in phoneScopes" :key="scope.label" class="whitespace-nowrap">{{ capital(scope.label) }}</span></span>
            </th>
            <th v-for="scope in scopes" :key="scope.label" class="px-3! max-sm:hidden" :title="scope.paths.join('\n')">
              {{ scope.label.charAt(0).toUpperCase() + scope.label.slice(1) }}
            </th>
            <th v-if="anyCustom" class="max-sm:text-right">Custom</th>
            <th class="num max-sm:hidden">Assigned</th>
            <th v-if="canManage"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="role in shownRoles" :key="role.role_id" >
            <td class="px-5! font-medium text-foreground">
              <span class="flex items-center gap-3">
                <IconTile :icon="role.public ? Globe : IdCard" size="sm" class="max-sm:self-start" />
                <span class="min-w-0 max-sm:flex-1">
                  <span class="flex flex-wrap items-baseline gap-x-2">
                    <span class="inline-block first-letter:uppercase">{{ role.name }}</span>
                    <span v-if="role.public" class="type-secondary font-normal" title="Applies to everyone, including anonymous requests">Public</span>
                    <span v-else-if="canManage && role.name === 'admin'" class="type-secondary font-normal" title="The admin role cannot be changed or deleted.">Protected</span>
                    <span v-else-if="canManage && BUILTIN_NAMES.includes(role.name)" class="type-secondary font-normal" title="You can delete built-in roles. Their rules are fixed.">Built-in</span>
                    <span class="type-secondary font-normal sm:hidden">Assigned: <span class="text-foreground">{{ assigned(role) }}</span></span>
                  </span>
                  <span v-if="wholeScope" class="block font-normal type-secondary sm:hidden">{{ capital(wholeScope.label) }}: <span :class="levelOf(role, wholeScope.paths) === 'None' ? '' : 'text-foreground'">{{ levelOf(role, wholeScope.paths) }}</span></span>
                  <span v-if="phoneScopes.length" class="mt-0.5 grid gap-x-3 font-normal type-secondary sm:hidden" :style="phoneGrid">
                    <span v-for="scope in phoneScopes" :key="scope.label" :class="levelOf(role, scope.paths) === 'None' ? '' : 'text-foreground'">{{ levelOf(role, scope.paths) }}</span>
                  </span>
                </span>
              </span>
            </td>
            <td v-for="scope in scopes" :key="scope.label" class="max-sm:hidden">
              <span
                v-if="effectiveLevel(role, scope.paths)"
                class="inline-block text-foreground first-letter:uppercase"
                :title="effectiveLevel(role, scope.paths) !== cellLevel(role, scope.paths) ? 'Through its group-wide access' : undefined"
              >{{ effectiveLevel(role, scope.paths) }}</span>
              <span v-else class="text-muted-foreground">None</span>
            </td>
            <td v-if="anyCustom" class="max-sm:text-right">
              <button
                v-if="customRules(role).length"
                type="button"
                class="inline-flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-muted"
                :aria-label="`Show the custom rules of ${role.name}`"
                @click="rulesOf = role"
              >
                <span class="inline-block text-foreground first-letter:uppercase">{{ customSummary(role).level }}</span>
                <span class="text-xs text-muted-foreground">{{ customSummary(role).count }} {{ customSummary(role).count === 1 ? 'rule' : 'rules' }}</span>
                <Info class="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              </button>
              <span v-else class="text-muted-foreground">None</span>
            </td>
            <td class="num text-muted-foreground max-sm:hidden">
              {{ assigned(role) }}
            </td>
            <td v-if="canManage" class="px-5! text-right whitespace-nowrap">
              <span v-if="role.name !== 'admin'" class="inline-flex items-center">
                <Spinner v-if="deletingId === role.role_id" label="Deleting the role" class="mr-2" />
                <ActionMenu v-else-if="!saving && deletingId === null" :name="role.name" :groups="[actionsFor(role)]" @pick="(key) => (key === 'edit' ? (editor = { role }) : ((roleError = null), (removeTarget = role)))" />
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <ListPager v-if="sortedRoles.length > 10" v-model:page="rolePage" v-model:page-size="roleSize" :total="sortedRoles.length" class="border-t border-border-subtle" />

    <div v-if="roleError && !removeTarget" class="border-t border-border-subtle px-5 py-2 text-xs text-destructive">{{ roleError }}</div>
    <ConfirmDialog
      :open="removeTarget !== null"
      :title="`Delete the role ${removeTarget?.name ?? ''}`"
      description="Everyone with this role loses its rights and limits."
      confirm-label="Delete"
      :busy="deletingId !== null"
      :error="roleError"
      @update:open="(open: boolean) => { if (!open) removeTarget = null }"
      @confirm="removeTarget && removeRole(removeTarget)"
    />

    <Dialog :open="rulesOf !== null" @update:open="(value: boolean) => { if (!value) rulesOf = null }">
      <DialogContent v-if="rulesOf" class="max-w-2xl">
        <DialogHeader>
          <DialogTitle :icon="IdCard">Custom rules of "{{ rulesOf.name }}"</DialogTitle>
          <DialogDescription class="sr-only">Access rules on parts of this group, beside the broad scopes in the table.</DialogDescription>
        </DialogHeader>
        <ul class="divide-y divide-border-subtle rounded-md border border-border/60 text-xs">
          <li v-for="rule in customRules(rulesOf)" :key="rule.path" class="flex items-start gap-2 px-3 py-2">
            <Badge size="sm" :variant="levelVariant(rule.level)" class="mt-0.5 shrink-0">{{ rule.level }}</Badge>
            <span class="min-w-0">
              <span class="block">{{ rule.label }}</span>
              <span class="block break-all font-mono text-xs text-muted-foreground">{{ rule.path }}</span>
            </span>
          </li>
        </ul>
      </DialogContent>
    </Dialog>

    <div v-if="canManage && editor" class="border-t border-border-subtle">
      <RoleBuilder
        :key="editor.role?.role_id ?? (editor.isPublic ? 'new-public' : 'new')"
        :group="group"
        :role="editor.role"
        :initial-public="editor.isPublic"
        @saved="closeEditor(true)"
        @cancel="closeEditor(true)"
      />
    </div>
    </div>
  </section>
</template>
