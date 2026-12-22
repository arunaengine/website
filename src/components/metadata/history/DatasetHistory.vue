<script setup lang="ts">
// The History tab: kept conflicts, one branch or tag selector and the version list of
// the selection. main is the live metadata; drafts merge into it.
import { computed, ref, watch } from 'vue'
import TabActions from '@/components/data/TabActions.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconButton from '@/components/ui/IconButton.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ListSkeleton from '@/components/ui/ListSkeleton.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Select from '@/components/ui/Select.vue'
import ConfirmAction from './ConfirmAction.vue'
import NameDialog from './NameDialog.vue'
import VersionCompare from './VersionCompare.vue'
import VersionCrate from './VersionCrate.vue'
import VersionMerge from './VersionMerge.vue'
import VersionRow from './VersionRow.vue'
import type { DatasetHistoryState } from '@/composables/useDatasetHistory'
import type { DatasetViewState } from '@/composables/useDatasetView'
import {
  deleteBranch,
  deleteTag,
  discardConflict,
  mergeBranch,
  mergeConflict,
  type DatasetVersion,
  type MergeResult,
  type VersionConflict,
} from '@/lib/api'
import { branchLabel, shortVersion, TAG_PREFIX, VERSION_COLUMNS } from '@/lib/versions'
import { formatDateTime } from '@/lib/utils'
import { ClipboardCheck, Eye, GitCompare, GitMerge, History, MoreHorizontal, Trash2, TriangleAlert, GitFork } from '@lucide/vue'

const props = defineProps<{ history: DatasetHistoryState; state: DatasetViewState }>()
const { branches, tags, conflicts, branch, selected, isDraft, tagName, versions, nextCursor, loadingMore, moreError } = props.history
const { canWrite } = props.state
const documentId = () => props.history.documentId.value

const branchOptions = computed(() => {
  const options = [
    ...(branches.value ?? []).map((entry) => ({ value: entry.name, label: branchLabel(entry.name) })),
    ...tags.value.map((tag) => ({ value: `${TAG_PREFIX}${tag.name}`, label: `Tag ${tag.name}` })),
  ]
  if (!options.some((option) => option.value === branch.value)) {
    options.unshift({ value: branch.value, label: tagName.value === null ? branch.value : `Tag ${tagName.value}` })
  }
  return options
})

// One line on what the last action did, shown while its branch or tag stays selected.
const said = ref<{ tone: 'success' | 'info'; text: string; on: string } | null>(null)
function tell(text: string, on = branch.value, tone: 'success' | 'info' = 'success') {
  said.value = { tone, text, on }
}

// A list longer than one page pages here, also while older pages wait on the node; they load on request.
const page = ref(1)
const pageSize = ref(10)
watch(branch, () => (page.value = 1))
const paged = computed(() => (versions.value?.length ?? 0) > 10)
const pageShown = computed(() => Math.min(page.value, Math.max(1, Math.ceil((versions.value?.length ?? 0) / pageSize.value))))
const rows = computed(() => {
  const list = versions.value ?? []
  return paged.value ? list.slice((pageShown.value - 1) * pageSize.value, pageShown.value * pageSize.value) : list
})

// After a write the list reads again and keeps its page; main also feeds Overview.
async function afterWrite(liveChanged = false) {
  await props.history.refresh()
  if (liveChanged) await props.state.fetchCrate(documentId())
}

const compareOpen = ref(false)
const compareFrom = ref('')
const compareTo = ref('main')
const compareTitle = ref<{ title: string; description: string } | null>(null)
function openCompare(from: string, to: string, title: { title: string; description: string } | null = null) {
  compareFrom.value = from
  compareTo.value = to
  compareTitle.value = title
  compareOpen.value = true
}
// A draft or tag against main, otherwise the newest version against its parent.
function compareBranch() {
  if (tagName.value !== null) openCompare(tagName.value, 'main')
  else openCompare(isDraft.value ? 'main' : selected.value?.head.parents[0] ?? '', branch.value)
}
function openVersion(version: DatasetVersion) {
  const merge = version.parents.length > 1 ? ` A merge of ${version.parents.map(shortVersion).join(' and ')}; the changes are against the first.` : ''
  openCompare(version.parents[0] ?? '', version.version, {
    title: version.message || `Version ${shortVersion(version.version)}`,
    description: `By ${props.history.author(version)}, ${formatDateTime(version.created_at)}.${merge}`,
  })
}

