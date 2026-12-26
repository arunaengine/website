<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, RouterLink, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import AskAiButton from '@/components/assistant/AskAiButton.vue'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import DiscardDraftConfirm from '@/components/ui/DiscardDraftConfirm.vue'
import CreateGroupDialog from '@/components/groups/CreateGroupDialog.vue'
import ImportCrateDialog from '@/components/metadata/ImportCrateDialog.vue'
import DatasetLocationDialog from '@/components/metadata/editor/DatasetLocationDialog.vue'
import EntityBrowser from '@/components/metadata/editor/EntityBrowser.vue'
import EntityEditor from '@/components/metadata/editor/EntityEditor.vue'
import IssueDrawer from '@/components/metadata/editor/IssueDrawer.vue'
import JsonLdPane from '@/components/metadata/editor/JsonLdPane.vue'
import JsonLdConfirm from '@/components/metadata/editor/JsonLdConfirm.vue'
import NodeCheckPanel from '@/components/metadata/editor/NodeCheckPanel.vue'
import PidWithdraw from '@/components/metadata/PidWithdraw.vue'
import { profileReferenceIri, useAruna } from '@/composables/useAruna'
import { useGroupSelection } from '@/composables/useGroupSelection'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { usePathPrefixes } from '@/composables/usePathPrefixes'
import { usePathTaken } from '@/composables/usePathTaken'
import { useProfilePreview } from '@/composables/useProfilePreview'
import { getGroup } from '@/composables/aruna/groups'
import { grantPublicRead } from '@/composables/usePublicRead'
import { isGroupAdmin } from '@/lib/groupAdmin'
import { useDeviceStatus } from '@/composables/useDeviceStatus'
import { provideEditorBridge } from '@/composables/useAssistantEditor'
import {
  fieldsOf,
  type AppliedProfile,
  type DatasetLocation,
  type Failure,
  type ProfileDetails,
} from '@/lib/assistant/editorTools'
import { isDesktop } from '@/lib/desktop'
import { previewDeviceDraft, requireDevice } from '@/lib/deviceApi'
import { ApiError, apiErrorMessage, type RestrictedFile } from '@/lib/api'
import { errorMessage, truncateMiddle } from '@/lib/utils'
import { slugify } from '@/lib/profiles/emit'
import { isAssignableProfile } from '@/lib/profiles/assignable'
import { loadVocabIndex, type VocabIndex } from '@/lib/profiles/vocabulary'
import { collectIssues, leftOutText, rejectionIssues, type WriteIssue } from '@/lib/crate/issues'
import type { MetadataProfile } from '@/data/types'
import { joinPath, splitPath } from '@/lib/crate/paths'
import { chosenStorage, groupStorage } from '@/lib/crate/dataIdentity'
import { applyProfile, clearProfile, defineTerms, profileExpectation, seedNewEntities, unseedProfile } from '@/lib/crate/profileSeed'
import {
  alignValueKinds,
  entityName,
  findEntity,
  fromRoCrate,
  isDataType,
  isRunRecord,
  liveIssues,
  newDraft,
  partIds,
  profileShape,
  rootEntity,
  rootId,
  toRoCrate,
  typeLabel,
  type CrateDraft,
  type LiveIssue,
  type ProfileExpectation,
} from '@/lib/crate/editor'
import { addFilePart } from '@/lib/crate/references'
import { looksLikePart } from '@/lib/linkedPart'
import { Braces, ChartNetwork, Ellipsis, Import, PenLine, Plus, Save, Workflow, X } from '@lucide/vue'

// The graph carries Vue Flow and dagre; only the Graph tab pays for them.
const CrateGraph = defineAsyncComponent(() => import('@/components/metadata/CrateGraph.vue'))

const route = useRoute()
const router = useRouter()
const {
  groups,
  profiles,
  currentUser,
  createMetadata,
  getMetadataItem,
  fetchRevisedCrate,
  loadProfileCrate,
  refreshProfiles,
  replaceMetadataRoCrate,
  saving,
  apiBaseUrl,
  authToken,
} = useAruna()

const mode = computed<'create' | 'edit'>(() => (route.name === 'dataset-edit' ? 'edit' : 'create'))
const documentId = computed(() => String(route.params.id ?? ''))

const draft = ref<CrateDraft>(newDraft())
const vocab = shallowRef<VocabIndex | null>(null)
const selected = ref(rootId(draft.value))
const tab = ref<'editor' | 'graph' | 'json'>('editor')
const loading = ref(false)
const loadError = ref<string | null>(null)
const importOpen = ref(false)
const locationOpen = ref(false)
const createGroupOpen = ref(false)
const profileId = ref('')
const preferredProfileInitialized = ref(false)
// The picked profile whose rules had not arrived yet, so it can seed once they do.
const pendingSeed = ref('')
const profileRulesLoading = ref(false)
const profileRulesError = ref<string | null>(null)
const submitError = ref<string | null>(null)
const STALE_SAVE = 'Conflict. Nothing saved. Reload the latest version.'
const SAVING_DRAFT = 'The draft is being saved. Try again once the save is done.'
const UNCERTAIN_SAVE = 'A newer version exists, which may be your earlier save. Reload to check.'
// Stays until a load gives the draft a new base; editing cannot repair it.
const staleSave = ref<'conflict' | 'uncertain' | null>(null)
const saveUncertain = ref(false)
const saveIssues = ref<WriteIssue[]>([])
const submitting = ref(false)
// The write itself runs: the draft is locked, so no edit lands after what was sent.
const writing = ref(false)
const versionMessage = ref('')
// What Aruna did not keep of the saved draft; the page stays until somebody has read it.
const leftOut = ref('')
const leftOutNotice = ref<HTMLElement | null>(null)

// The assistant opens with a question about a new dataset; on a phone the header menu asks it.
const ASSISTANT = { prompt: 'Help me describe this dataset.', subject: 'the dataset draft new' }

// Unsaved work: the baseline is the draft as the page settled it, so a form
// nobody edited leaves without a question.
function snapshot(): string {
  return JSON.stringify(draft.value)
}
const baseline = ref(snapshot())
const edited = computed(() => baseline.value !== snapshot())
const dirty = computed(() => edited.value || Boolean(versionMessage.value.trim()))
function markSettled() {
  baseline.value = snapshot()
}
// A change the page makes itself moves the baseline; a draft the user already
// changed keeps its unsaved work.
function keepSettled(change: () => void, own = true) {
  const clean = !edited.value
  change()
  if (own && clean) markSettled()
}

onMounted(() => void loadVocabIndex().then((index) => (vocab.value = index)))
// A profile published elsewhere since the catalog loaded is offered right away.
onMounted(() => void refreshProfiles())