const nameOpen = ref(false)
const nameKind = ref<'branch' | 'tag'>('branch')
const nameSource = ref('main')
function openName(kind: 'branch' | 'tag', source: string) {
  nameKind.value = kind
  nameSource.value = source
  nameOpen.value = true
}
async function created(name: string) {
  if (nameKind.value === 'branch') branch.value = name
  tell(nameKind.value === 'branch' ? `Created the branch ${name}.` : `Created the tag ${name}.`, nameKind.value === 'branch' ? name : branch.value)
  await afterWrite()
}

const crateOpen = ref(false)
const crateVersion = ref('')
function openCrate(version: DatasetVersion) {
  crateVersion.value = version.version
  crateOpen.value = true
}

interface MergePlan {
  title?: string
  intro?: string
  source: string
  target: string
  withMessage?: boolean
  base?: string
  head?: string
  kept?: string
  run?: (message: string | undefined) => Promise<MergeResult>
  discard?: () => void
  readOnly?: string
  /** The target's head when the dialog opened: a merge that answers it changed nothing. */
  was?: string
}
const mergeOpen = ref(false)
const merge = ref<MergePlan | null>(null)
function openMerge(plan: MergePlan) {
  merge.value = plan
  mergeOpen.value = true
}
function mergeDraft() {
  const name = branch.value
  const list = versions.value ?? []
  const oldest = nextCursor.value ? undefined : list[list.length - 1]
  const was = props.history.headOf('main')
  // The merge takes the draft as it was reviewed; a draft that moved since is refused.
  const head = props.history.headOf(name)
  openMerge({
    source: name,
    target: 'main',
    withMessage: true,
    base: oldest ? oldest.parents[0] ?? '' : undefined,
    head,
    was,
    run: (message) => mergeBranch(documentId(), name, { into: 'main', message, expected_source: head }, was, props.history.client()),
  })
}
async function merged(result: MergeResult) {
  const plan = merge.value
  if (!plan) return
  if (result.version === plan.was) {
    tell(`Nothing to merge. ${plan.target} already holds every change of ${plan.source}.`, branch.value, 'info')
    await afterWrite()
    return
  }
  branch.value = plan.target
  const now = plan.target === 'main' ? 'The current version is now' : 'It is now at'
  tell(`Merged ${plan.source} into ${plan.target}. ${now} ${shortVersion(result.version)}.${plan.kept ? '' : ' The draft stays until you delete it.'}`, plan.target)
  await afterWrite(plan.target === 'main')
}
async function drafted(name: string) {
  branch.value = name
  tell(`The draft ${name} holds the kept change. Set the values there with Git, then merge it here. Discard the kept change once the draft is merged.`, name)
  await afterWrite()
}

function keptTitle(conflict: VersionConflict): string {
  return `Change to ${conflict.branch ?? `tag ${conflict.tag}`} by ${props.history.author(conflict.version)}`
}
function review(conflict: VersionConflict) {
  const version = conflict.version
  const who = props.history.author(version)
  const target = conflict.branch
  const tagLine = conflict.tag ? ` It was to move the tag ${conflict.tag} to version ${shortVersion(version.version)}. Tags never move, so it can only be discarded.` : ''
  const was = target ? props.history.headOf(target) : undefined
  openMerge({
    title: keptTitle(conflict),
    intro: `${version.message || 'No message'}, by ${who}, ${formatDateTime(version.created_at)}. It did not apply because another node saved at the same time.${tagLine}`,
    source: `the change by ${who}`,
    target: target ?? `tag ${conflict.tag}`,
    base: target ? version.parents[0] ?? '' : undefined,
    head: target ? version.version : undefined,
    kept: target ? version.version : undefined,
    was,
    run: target && canWrite.value ? () => mergeConflict(documentId(), conflict.id, was, props.history.client()) : undefined,
    discard: canWrite.value ? () => {
      mergeOpen.value = false
      discardKept(conflict)
    } : undefined,
    readOnly: canWrite.value ? undefined : 'Someone who may change this dataset merges or discards it.',
  })
}

interface ConfirmPlan {
  title: string
  description: string
  action: string
  run: () => Promise<unknown>
  done: () => void | Promise<void>
}
const confirmOpen = ref(false)
const confirm = ref<ConfirmPlan | null>(null)
function openConfirm(plan: ConfirmPlan) {
  confirm.value = plan
  confirmOpen.value = true
}
function deleteDraft() {
  const current = selected.value
  if (!current || current.protected) return
  openConfirm({
    title: 'Delete draft',
    description: `Deletes the branch ${current.name}. Its versions stay only where other branches or tags contain them.`,
    action: 'Delete',
    run: () => deleteBranch(documentId(), current.name, current.version, props.history.client()),
    done: async () => {
      branch.value = 'main'
      tell(`Deleted the draft ${current.name}.`, 'main')
      await afterWrite()
    },
  })
}
function removeTag(version: DatasetVersion, name: string) {
  const tag = tags.value.find((entry) => entry.name === name) ?? { name, version: version.version }
  openConfirm({
    title: 'Remove tag',
    description: `Removes the tag ${name}. The version itself stays.`,
    action: 'Remove',
    run: () => deleteTag(documentId(), tag, props.history.client()),
    done: async () => {
      if (tagName.value === name) branch.value = 'main'
      tell(`Removed the tag ${name}.`, tagName.value === name ? 'main' : branch.value)
      await afterWrite()
    },
  })
}
function discardKept(conflict: VersionConflict) {
  const who = props.history.author(conflict.version)
  openConfirm({
    title: 'Discard change',
    description: `Discards the change by ${who} that did not apply. This cannot be undone.`,
    action: 'Discard',
    run: () => discardConflict(documentId(), conflict.id, props.history.client()),
    done: async () => {
      tell(`Discarded the change by ${who}.`)
      await afterWrite()
    },
  })
}
</script>