const rootName = computed(() => entityName(rootEntity(draft.value)))
const title = computed(() => rootName.value || (mode.value === 'edit' ? 'Edit dataset' : 'New dataset'))
// A run record keeps the icon of its own page.
const ofRun = computed(() => mode.value === 'edit' && isRunRecord(draft.value))
const groupOptions = computed(() => groups.value.map((group) => ({ value: group.id, label: group.name })))
const groupName = computed(() => groups.value.find((group) => group.id === draft.value.groupId)?.name ?? '')
// A viewer of the dataset's group may open the editor by its address but saves nothing there.
const writableGroups = useWorkflowGroups()
const readOnly = computed(() => writableGroups.groups.value.some((group) => group.group_id === draft.value.groupId) && !writableGroups.canWrite(draft.value.groupId))
const visibilityText = computed(() =>
  draft.value.visibility === 'public' ? 'Public' : 'Group only')
const selectableProfiles = computed(() =>
  profiles.value.filter((profile) => isAssignableProfile(profile, draft.value.groupId)))
// A path name is unique only in its group, so a stored profile goes by its document id here.
const profileKey = (profile?: MetadataProfile) => profile?.documentId ?? profile?.id ?? ''
const profileOptions = computed(() =>
  selectableProfiles.value.map((profile) => ({ value: profileKey(profile), label: profile.name })))
const selectedProfile = computed(() => profiles.value.find((candidate) => profileKey(candidate) === profileId.value))
const expectation = computed(() => (selectedProfile.value ? profileExpectation(selectedProfile.value) : null))
// The contextual types the profile describes, offered first when adding an entity.
const profileTypes = computed(() => (selectedProfile.value?.entityRules ?? [])
  .filter((rule) => !isDataType(rule.type))
  .map((rule) => ({ type: rule.type, label: rule.label, description: rule.description })))

const groupId = computed({
  get: () => draft.value.groupId ?? '',
  set: (value: string) => {
    // The first group the portal offers is the page's own; a switch is the user's.
    keepSettled(() => {
      draft.value = { ...draft.value, groupId: value }
    }, !draft.value.groupId)
  },
})
useGroupSelection(groupId)
const prefixes = usePathPrefixes(computed(() => draft.value.groupId))