<template>
  <div class="space-y-6">
    <div aria-live="polite">
      <Notice v-if="said && said.on === branch" :tone="said.tone">{{ said.text }}</Notice>
    </div>

    <section v-if="conflicts.length" class="space-y-3" aria-labelledby="kept-heading">
      <SectionHeading id="kept-heading" :title="conflicts.length === 1 ? '1 unresolved change' : `${conflicts.length} unresolved changes`" :icon="TriangleAlert" />
      <p class="text-sm text-muted-foreground">
        They did not apply because another node saved at the same time.
        {{ canWrite ? 'Review each one to merge or discard it.' : 'Someone who may change this dataset merges or discards them.' }}
      </p>
      <ul class="surface divide-y divide-border-subtle overflow-hidden">
        <li v-for="conflict in conflicts" :key="conflict.id" class="flex items-center gap-3 px-5 py-3.5">
          <IconTile :icon="GitCompare" size="sm" />
          <div class="min-w-0 flex-1">
            <button
              type="button"
              class="max-w-full truncate text-left text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              @click="review(conflict)"
            >
              {{ conflict.version.message || 'No message' }}
            </button>
            <p class="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
              <span>{{ keptTitle(conflict) }}</span>
              <span class="tabular-nums">{{ formatDateTime(conflict.version.created_at) }}</span>
            </p>
          </div>
          <IconButton :label="`${canWrite ? 'Review' : 'View'} ${conflict.version.message || keptTitle(conflict)}`" class="text-muted-foreground" @click="review(conflict)">
            <component :is="canWrite ? ClipboardCheck : Eye" class="h-4 w-4" />
          </IconButton>
          <DropdownMenu v-if="canWrite">
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground" :aria-label="`Actions for ${keptTitle(conflict)}`" :title="`Actions for ${keptTitle(conflict)}`">
                <MoreHorizontal class="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem v-if="conflict.branch" class="cursor-pointer" @select="openCompare(conflict.branch, conflict.version.version)">
                <GitCompare class="h-4 w-4" /> Compare with {{ conflict.branch }}
              </DropdownMenuItem>
              <DropdownMenuItem class="cursor-pointer text-destructive focus:text-destructive" @select="discardKept(conflict)">
                <Trash2 class="h-4 w-4" /> Discard
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </li>
      </ul>
    </section>

    <TabActions>
      <Select v-model="branch" :options="branchOptions" :label="tagName === null ? 'Branch' : undefined" aria-label="Branch or tag" class="h-8 w-52 min-w-0 text-xs max-sm:w-full" />
      <Button v-if="canWrite" variant="outline" size="sm" class="max-sm:flex-1" @click="openName('branch', tagName ?? branch)"><GitFork class="h-4 w-4" /> New branch</Button>
      <Button variant="outline" size="sm" class="max-sm:flex-1" aria-label="Compare versions" title="Compare versions" :disabled="!selected && tagName === null" @click="compareBranch"><GitCompare class="h-4 w-4" /> Compare</Button>
    </TabActions>

    <section class="space-y-3" aria-label="History">

      <div v-if="isDraft && versions" class="flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
        <span class="min-w-0 flex-1">
          {{ versions.length
            ? 'Draft changes apply after merging'
            : 'Already merged' }}
        </span>
        <template v-if="canWrite">
          <Button v-if="versions.length" size="sm" @click="mergeDraft"><GitMerge class="h-3.5 w-3.5" /> Merge into current version</Button>
          <Button variant="ghost" size="sm" class="text-destructive" @click="deleteDraft"><Trash2 class="h-3.5 w-3.5" /> Delete</Button>
        </template>
      </div>
      <p v-else-if="branch === 'aruna'" class="rounded-md border border-border bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
        Automatic metadata snapshots. Read only.
      </p>
      <p v-else-if="tagName !== null" class="rounded-md border border-border bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
        The tag <span class="font-mono">{{ tagName }}</span> names one version. Tags never move.
      </p>

      <ListSkeleton v-if="history.state.value === 'loading'" label="Loading versions" />
      <EmptyState :icon="History" v-else-if="history.state.value === 'missing'" title="No versions" />
      <EmptyState
        v-else-if="history.state.value === 'not-holder'"
        title="History unavailable here"
        description="Another node holds this dataset's history."
      />
      <EmptyState v-else-if="history.state.value === 'forbidden'" title="History access denied" />
      <ErrorPanel
        v-else-if="history.state.value !== 'ready'"
        :message="history.problemMessage.value || 'History unavailable'"
        @retry="history.refresh()"
      />
      <EmptyState v-else-if="!versions?.length" :title="isDraft ? 'No draft changes' : 'No versions'" />
      <template v-else>
        <div class="surface overflow-hidden">
          <p class="type-label grid h-9 items-center gap-x-4 border-b border-border-subtle px-5 max-sm:hidden" :class="VERSION_COLUMNS" aria-hidden="true">
            <span /><span>Date</span><span>Change</span><span>Author</span><span>Version</span><span />
          </p>
          <ol class="divide-y divide-border-subtle">
            <VersionRow
              v-for="version in rows"
              :key="version.version"
              :version="version"
              :author="history.author(version)"
              :current="history.headOf('main') === version.version"
              :can-write="canWrite"
              @open="openVersion(version)"
              @compare="openCompare(version.version, 'main')"
              @crate="openCrate(version)"
              @tag="openName('tag', version.version)"
              @branch="openName('branch', version.version)"
              @untag="(name: string) => removeTag(version, name)"
            />
          </ol>
          <ListPager v-if="paged" v-model:page-size="pageSize" class="border-t border-border-subtle" :page="pageShown" :total="versions.length" :partial="Boolean(nextCursor)" @update:page="(value: number) => (page = value)" />
        </div>
        <div v-if="nextCursor || moreError" class="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" :disabled="loadingMore" @click="history.loadMore()">
            {{ loadingMore ? 'Loading…' : 'Load older versions' }}
          </Button>
          <Notice v-if="moreError" tone="error">{{ moreError }}</Notice>
        </div>
        <p v-if="isDraft && !nextCursor" class="text-xs text-muted-foreground">
          Switch to main for older versions
        </p>
      </template>
    </section>

    <VersionCompare
      v-if="compareOpen"
      v-model:open="compareOpen"
      :history="history"
      :from="compareFrom"
      :to="compareTo"
      :title="compareTitle?.title"
      :description="compareTitle?.description"
    />
    <NameDialog v-if="nameOpen" v-model:open="nameOpen" :history="history" :kind="nameKind" :source="nameSource" @created="created" />
    <VersionCrate v-if="crateOpen" v-model:open="crateOpen" :history="history" :version="crateVersion" />
    <VersionMerge
      v-if="merge"
      v-model:open="mergeOpen"
      :history="history"
      :title="merge.title"
      :intro="merge.intro"
      :source="merge.source"
      :target="merge.target"
      :with-message="merge.withMessage"
      :base="merge.base"
      :head="merge.head"
      :kept="merge.kept"
      :run="merge.run"
      :discard="merge.discard"
      :read-only="merge.readOnly"
      @merged="merged"
      @drafted="drafted"
      @stale="history.refresh()"
    />
    <ConfirmAction
      v-if="confirm"
      v-model:open="confirmOpen"
      :title="confirm.title"
      :description="confirm.description"
      :action="confirm.action"
      :run="confirm.run"
      @done="confirm.done()"
    />
  </div>
</template>