// A new dataset lands at <folder>/<slug>: the folder follows the group's
// offer and the slug follows the name until the location dialog sets them.
const folder = ref<string | null>(null)
const slug = ref<string | null>(null)
const location = computed(() => (mode.value === 'create'
  ? { prefix: folder.value ?? prefixes.preselected.value, slug: slug.value ?? slugify(rootName.value.replace(/\//g, '-')) }
  : splitPath(draft.value.path ?? '')))
watch(location, ({ prefix, slug: name }) => {
  if (mode.value !== 'create') return
  // The offered folder and the slug the name derives are the page's own; a
  // location the user picked is unsaved work.
  keepSettled(() => {
    draft.value = { ...draft.value, path: name ? joinPath(prefix, name) : '' }
  }, folder.value === null && slug.value === null)
}, { immediate: true })
// Where files pushed with Git go, prefilled with the group's default; empty
// until that is known, and nothing is sent while it stays unchanged.
const storage = ref({ bucket: '', prefix: '' })
const groupLocation = ref<{ bucket: string; prefix: string } | null>(null)
let groupLocationRead = 0
watch(() => draft.value.groupId, async (groupId) => {
  const current = ++groupLocationRead
  folder.value = null
  storage.value = { bucket: '', prefix: '' }
  groupLocation.value = null
  if (!groupId || mode.value !== 'create') return
  try {
    const detail = await getGroup(groupId)
    if (current !== groupLocationRead) return
    groupLocation.value = groupStorage(groupId, detail.dataset_location)
    if (!storage.value.bucket) storage.value = { ...groupLocation.value }
  } catch {
    // Unknown: the node applies the group default when nothing is sent.
  }
}, { immediate: true })

// Only a new dataset can still collide; a stored one owns its path.
const { taken: pathTaken, checking: pathChecking, recheck: recheckPath } = usePathTaken(
  computed(() => draft.value.groupId),
  computed(() => (mode.value === 'create' ? draft.value.path ?? '' : '')),
  prefixes.documentPaths,
)
const locationPath = computed(() => joinPath(location.value.prefix, location.value.slug || '…'))

let loadGeneration = 0
let imports = 0
let loadedRevision: string | null = null
// The dataset this draft was created as; when the move to it failed, the next try only moves.
let createdId = ''
async function load() {
  const generation = ++loadGeneration
  createdId = ''
  versionMessage.value = ''
  leftOut.value = ''
  const id = documentId.value
  if (mode.value !== 'edit' || !id) {
    draft.value = newDraft({ groupId: draft.value.groupId })
    selected.value = rootId(draft.value)
    profileId.value = ''
    pendingSeed.value = ''
    preferredProfileInitialized.value = false
    folder.value = null
    slug.value = null
    tab.value = 'editor'
    loading.value = false
    loadError.value = null
    submitError.value = null
    staleSave.value = null
    saveUncertain.value = false
    saveIssues.value = []
    markSettled()
    return
  }
  loading.value = true
  loadError.value = null
  try {
    // The revision comes with the crate, so both describe the same state.
    const [summary, { rocrate: crate, revision }] = await Promise.all([
      getMetadataItem(id),
      fetchRevisedCrate(id),
    ])
    if (generation !== loadGeneration || mode.value !== 'edit' || documentId.value !== id) return
    loadedRevision = revision ?? null
    staleSave.value = null
    saveUncertain.value = false
    draft.value = {
      ...fromRoCrate(crate, {
        groupId: summary.group_id,
        path: summary.document_path,
        visibility: summary.public ? 'public' : 'group',
      }),
      documentId: summary.document_id,
    }
    selected.value = rootId(draft.value)
    pendingSeed.value = ''
    profileId.value = declaredProfile()
    draft.value = alignValueKinds(draft.value, vocab.value, expectation.value)
    markSettled()
  } catch (error) {
    if (generation === loadGeneration && mode.value === 'edit' && documentId.value === id) {
      loadError.value = errorMessage(error)
    }
  } finally {
    if (generation === loadGeneration) loading.value = false
  }
}
watch([mode, documentId], () => void load(), { immediate: true })

function declaredIris(): Set<string> {
  return new Set((rootEntity(draft.value)?.properties.conformsTo ?? []).map((value) => value.value))
}

// Every IRI a crate may name a profile by: the reference form the node
// resolves, the profile URI and the legacy graph IRI.
function profileIris(profile: MetadataProfile): string[] {
  const iris = [profileReferenceIri(profile), profile.profileUri, profile.graphIri]
  return iris.filter((iri): iri is string => Boolean(iri))
}

function declaredIriOf(profile?: MetadataProfile): string | undefined {
  if (!profile) return undefined
  const declared = declaredIris()
  return profileIris(profile).find((iri) => declared.has(iri))
}

function declaredProfile(): string {
  return profileKey(profiles.value.find((profile) => declaredIriOf(profile)))
}

// The picker follows what the root declares, so an import, a hand-edited
// conformsTo row or a profile list that resolves late cannot leave it stale.
function syncProfileId() {
  if (declaredIriOf(selectedProfile.value)) return
  profileId.value = declaredProfile()
}
watch([profiles, () => rootEntity(draft.value)?.properties.conformsTo], syncProfileId)

const crate = computed(() => toRoCrate(draft.value))
// A taken path blocks the save, so it belongs on the name that derives it, not
// only in the header line.
const issues = computed<LiveIssue[]>(() => {
  const live = liveIssues(draft.value, vocab.value, expectation.value)
  if (!pathTaken.value) return live
  return [...live, {
    key: 'path:taken',
    severity: 'error',
    message: `Dataset exists at ${locationPath.value}. Rename or move your draft.`,
    entityId: rootId(draft.value),
    property: 'name',
  }]
})

const desktop = isDesktop()
const deviceStatus = desktop ? useDeviceStatus() : null
const preview = useProfilePreview({
  client: () => ({ baseUrl: apiBaseUrl.value, token: authToken.value ?? undefined }),
  groupId: () => draft.value.groupId,
  isPublic: () => draft.value.visibility === 'public',
  profiled: () => Boolean(profileId.value),
  ...(desktop
    ? {
        request: (rocrate: unknown, signal: AbortSignal) =>
          previewDeviceDraft(rocrate, requireDevice(deviceStatus?.deviceClient.value, 'draft validation'), signal, draft.value.groupId, draft.value.visibility === 'public'),
      }
    : {}),
})

// What the node refused, from the last preview and the last write attempt.
const writeIssues = computed(() => [...rejectionIssues(preview.rejection.value), ...saveIssues.value])
const nodeIssues = computed(() => collectIssues(preview.result.value, writeIssues.value, draft.value))
const blockers = computed(() => issues.value.filter((issue) => issue.severity === 'error'))

// Each click opens the next open issue in entity order and scrolls to its message.
let issueIndex = -1
async function nextIssue() {
  const order = new Map(draft.value.entities.map((entity, index) => [entity.id, index]))
  const list = [...issues.value].sort((a, b) => (order.get(a.entityId) ?? 0) - (order.get(b.entityId) ?? 0))
  if (!list.length) return
  issueIndex = (issueIndex + 1) % list.length
  await openIssue(list[issueIndex].entityId, list[issueIndex].key)
}
// Goes to the field an issue names, or to its message where the field has none, and puts the cursor there.
async function openIssue(entityId: string, key?: string) {
  open(entityId)
  await nextTick()
  if (typeof document === 'undefined' || !key) return
  const property = issues.value.find((issue) => issue.key === key)?.property
  const row = document.querySelector(`[data-issue="${CSS.escape(key)}"]`) ?? (property ? document.querySelector(`[data-field="${CSS.escape(property)}"]`) : null)
  row?.closest('details')?.setAttribute('open', '')
  row?.scrollIntoView({ block: 'center' })
  const field = (row?.closest('[data-field]') ?? row)?.querySelector<HTMLElement>('input, textarea, [role="combobox"], button')
  field?.focus({ preventScroll: true })
}
const violations = computed(() => nodeIssues.value.filter((issue) => issue.severity === 'violation'))

// A profiled draft is only saved once the node could check it.
const checkFailed = computed(() => Boolean(profileId.value)
  && (Boolean(preview.error.value) || preview.unavailable.value))

// Nothing invalid is offered to the node: what the editor found, what the node
// last refused and a check still in flight all hold the save back.
const canSave = computed(() => Boolean(draft.value.groupId && draft.value.path) && !pathChecking.value
  && !blockers.value.length && !violations.value.length && !preview.running.value && !checkFailed.value)
// What the save waits for that neither the count of open fields nor the node's verdict says.
const saveHint = computed(() => {
  if (canSave.value || blockers.value.length) return null
  if (!draft.value.groupId) return 'Choose a group'
  // The location follows the name until someone chooses another one.
  if (!draft.value.path) return rootName.value.trim() ? 'Choose a location for this dataset' : 'Name required'
  if (pathChecking.value) return 'Checking the path'
  return checkFailed.value ? 'Saving needs validation' : null
})

// The bar says the node's verdict in a word and its opened list in full, both from the same facts.
const nodeCheck = computed(() => ({
  draft: draft.value,
  rocrate: crate.value,
  profileName: selectedProfile.value?.name,
  profileLoading: profileRulesLoading.value,
  profileError: profileRulesError.value,
  previewResult: preview.result.value,
  previewRunning: preview.running.value,
  previewWaiting: preview.waiting.value,
  previewError: preview.error.value,
  previewUnavailable: preview.unavailable.value,
  writeIssues: writeIssues.value,
}))

// Every edit and every profile change re-checks the draft with the node, and
// drops what the last refused write said about a draft that no longer exists.
// A draft the editor itself still refuses is not worth the node's time; the
// explicit Validate action runs it anyway.
watch([crate, profileId], () => {
  saveIssues.value = []
  submitError.value = null
  if (!blockers.value.length) preview.preview(crate.value)
  // The last verdict spoke about another draft; it must not stand in for one
  // the node has not seen.
  else preview.reset()
})

// A crate may carry a number as text or the other way round; the rules that
// apply, and the vocabulary once loaded, decide which the node should see.
watch([expectation, vocab], ([rules, index]) => {
  keepSettled(() => {
    const aligned = alignValueKinds(draft.value, index, rules)
    if (aligned !== draft.value) draft.value = aligned
  })
})

// What the assistant may do to the open draft while this view is mounted. It
// never saves: the check below is the same one the Save button runs first.
provideEditorBridge({
  draft: () => draft.value,
  update,
  replaced: () => loadGeneration + imports,
  summary: () => ({
    profileId: assistantId(selectedProfile.value),
    rootName: rootName.value,
    entityCount: draft.value.entities.length,
    partCount: partIds(draft.value).size,
    types: [...new Set(draft.value.entities.flatMap((entity) => entity.types.map(typeLabel)))],
    groupId: draft.value.groupId ?? '',
    path: draft.value.path ?? '',
    visibility: draft.value.visibility,
  }),
  profiles: () => profiles.value.map((profile) => ({
    id: assistantId(profile),
    document_id: profile.documentId ?? '',
    name: profile.name,
    assignable: isAssignableProfile(profile, draft.value.groupId),
  })),
  rules: entityRules,
  applyProfile: applyForAssistant,
  readProfile: readForAssistant,
  setLocation: locateForAssistant,
  advisory: () => ({ vocab: vocab.value, expectation: expectation.value }),
  validate: async () => {
    await preview.verify(crate.value)
    return preview.result.value
  },
})

// The assistant reads the path name, and the document id where two profiles share that name.
function assistantId(profile?: MetadataProfile): string {
  const shared = profiles.value.filter((other) => other.id === profile?.id).length > 1
  return shared ? profileKey(profile) : profile?.id ?? ''
}

function entityRules(entityId: string, types?: string[]) {
  const entity = findEntity(draft.value, entityId) ?? { id: entityId, types: types ?? [], properties: {} }
  const shape = profileShape(draft.value, entity, expectation.value)
  return shape ? [...shape.required, ...shape.recommended, ...shape.optional] : []
}

// The assistant's pick answers once the rules are loaded and seeded, so its next
// read already sees the rows the profile asks for.
async function applyForAssistant(id: string): Promise<AppliedProfile | Failure> {
  if (closed) return { error: CLOSED_EDITOR }
  if (writing.value) return { error: SAVING_DRAFT }
  const before = new Set(Object.keys(rootEntity(draft.value)?.properties ?? {}))
  pickProfile(profileKey(profiles.value.find((candidate) => assistantId(candidate) === id)))
  const profile = selectedProfile.value
  if (!profile) return { profile_id: '', seeded_root_fields: [], rules: [] }
  let error: string | undefined
  if (profile.documentId && pendingSeed.value === profile.documentId) {
    await loadProfileRules(profile.documentId, true)
    if (closed) return { error: CLOSED_EDITOR }
    if (writing.value) return { error: SAVING_DRAFT }
    if (profileId.value !== profile.documentId) {
      return { profile_id: profileId.value, seeded_root_fields: [], rules: [], error: 'Another profile was declared while this one loaded.' }
    }
    error = profileRulesError.value ?? undefined
    seedPending()
  }
  const root = rootEntity(draft.value)
  return {
    profile_id: assistantId(profile),
    ...(profile.documentId ? { document_id: profile.documentId } : {}),
    name: profile.name,
    seeded_root_fields: Object.keys(root?.properties ?? {}).filter((property) => !before.has(property)),
    rules: root ? fieldsOf(root, entityRules(root.id)) : [],
    ...(error ? { error } : {}),
  }
}

async function readForAssistant(reference?: string): Promise<ProfileDetails | Failure> {
  const wanted = reference?.trim() || profileId.value
  const find = () => profiles.value.find((profile) => profile.id === wanted || profile.documentId === wanted)
  const found = find()
  if (!found) return { error: wanted ? 'No such profile in this realm.' : 'The draft declares no profile.' }
  let error: string | undefined
  if (found.documentId) {
    const options = { force: true, ...(found.groupId ? { groupId: found.groupId } : {}) }
    await loadProfileCrate(found.documentId, options).catch(() => {
      error = 'Profile rules unavailable'
    })
  }
  const profile = find() ?? found
  return {
    id: assistantId(profile),
    document_id: profile.documentId ?? '',
    name: profile.name,
    description: profile.description,
    conforms_to_iri: profileReferenceIri(profile) ?? '',
    assignable: isAssignableProfile(profile, draft.value.groupId),
    entity_rules: profile.entityRules,
    dataset_property_rules: profile.propertyRules,
    mode: profile.mode ?? null,
    ...(error ? { error } : {}),
  }
}

// The same change the Location dialog makes; a stored dataset keeps its group and path.
const CLOSED_EDITOR = 'The dataset editor was closed. Open the dataset again before editing.'
let closed = false
async function locateForAssistant(input: DatasetLocation): Promise<DatasetLocation | Failure> {
  if (closed) return { error: CLOSED_EDITOR }
  if (writing.value) return { error: SAVING_DRAFT }
  const wantedGroup = input.group_id?.trim() ?? ''
  const wantedPath = input.path?.trim() ?? ''
  const moves = (wantedGroup && wantedGroup !== draft.value.groupId) || (wantedPath && wantedPath !== draft.value.path)
  if (mode.value === 'edit' && moves) return { error: 'Group and path fixed after saving' }
  if (wantedGroup && !groups.value.some((group) => group.id === wantedGroup)) {
    return { error: `The group ${JSON.stringify(wantedGroup)} is not one of the groups you can use.` }
  }
  if (wantedGroup && wantedGroup !== draft.value.groupId) {
    update({ ...draft.value, groupId: wantedGroup })
    // The group switch resets the folder, so the path lands after it.
    await nextTick()
  }
  if (wantedPath && mode.value === 'create') {
    const parts = splitPath(wantedPath)
    const name = slugify(parts.slug)
    if (!name) return { error: 'The path needs a name after its last slash.' }
    folder.value = parts.prefix
    slug.value = name
  }
  if (input.visibility) update({ ...draft.value, visibility: input.visibility })
  await nextTick()
  return { group_id: draft.value.groupId ?? '', path: draft.value.path ?? '', visibility: draft.value.visibility }
}

// An entity created while a profile is picked starts with the rows its shape asks for.
function update(next: CrateDraft): Failure | undefined {
  if (closed) return { error: CLOSED_EDITOR }
  if (writing.value) return { error: SAVING_DRAFT }
  const profile = selectedProfile.value
  draft.value = profile ? defineTerms(seedNewEntities(draft.value, next, profile), profile, draft.value) : next
  if (!findEntity(next, selected.value)) selected.value = rootId(next)
}

function open(entityId: string) {
  selected.value = entityId
  void switchTab('editor')
}

// Edited JSON-LD is never dropped or applied silently: leaving it asks first.
const jsonPane = ref<{ apply: () => boolean } | null>(null)
const jsonChanged = ref(false)
const jsonAsking = ref(false)
let jsonAnswer: ((go: boolean) => void) | null = null

/** True once nothing unapplied is left behind; false when the user stays. */
function settleJson(): Promise<boolean> {
  if (tab.value !== 'json' || !jsonChanged.value) return Promise.resolve(true)
  jsonAnswer?.(false)
  return new Promise<boolean>((resolve) => {
    jsonAnswer = resolve
    jsonAsking.value = true
  })
}

function answerJson(choice: 'apply' | 'discard' | 'cancel') {
  jsonAsking.value = false
  const go = choice === 'discard' || (choice === 'apply' && Boolean(jsonPane.value?.apply()))
  if (go) jsonChanged.value = false
  jsonAnswer?.(go)
  jsonAnswer = null
}

async function switchTab(next: 'editor' | 'graph' | 'json') {
  if (next === tab.value || !(await settleJson())) return
  tab.value = next
}

function imported(next: CrateDraft) {
  imports += 1
  draft.value = { ...next, groupId: draft.value.groupId, path: draft.value.path, visibility: draft.value.visibility }
  selected.value = rootId(draft.value)
  preview.reset()
  syncProfileId()
  // The node only reads a reference-form tag; a plain string or a legacy IRI
  // leaves the crate unprofiled, so the import declares the recognized profile
  // exactly as a pick does.
  const profile = selectedProfile.value
  const declared = declaredIriOf(profile)
  if (profile && declared) {
    preferredProfileInitialized.value = true
    draft.value = applyProfile(draft.value, profile, profileReferenceIri(profile), declared)
    pendingSeed.value = hasRules(expectation.value) ? '' : profileId.value
  }
  draft.value = alignValueKinds(draft.value, vocab.value, expectation.value)
}

// Edited JSON-LD replaces the draft as an import does, keeping the stored dataset it belongs to.
function applyJson(next: unknown) {
  if (writing.value) return
  imported({ ...fromRoCrate(next), documentId: draft.value.documentId })
  jsonChanged.value = false
  tab.value = 'editor'
}

function hasRules(rules: ProfileExpectation | null): boolean {
  if (!rules) return false
  const shapes = [rules.root, ...Object.values(rules.shapes)]
  return shapes.some((shape) => shape.required.length || shape.recommended.length || shape.optional.length)
    || Boolean(rules.types.length || rules.contents.length)
}

function pickProfile(id: string) {
  if (writing.value) return
  preferredProfileInitialized.value = true
  // Findings belong to the profile that produced them, so the change drops them.
  preview.reset()
  saveIssues.value = []
  submitError.value = null
  const previous = selectedProfile.value
  const previousIri = declaredIriOf(previous) ?? profileReferenceIri(previous)
  profileId.value = id
  const profile = selectedProfile.value
  // The rows the left profile seeded and nobody filled leave with it.
  const kept = previous && profileKey(previous) !== id ? unseedProfile(draft.value, previous) : draft.value
  draft.value = profile
    ? applyProfile(kept, profile, profileReferenceIri(profile), previousIri)
    : clearProfile(kept, previousIri)
  pendingSeed.value = profile && !hasRules(expectation.value) ? id : ''
}

// A public profile keeps its shapes outside the catalog summary, so its rules
// exist only after its own crate is fetched and lifted.
let rulesGeneration = 0
function loadProfileRules(id: string, force = false): Promise<void> {
  const generation = ++rulesGeneration
  profileRulesError.value = null
  profileRulesLoading.value = true
  // A group profile's artifacts are read with a session of its own group.
  const groupId = profiles.value.find((profile) => profile.documentId === id)?.groupId
  const options = { ...(force ? { force: true } : {}), ...(groupId ? { groupId } : {}) }
  return (Object.keys(options).length ? loadProfileCrate(id, options) : loadProfileCrate(id))
    .then(() => undefined)
    .catch(() => {
      if (generation === rulesGeneration) profileRulesError.value = 'The rules of this profile could not be loaded.'
    })
    .finally(() => {
      if (generation === rulesGeneration) profileRulesLoading.value = false
    })
}
function retryProfileRules() {
  const id = selectedProfile.value?.documentId
  if (id) void loadProfileRules(id, true)
}
watch(() => selectedProfile.value?.documentId, (id) => {
  if (!id) {
    rulesGeneration += 1
    profileRulesLoading.value = false
    profileRulesError.value = null
    return
  }
  void loadProfileRules(id, true)
}, { immediate: true })

// Seeding runs at the pick, when a public profile still has no rules; the
// first expectation that carries them seeds the form once more.
function seedPending() {
  if (writing.value) return
  const profile = selectedProfile.value
  if (!profile || profileId.value !== pendingSeed.value || !hasRules(expectation.value)) return
  pendingSeed.value = ''
  const iri = profileReferenceIri(profile)
  keepSettled(() => {
    draft.value = applyProfile(draft.value, profile, iri, iri)
  })
}
watch(expectation, seedPending)

// A profile the newly chosen group may not use cannot stay declared.
watch(() => draft.value.groupId, () => {
  if (profileId.value && !selectableProfiles.value.some((profile) => profileKey(profile) === profileId.value)) pickProfile('')
})

watch([mode, currentUser, selectableProfiles], ([currentMode, user, available]) => {
  if (currentMode !== 'create') {
    preferredProfileInitialized.value = false
    return
  }
  if (preferredProfileInitialized.value || !user) return
  const preferred = user.preferredProfileId
  if (!preferred) {
    preferredProfileInitialized.value = true
    return
  }
  const match = available.find((profile) => profile.id === preferred)
  if (match) keepSettled(() => pickProfile(profileKey(match)))
}, { immediate: true })

// A create link may name the profile to start from; a pick already made wins.
watch([() => String(route.query?.profile ?? ''), selectableProfiles], ([wanted, available]) => {
  if (mode.value !== 'create' || !wanted || profileId.value) return
  const match = available.find((profile) => profile.documentId === wanted || profile.id === wanted)
  if (match) keepSettled(() => pickProfile(profileKey(match)))
}, { immediate: true })

// A create link may name a bucket root or folder that the new dataset starts with as a linked part.
watch(() => String(route.query?.part ?? ''), (part) => {
  if (mode.value !== 'create' || !looksLikePart(part) || findEntity(draft.value, part)) return
  const name = String(route.query?.partName ?? '') || part
  draft.value = addFilePart(draft.value, { id: part, name, type: 'Dataset' })
}, { immediate: true })

// Leaving the editor or switching to another dataset (Discard, a nav click,
// the browser back button) with unsaved work asks first; the view's own
// navigation after a save or a confirmed discard leaves silently.
const confirmDiscardOpen = ref(false)
const allowLeave = ref(false)
let leave: ((allowed: boolean) => void) | null = null

async function askBeforeLeaving(): Promise<boolean> {
  if (!allowLeave.value && !(await settleJson())) return false
  return new Promise<boolean>((resolve) => {
    if (allowLeave.value || !dirty.value) {
      resolve(true)
      return
    }
    leave = resolve
    confirmDiscardOpen.value = true
  })
}

onBeforeRouteLeave(askBeforeLeaving)
onBeforeRouteUpdate(askBeforeLeaving)

// A push that was aborted or failed keeps the draft here, so the guard must
// ask again the next time instead of staying open.
async function leaveTo(target: RouteLocationRaw): Promise<void> {
  allowLeave.value = true
  try {
    if (await router.push(target)) allowLeave.value = false
  } catch {
    allowLeave.value = false
  }
}

function leaveEditor() {
  void leaveTo(mode.value === 'edit'
    ? { name: 'dataset', params: { id: documentId.value } }
    : { name: 'datasets' })
}

function discard() {
  if (dirty.value) confirmDiscardOpen.value = true
  else leaveEditor()
}

function keepDraft() {
  confirmDiscardOpen.value = false
  leave?.(false)
  leave = null
}

function discardDraft() {
  confirmDiscardOpen.value = false
  if (!leave) {
    leaveEditor()
    return
  }
  leave(true)
  leave = null
}

// A reload or a closed tab would drop the draft just as silently.
function warnUnload(event: BeforeUnloadEvent) {
  if (dirty.value || (tab.value === 'json' && jsonChanged.value)) event.preventDefault()
}
onMounted(() => {
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', warnUnload)
})
onUnmounted(() => {
  closed = true
  if (typeof window !== 'undefined') window.removeEventListener('beforeunload', warnUnload)
})

// Files a public dataset would list without everyone being able to read them.
const restrictedFiles = ref<RestrictedFile[]>([])
const publicUnchecked = ref(false)
const canGrantPublic = ref(false)
const grantBusy = ref(false)
const grantError = ref<string | null>(null)
const grantUnresolved = ref<RestrictedFile[]>([])
// Save sits in the bottom bar, so the warning it raises above is brought into view.
const publicWarning = ref<HTMLElement | null>(null)
watch([restrictedFiles, publicUnchecked], async ([files, unchecked]) => {
  if (!files.length && !unchecked) return
  await nextTick()
  publicWarning.value?.scrollIntoView?.({ block: 'center' })
})
const owningGroups = computed(() => [...new Set(restrictedFiles.value.flatMap((file) => file.group_id ? [file.group_id] : []))])
let publicationGeneration = 0
watch([crate, () => draft.value.visibility, () => draft.value.groupId, () => draft.value.path, apiBaseUrl, authToken], () => {
  publicationGeneration += 1
  restrictedFiles.value = []
  publicUnchecked.value = false
  grantUnresolved.value = []
  canGrantPublic.value = false
  grantError.value = null
})

function fileLabel(file: RestrictedFile): string {
  return file.bucket && file.key ? `${file.bucket}/${file.key}` : file.entity_id
}

// Only a group administrator may add the public role; anyone else is pointed
// at the group's roles.
async function checkGrantAccess() {
  const userId = currentUser.value?.id
  const generation = publicationGeneration
  const groupIds = owningGroups.value
  canGrantPublic.value = false
  if (!userId) return
  const allowed = await Promise.all(groupIds.map(async (groupId) => {
    try { return isGroupAdmin(await getGroup(groupId), userId) } catch { return false }
  }))
  if (generation === publicationGeneration && userId === currentUser.value?.id) canGrantPublic.value = allowed.some(Boolean)
}

async function makePublic() {
  const userId = currentUser.value?.id
  const generation = publicationGeneration
  if (!userId || grantBusy.value) return
  grantBusy.value = true
  grantError.value = null
  try {
    if (!await preview.verify(crate.value) || generation !== publicationGeneration) return
    if (!preview.result.value) {
      grantError.value = 'File access could not be checked. Try again before granting access.'
      return
    }
    const result = await grantPublicRead(`Public read: ${locationPath.value}`, preview.result.value.restricted_files ?? [], userId)
    if (generation !== publicationGeneration) return
    grantUnresolved.value = result.unresolved
    restrictedFiles.value = result.unresolved
    if (result.failed) grantError.value = 'Some access changes could not be completed. Check the remaining groups’ roles.'
    if (!result.unresolved.length) await save()
  } catch (error) {
    if (generation === publicationGeneration) grantError.value = errorMessage(error)
  } finally {
    grantBusy.value = false
  }
}

// A change that reached the draft while it saved is not in the saved version: the page stays.
const NEWER_EDITS = 'Saved. Newer edits remain unsaved.'
// The saved draft names properties that are not in the saved version, so it does not count as edited.
function namesLeftOut(saved: Parameters<typeof leftOutText>[0]): boolean {
  leftOut.value = leftOutText(saved)
  if (!leftOut.value) return false
  markSettled()
  void nextTick(() => leftOutNotice.value?.scrollIntoView?.({ block: 'center' }))
  return true
}
function changedSince(source: typeof crate.value): boolean {
  if (crate.value === source) return false
  submitError.value = NEWER_EDITS
  return true
}

// The node validates the crate before every write; a rejected verdict stops
// here and the panel shows what it found. A public draft with files not
// everyone can read pauses for a choice unless it is saved anyway.
// A new dataset's form names missing values once a save was tried or the field was edited.
const saveTried = ref(false)
async function save(anyway = false) {
  saveTried.value = true
  if (!(await settleJson())) return
  if (!canSave.value || saving.value || submitting.value) return
  if (createdId) {
    if (dirty.value) submitError.value = NEWER_EDITS
    else await leaveTo({ name: 'dataset', params: { id: createdId } })
    return
  }
  const generation = publicationGeneration
  const base = loadGeneration
  const source = crate.value
  const targetId = documentId.value
  const sourceMode = mode.value
  const isPublic = draft.value.visibility === 'public'
  const groupId = draft.value.groupId ?? ''
  const path = draft.value.path?.trim() ?? ''
  const message = versionMessage.value.trim()
  const storageLocation = chosenStorage(storage.value, groupLocation.value)
  submitting.value = true
  submitError.value = null
  leftOut.value = ''
  saveIssues.value = []
  let verified = false
  let pathKnown = true
  try {
    verified = await preview.verify(source)
    // The path may be taken by now, also by an earlier create that got no answer.
    if (verified && sourceMode === 'create') pathKnown = await recheckPath()
  } finally {
    if (!verified || !pathKnown || pathTaken.value) submitting.value = false
  }
  if (generation !== publicationGeneration || source !== crate.value || sourceMode !== mode.value || targetId !== documentId.value
    || groupId !== (draft.value.groupId ?? '') || path !== (draft.value.path?.trim() ?? '')) {
    submitting.value = false
    return
  }
  if (!pathKnown) submitError.value = 'The dataset may already exist. The node did not answer. Try again later.'
  if (!verified || !submitting.value) return
  const restricted = isPublic ? preview.result.value?.restricted_files ?? [] : []
  const unchecked = isPublic && preview.result.value?.restricted_files_complete !== true
  if ((restricted.length || unchecked) && !anyway) {
    restrictedFiles.value = restricted
    publicUnchecked.value = unchecked
    grantUnresolved.value = []
    grantError.value = null
    submitting.value = false
    void checkGrantAccess()
    return
  }
  restrictedFiles.value = []
  publicUnchecked.value = false
  writing.value = true
  try {
    const optional = message ? { message } : {}
    if (sourceMode === 'edit') {
      const expected = loadedRevision ? { expected_revision: loadedRevision } : {}
      const saved = await replaceMetadataRoCrate(targetId, { rocrate: source, public: isPublic, ...expected, ...optional })
      versionMessage.value = ''
      if (base === loadGeneration && saved?.revision) loadedRevision = saved.revision
      if (changedSince(source) || namesLeftOut(saved)) return
      await leaveTo({ name: 'dataset', params: { id: targetId } })
      return
    }
    const sent = snapshot()
    const result = await createMetadata({
      group_id: groupId,
      path,
      public: isPublic,
      rocrate: source,
      ...optional,
      ...(storageLocation ? { storage_location: storageLocation } : {}),
    })
    if (base === loadGeneration) {
      createdId = result.document_id
      baseline.value = sent
    }
    versionMessage.value = ''
    if (changedSince(source) || namesLeftOut(result)) return
    await leaveTo({ name: 'dataset', params: { id: result.document_id } })
  } catch (error) {
    // An answer for a draft that was replaced by another load says nothing about this one.
    if (base !== loadGeneration) return
    // A refused write states its own findings; only anything else needs a line.
    const stale = error instanceof ApiError && error.status === 412
    if (stale) staleSave.value ??= saveUncertain.value ? 'uncertain' : 'conflict'
    // Without an answer of the node the save may still have been made.
    else if (sourceMode === 'edit' && !(error instanceof ApiError && error.status < 502)) saveUncertain.value = true
    const refused = stale ? [] : rejectionIssues(error)
    saveIssues.value = refused
    submitError.value = refused.length || stale ? null : apiErrorMessage(error)
  } finally {
    submitting.value = false
    writing.value = false
  }
}
</script>

<template>
  <div class="relative">
    <PageHeader
      :title="mode === 'edit' ? 'Edit dataset' : title"
      :icon="ofRun ? Workflow : undefined"
      :crumbs="mode === 'edit' ? [{ label: title, to: { name: 'dataset', params: { id: documentId } } }, { label: 'Edit' }] : [{ label: 'New dataset' }]"
      :docs="{ topic: 'first-dataset', section: 'Describe the dataset' }"
    >
      <template #description>
        <!-- On a phone it takes no width of its own, so the menu stays in the row of the title. The
             group and the visibility share one row there, the path waits with the other fields. -->
        <span class="inline-flex min-w-0 items-center gap-x-5 gap-y-1 max-sm:w-0 max-sm:min-w-full max-sm:gap-x-3 sm:flex-wrap">
          <span class="inline-flex min-w-0">
            <span class="text-muted-foreground max-sm:sr-only">Group</span>
            <RouterLink
              v-if="groupName"
              :to="{ name: 'group', params: { id: draft.groupId } }"
              class="ml-1.5 truncate text-primary hover:underline max-sm:ml-0"
            >{{ groupName }}</RouterLink>
            <Button
              v-else
              variant="link"
              size="sm"
              class="ml-1.5 h-auto p-0 text-sm max-sm:ml-0"
              @click="locationOpen = true"
            >
              Choose a group
            </Button>
          </span>
          <span class="min-w-0 max-sm:hidden">
            <span class="text-muted-foreground">Path</span>
            <span v-if="location.slug" class="ml-1.5 font-mono text-xs text-foreground" :title="locationPath">{{ truncateMiddle(locationPath, 14, 14) }}</span>
            <span v-else class="ml-1.5 text-foreground">From dataset name</span>
            <span v-if="pathTaken" class="ml-1.5 text-destructive">already in use</span>
          </span>
          <span class="shrink-0">
            <span class="text-muted-foreground max-sm:sr-only">Visibility</span>
            <span class="ml-1.5 text-foreground max-sm:ml-0">{{ visibilityText }}</span>
            <Button variant="link" size="sm" class="ml-3 h-auto p-0 text-sm" aria-label="Change group, path or visibility" @click="locationOpen = true">Change</Button>
          </span>
        </span>
      </template>
      <template #actions>
        <AskAiButton v-if="mode === 'create'" label="Build with the assistant" :prompt="ASSISTANT.prompt" :subject="ASSISTANT.subject" />
        <Button v-if="mode === 'create'" variant="outline" size="sm" class="max-sm:hidden" @click="importOpen = true"><Import class="h-3.5 w-3.5" /> Import</Button>
        <Button variant="outline" size="sm" class="max-sm:hidden" @click="discard"><X class="h-3.5 w-3.5" /> Discard</Button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="outline" size="icon-sm" class="sm:hidden" aria-label="More actions" title="More actions"><Ellipsis class="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-56">
            <DropdownMenuItem v-if="mode === 'create'" @click="importOpen = true"><Import class="h-3.5 w-3.5" /> Import</DropdownMenuItem>
            <DropdownMenuItem @click="discard"><X class="h-3.5 w-3.5" /> Discard</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
    </PageHeader>

    <div v-if="loading" class="w-full page-x space-y-3 py-6">
      <Skeleton class="h-40" />
      <Skeleton class="h-64" />
    </div>
    <div v-else-if="loadError" class="w-full page-x py-6">
      <ErrorPanel :message="loadError" @retry="load" />
    </div>

    <template v-else>
      <div v-if="readOnly" class="w-full page-x pt-6">
        <Notice tone="info">You may only read datasets of {{ groupName || 'this group' }}.</Notice>
      </div>
      <div class="@container">
        <!-- Every field is locked while the draft is written, so no edit is dropped after the save. -->
        <fieldset :disabled="writing" class="contents">
        <div class="flex w-full flex-col gap-4 page-x pt-6 @min-[60rem]:flex-row @min-[60rem]:gap-5">
          <EntityBrowser
            :draft="draft"
            :vocab="vocab"
            :selected="selected"
            :issues="issues"
            :group-id="draft.groupId"
            :profile-types="profileTypes"
            :calm="mode === 'create' && !saveTried"
            :of-run="ofRun"
            @select="(id) => (selected = id)"
            @update="update"
          />
          <div class="flex min-w-0 flex-1 flex-col gap-6">
            <div class="flex items-center gap-x-5 border-b border-border-subtle text-muted-foreground" role="tablist">
              <button
                v-for="pane in (['editor', 'graph', 'json'] as const)"
                :key="pane"
                type="button"
                role="tab"
                class="relative -mb-px inline-flex h-11 items-center gap-2 text-sm font-medium transition-colors after:absolute after:inset-x-px after:bottom-0 after:h-[3px] after:bar-cut hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                :class="tab === pane ? 'text-foreground after:bg-mark-royal [&>svg]:text-primary' : ''"
                :aria-selected="tab === pane"
                @click="void switchTab(pane)"
              >
                <component :is="{ editor: PenLine, graph: ChartNetwork, json: Braces }[pane]" class="size-4 max-sm:hidden" aria-hidden="true" />
                {{ { editor: 'Editor', graph: 'Graph', json: 'JSON-LD' }[pane] }}
              </button>
            </div>

            <template v-if="tab === 'editor'">
              <!-- A field that takes the focus stops above the save bar. -->
              <EntityEditor
                class="[&_:is(input,textarea,button)]:scroll-mb-32"
                :draft="draft"
                :selected="selected"
                :vocab="vocab"
                :issues="issues"
                :profiles="profileOptions"
                :profile-id="profileId"
                :profile-rules="expectation"
                :tried="saveTried || mode !== 'create'"
                @update="update"
                @select="(id) => (selected = id)"
                @profile="pickProfile"
              >
                <!-- On wider screens the header of the page names it. -->
                <template #path>
                  <span v-if="location.slug" class="min-w-0 break-all font-mono text-xs text-foreground">{{ locationPath }}</span>
                  <span v-else class="text-foreground">From dataset name</span>
                </template>
              </EntityEditor>
            </template>
            <JsonLdPane
              v-else-if="tab === 'json'"
              ref="jsonPane"
              class="rounded-b-none border-b-0"
              :rocrate="crate"
              @apply="applyJson"
              @changed="(value: boolean) => (jsonChanged = value)"
            />
            <CrateGraph
              v-else
              class="rounded-b-none border-b-0"
              :source="draft"
              mode="edit"
              :vocab="vocab"
              :selected="selected"
              @select="(id) => (selected = id)"
              @open="open"
              @update="update"
            />
            <!-- The footer of the card above it, in every tab. -->
            <IssueDrawer class="-mt-6" :draft="draft" :issues="issues" :node-issues="nodeIssues" :calm="mode === 'create' && !saveTried" :vocab="vocab" @jump="openIssue" @next="nextIssue">
              <template #status>
                <NodeCheckPanel brief :blocked="blockers.length > 0" v-bind="nodeCheck" />
              </template>
              <template #check>
                <NodeCheckPanel v-bind="nodeCheck" @preview="preview.previewNow(crate)" @retry-profile="retryProfileRules" />
              </template>
              <p v-if="staleSave || submitError" class="min-w-0 text-xs text-destructive">{{ staleSave === 'uncertain' ? UNCERTAIN_SAVE : staleSave ? STALE_SAVE : submitError }}</p>
              <!-- A missing field is counted at the left, and the node's verdict stands beside it. -->
              <p v-else-if="saveHint && !(saving || submitting)" class="min-w-0 text-xs text-muted-foreground">{{ saveHint }}</p>
              <Input v-if="mode === 'edit' && !readOnly" v-model="versionMessage" class="h-9 w-0 min-w-32 max-w-64 flex-1 max-sm:text-[13px]" placeholder="Version message" aria-label="Version message" />
              <Button v-if="!readOnly" data-tour="editor-save" data-tutorial="dataset-save" :disabled="!canSave || saving || submitting" @click="void save()">
                <Spinner v-if="saving || submitting" class="text-current" aria-hidden="true" />
                <component :is="mode === 'edit' ? Save : Plus" v-else class="h-4 w-4" />
                {{ saving || submitting ? (mode === 'edit' ? 'Saving' : 'Creating') : (mode === 'edit' ? 'Save changes' : 'Create dataset') }}
              </Button>
            </IssueDrawer>
            <div v-if="restrictedFiles.length || publicUnchecked" ref="publicWarning">
              <Notice tone="warning" :title="restrictedFiles.length ? 'Not everyone can read these files' : 'Some file access could not be checked'">
                <p v-if="restrictedFiles.length">Files listed publicly. Downloads still require permission.</p>
                <p v-if="publicUnchecked">Access unknown for some files. Retry or save with possible download restrictions.</p>
                <ul class="mt-1 list-disc space-y-0.5 pl-4 font-mono text-xs">
                  <li v-for="file in restrictedFiles" :key="file.entity_id" class="break-all">{{ fileLabel(file) }}</li>
                </ul>
                <p v-if="grantUnresolved.length" class="mt-1">
                  Access change failed. Ask each owning group’s admin.
                </p>
                <p v-else-if="!canGrantPublic" class="mt-1">
                  Ask the owning group’s admin to grant public read access.
                </p>
                <p v-if="grantError" class="mt-1 text-destructive">{{ grantError }}</p>
                <span class="mt-2 flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" :disabled="grantBusy" @click="restrictedFiles = []; publicUnchecked = false">Back</Button>
                  <Button
                    v-if="canGrantPublic && !grantUnresolved.length"
                    variant="outline"
                    size="sm"
                    :disabled="grantBusy"
                    @click="makePublic"
                  >
                    {{ grantBusy ? 'Granting access' : 'Make the data public' }}
                  </Button>
                  <Button v-for="groupId in !canGrantPublic || grantUnresolved.length ? owningGroups : []" :key="groupId" variant="outline" size="sm" as-child>
                    <RouterLink :to="{ name: 'group', params: { id: groupId }, query: { tab: 'roles' } }">{{ groups.find((group) => group.id === groupId)?.name ?? 'Owning group' }} roles</RouterLink>
                  </Button>
                  <Button size="sm" :disabled="grantBusy" @click="save(true)">Save anyway</Button>
                </span>
              </Notice>
            </div>
            <div v-if="leftOut" ref="leftOutNotice">
              <Notice tone="warning" title="Saved" class="[overflow-wrap:anywhere]">
                <p>{{ leftOut }}</p>
                <Button variant="outline" size="sm" class="mt-2" @click="leaveTo({ name: 'dataset', params: { id: createdId || documentId } })">Open dataset</Button>
              </Notice>
            </div>
            <PidWithdraw v-if="tab === 'editor' && mode === 'edit'" :document-id="documentId" />
          </div>
        </div>
        </fieldset>
      </div>
    </template>

    <DatasetLocationDialog
      v-model:open="locationOpen"
      :draft="draft"
      :mode="mode"
      :group-options="groupOptions"
      :folder="location.prefix"
      :slug="location.slug"
      :document-paths="prefixes.documentPaths.value"
      :grants="prefixes.grants.value"
      :loading="prefixes.loading.value"
      :more="prefixes.more.value"
      :loading-more="prefixes.loadingMore.value"
      :taken="pathTaken"
      :checking="pathChecking"
      @update="update"
      @folder="(value) => (folder = value)"
      @slug="(value) => (slug = value || null)"
      :storage="storage"
      :group-location="groupLocation"
      @create-group="createGroupOpen = true"
      @more="prefixes.loadMore()"
      @storage="(value) => (storage = value)"
    />
    <ImportCrateDialog v-if="mode === 'create'" v-model:open="importOpen" @imported="imported" />
    <CreateGroupDialog v-model:open="createGroupOpen" @created="(group) => (groupId = group.group_id)" />
    <JsonLdConfirm :open="jsonAsking" @answer="answerJson" />
    <DiscardDraftConfirm :open="confirmDiscardOpen" @keep="keepDraft" @discard="discardDraft" />
  </div>
</template>
