<script setup lang="ts">
import PageHeader from '@/components/dashboard/PageHeader.vue'
import WizardSteps from '@/components/onboarding/WizardSteps.vue'
import AskAiButton from '@/components/assistant/AskAiButton.vue'
import DiscardDraftConfirm from '@/components/ui/DiscardDraftConfirm.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Select from '@/components/ui/Select.vue'
import Input from '@/components/ui/Input.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import ImportProfileSection from '@/components/metadata/profile-builder/ImportProfileSection.vue'
import ProfileBasicsStep from '@/components/metadata/profile-builder/ProfileBasicsStep.vue'
import ProfileEntityRulesStep from '@/components/metadata/profile-builder/ProfileEntityRulesStep.vue'
import ProfileReviewStep from '@/components/metadata/profile-builder/ProfileReviewStep.vue'
import ProfileVisibility from '@/components/metadata/profile-builder/ProfileVisibility.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import { profileBlockers } from '@/components/metadata/profile-builder/state/blockers'
import { PROFILE_BUILDER, useProfileBuilder } from '@/components/metadata/profile-builder/useProfileBuilder'
import { provideProfileFormBridge } from '@/composables/useAssistantProfileForm'
import { createProfileFormBridge } from '@/lib/profileFormBridge'
import { computed, inject, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { ArrowLeft, ArrowRight, CheckCircle2, ClipboardList, FileUp, FolderOutput, KeyRound, Plus } from '@lucide/vue'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { useS3 } from '@/composables/useS3'
import { publishFolder, useProfilePublish } from '@/composables/useProfilePublish'
import { useProfileReferences } from '@/composables/useProfileReferences'
import { profileReferenceIri } from '@/composables/aruna/profileIri'
import type { MetadataProfile } from '@/data/types'
import { ApiError } from '@/lib/api'
import { buildProfileArtifactTexts, buildProfileCrate, updateProfileCrate } from '@/lib/profiles/rocrate'
import { entityRulesToMode } from '@/lib/profiles/mode'
import { parseS3Url } from '@/lib/tes'
import { errorMessage, urlSegments } from '@/lib/utils'
import { readStored, storeValue } from '@/composables/aruna/state'

const route = useRoute()
const router = useRouter()
const { nodeInfo,
  groups,
  profiles,
  profileItems,
  bootstrapped,
  refreshProfiles,
  createMetadata,
  replaceMetadataRoCrate,
  loadProfileCrate,
  fetchRevisedCrate,
  getMetadataDocument,
  sessionEpoch,
} = useAruna()
const localNodeId = computed(() => nodeInfo.value?.node.peer_id ?? null)

// The edit route carries the profile's document id or slug; the create route carries none. The
// profile itself comes from the loaded list, so its rules arrive with the crate.
const editId = computed(() => String(route.params.profileId ?? ''))
const named = (profile: MetadataProfile, id: string) => profile.documentId === id || profile.id === id
const editProfile = computed<MetadataProfile | null>(() => {
  const id = editId.value
  if (!id) return null
  return profiles.value.find((profile) => profile.documentId === id) ?? profiles.value.find((profile) => profile.id === id) ?? null
})
const isEditing = computed(() => Boolean(editId.value))
// The profile the form was filled from, as the node stored it; the list may lose or change it meanwhile.
const opened = shallowRef<MetadataProfile | null>(null)
const s3 = useS3()
const { publishProfileArtifacts } = useProfilePublish()
// A provided draft belongs to its host, which seeds it and decides what
// leaving means; without one the page owns an empty builder of its own.
const hostedBuilder = inject(PROFILE_BUILDER, null)
const builder = hostedBuilder ?? useProfileBuilder()
// The assistant may read and fill this form while the page is open; a rule it
// adds moves the wizard to the Rules step so the change is in view.
provideProfileFormBridge(createProfileFormBridge(builder, { showRules: () => goStep(2) }))

// Public profiles upload their three artifacts to the group's S3 profiles
// bucket at create time, so publishing needs an active S3 key.
const publishBlocked = computed(() => builder.isPublic && !s3.endpoint.value)
const publishing = ref(false)

// Publish destination (public profiles only). `destBucket` is an override: an
// empty string means "use the dedicated default bucket", so it stays correct
// even as the group changes the computed default. `destPrefix` tracks
// profiles/<slug> until the author edits it.
const destBucket = ref('')
const destPrefix = ref('')
const destPrefixEdited = ref(false)
const destBuckets = ref<string[]>([])

const defaultDestBucket = computed(() => `profiles-${builder.groupId.toLowerCase()}`)
const defaultDestPrefix = computed(() => `profiles/${builder.slug.trim()}`)
const selectedDestBucket = computed(() => destBucket.value || defaultDestBucket.value)

const destBucketOptions = computed(() => {
  const def = defaultDestBucket.value
  const options = [{ value: def, label: def }]
  // The current override is listed even before the bucket listing arrives, so
  // an edited profile's remembered destination renders immediately.
  for (const name of [...(destBucket.value ? [destBucket.value] : []), ...destBuckets.value]) {
    if (!options.some((option) => option.value === name)) options.push({ value: name, label: name })
  }
  return options
})

// The folder the files go to, as the publish flow writes and opens it.
const destFolder = computed(() => publishFolder(destPrefix.value, defaultDestPrefix.value))
// Only the group's own profiles bucket at its default folder becomes public as a whole.
const wholeBucketPublic = computed(() => selectedDestBucket.value === defaultDestBucket.value && destFolder.value === publishFolder(defaultDestPrefix.value, ''))
// The last button names what it opens to everyone; saving a profile that is public already opens nothing new.
const submitLabel = computed(() => {
  if (publishing.value) return 'Publishing…'
  if (seeded.value && builder.isPublic && !opened.value?.managed) {
    return `${isEditing.value ? 'Save' : 'Publish'} and make ${wholeBucketPublic.value ? 'bucket' : 'folder'} public`
  }
  return isEditing.value ? 'Save profile' : 'Publish to group'
})

function onDestBucketChange(value: string) {
  destBucket.value = value === defaultDestBucket.value ? '' : value
}
function onDestPrefixInput(value: string) {
  destPrefixEdited.value = true
  destPrefix.value = value
}

// Keep the prefix in step with the slug until the author overrides it.
watch(
  () => builder.slug,
  (slug) => {
    if (!destPrefixEdited.value) destPrefix.value = `profiles/${slug.trim()}`
  },
)

// Load the group's existing buckets once the destination block is visible.
async function loadDestBuckets() {
  if (!s3.endpoint.value) return
  try {
    await s3.activateContext(null, builder.groupId)
    destBuckets.value = (await s3.listBuckets()).map((entry) => entry.name)
  } catch {
    destBuckets.value = []
  }
}

const steps = ['Basics', 'Rules', 'Review']

// The intro is for the first profile someone writes; the dismissal sticks.

const STEP_COUNT = 3
// The step lives in ?step=N so browser back/forward walks the wizard, and a
// host driving the page (the tutorial) can put it on a step by navigating.
const step = computed(() => {
  const raw = Number(route.query.step)
  return Number.isInteger(raw) && raw >= 1 && raw <= STEP_COUNT ? raw : 1
})

async function goStep(target: number) {
  if (target === step.value) return
  await router.push({ query: { ...route.query, step: target > 1 ? String(target) : undefined } })
}

// Step 1 mode switch: author from scratch or import an existing profile.
const startTab = ref('create')
// The empty fields of the basics, in the order of the form; the later steps name them as links.
const FIELD_LABELS: Record<string, string> = {
  name: 'Name', slug: 'Path', version: 'Version', datePublished: 'Date published', license: 'License', description: 'Description',
}
const missingFields = computed(() => Object.keys(FIELD_LABELS)
  .filter((id) => builder.basicsFieldErrors.some((error) => error.fieldId === id && error.message.endsWith(' required'))))
/** Opens an empty field of the basics from a later step. */
async function goField(id: string) {
  startTab.value = 'create'
  await goStep(1)
  await nextTick()
  document.getElementById(`profile-${id}`)?.focus()
}
const duplicateNameError = computed(() => {
  if (isEditing.value) return ''
  const name = builder.name.trim().toLowerCase()
  return name && profiles.value.some((profile) => profile.name.trim().toLowerCase() === name)
    ? 'Profile name already used'
    : ''
})
// One list behind both the review summary and the Create button, so the page
// can never call a profile ready while the button refuses it.
const blockers = computed(() => profileBlockers({
  errors: builder.allErrors,
  basics: builder.basicsErrors,
  duplicateName: duplicateNameError.value,
  isPublic: builder.isPublic,
  hasEndpoint: Boolean(s3.endpoint.value),
  publishing: publishing.value,
}))
// An earlier step with missing fields shows a warning, never a check.
const missingSteps = computed(() => [
  ...(builder.basicsErrors.length || duplicateNameError.value ? [0] : []),
  ...(builder.rulesErrors.length ? [1] : []),
])
const blockerMessages = computed(() => blockers.value.map((blocker) => blocker.message))

// Turning a stored public profile back into a group profile leaves the datasets
// of other groups that declare it unable to save (decision Q14), so the edit
// flow names them. The IRI stays null everywhere else, and nothing is looked up.
const referenceIri = computed(() =>
  opened.value?.managed && !builder.isPublic
    ? profileReferenceIri(opened.value) ?? null
    : null,
)
const { warning: referenceWarning } = useProfileReferences(referenceIri)
const referenceWarnings = computed(() => (referenceWarning.value ? [referenceWarning.value.message] : []))

// Fetch the group's buckets when the publish destination block first appears.
watch(
  () => step.value === 3 && builder.isPublic && !publishBlocked.value,
  (visible) => {
    if (visible) loadDestBuckets()
  },
)

// Leaving the page (Cancel, a nav click, the browser back button) while the
// builder has edits asks before discarding. A saved draft leaves freely.
const confirmDiscardOpen = ref(false)
const submitted = ref(false)
let leave: ((allowed: boolean) => void) | null = null

onBeforeRouteLeave(
  () =>
    new Promise<boolean>((resolve) => {
      if (submitted.value || hostedBuilder || !builder.hasEdits) {
        resolve(true)
        return
      }
      leave = resolve
      confirmDiscardOpen.value = true
    }),
)

// A reload or a closed tab would drop the draft just as silently.
function warnUnload(event: BeforeUnloadEvent) {
  if (!submitted.value && !hostedBuilder && builder.hasEdits) event.preventDefault()
}
onMounted(() => {
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', warnUnload)
})
onUnmounted(() => {
  if (typeof window !== 'undefined') window.removeEventListener('beforeunload', warnUnload)
})

function keepDraft() {
  confirmDiscardOpen.value = false
  leave?.(false)
  leave = null
}

function discardDraft() {
  confirmDiscardOpen.value = false
  leave?.(true)
  leave = null
}

function cancel() {
  void router.push(isEditing.value ? { name: 'profile', params: { profileId: editId.value } } : { name: 'profiles' })
}

const currentStepErrors = computed(() => {
  if (step.value === 1) return duplicateNameError.value ? [...builder.basicsErrors, duplicateNameError.value] : builder.basicsErrors
  if (step.value === 2) return builder.rulesErrors
  return blockerMessages.value
})

// The step callout only lists errors with no field anchor; basics errors are
// rendered inline at their inputs (or by the token banner), so step 1 shows
// only unanchored leftovers, plus a pointer while the Create tab is hidden.
const currentStepCallout = computed(() => {
  if (step.value === 1) {
    const unanchored = builder.basicsFieldErrors.filter((error) => !error.fieldId).map((error) => error.message)
    if (duplicateNameError.value) unanchored.push(duplicateNameError.value)
    if (startTab.value === 'import' && builder.basicsFieldErrors.some((error) => error.fieldId && error.fieldId !== 'token')) {
      return [...unanchored, 'Review imported fields under Create']
    }
    return unanchored
  }
  if (step.value === 2) return builder.rulesErrors
  return blockerMessages.value
})

// Seed once: a create page starts on the RO-Crate baseline, an edit page waits
// for the stored crate so the builder opens on the profile's real rules.
const seeded = ref(false)
// The fields of a stored profile show only once it is read, so nothing typed before is overwritten.
const reading = computed(() => isEditing.value && !seeded.value)
const readError = ref('')
const readFailure = computed(() => readError.value || (bootstrapped.value && !editProfile.value ? 'Profile not found.' : ''))
const readAttempt = ref(0)
function readAgain() {
  if (editProfile.value) readAttempt.value++
  else void refreshProfiles()
}

function resetDraft() {
  // A hosted draft is the host's to seed and to clear.
  if (!hostedBuilder) builder.reset()
  startTab.value = 'create'
  destBucket.value = ''
  destPrefix.value = ''
  destPrefixEdited.value = false
  destBuckets.value = []
}

/** Where the files of a stored public profile are. */
function publishedFolder(profile: MetadataProfile | null): { bucket: string; prefix: string } | undefined {
  const file = profile?.artifactUrl ? parseS3Url(profile.artifactUrl, s3.connectedEndpoint.value) : null
  return file ? { bucket: file.bucket, prefix: file.key.split('/').slice(0, -1).join('/') } : undefined
}

function seedDraft(profile: MetadataProfile | null) {
  resetDraft()
  if (profile) {
    builder.applyImport({
      kind: 'crate',
      basics: { name: profile.name, description: profile.description, version: profile.version },
      entityRules: profile.entityRules,
      mode: profile.mode ?? null,
      // Re-editing keeps an attached shapes.custom.ttl verbatim.
      customShapesText: profile.customShapesText,
    })
    // Editing keeps the document identity: path profiles/<slug> and group.
    builder.setSlug(profile.id)
    const item = profileItems.value.find((entry) => entry.document_id === profile.documentId)
    if (item) builder.groupId = item.group_id
    // "Make public" on the profile page arrives with the choice preselected;
    // saving is still what applies it.
    builder.isPublic = route.query.visibility === 'public' || profile.managed
    // The import chip is meant for the import tab, not the edit seeding.
    builder.importSummary = null
  }
  // Seed the destination prefix from the now-final slug.
  destPrefix.value = `profiles/${builder.slug.trim()}`
  // Editing a published profile keeps its actual destination: derive bucket
  // and prefix from a stored artifact URL instead of the computed default.
  const published = publishedFolder(profile)
  if (published) {
    destBucket.value = published.bucket === defaultDestBucket.value ? '' : published.bucket
    if (published.prefix && published.prefix !== destPrefix.value) {
      destPrefix.value = published.prefix
      destPrefixEdited.value = true
    }
  }
  seeded.value = true
}

let seedGeneration = 0
let seedingGeneration = 0
// The revision the form was filled from; the save refuses to replace any other.
let seedRevision: string | null | undefined
const CONFLICT = 'Conflict. Profile not saved. Reload the latest version.'
const NOT_FOUND = 'Profile not found. Changes not saved.'
watch(
  editId,
  (id) => {
    seedGeneration += 1
    seeded.value = false
    opened.value = null
    readError.value = ''
    if (id) resetDraft()
    else seedDraft(null)
  },
  { immediate: true },
)

watch(
  [editProfile, readAttempt],
  async ([profile]) => {
    if (seeded.value || seedingGeneration === seedGeneration) return
    if (!profile) return
    const id = editId.value
    const generation = seedGeneration
    seedingGeneration = generation
    readError.value = ''
    // A list summary can omit rules; an incomplete profile must never become a saved replacement.
    let parsed: Awaited<ReturnType<typeof loadProfileCrate>> | undefined
    let revision: typeof seedRevision
    let current: MetadataProfile | null = profile
    let managed = profile.managed
    try {
      if (profile.documentId) {
        parsed = await loadProfileCrate(profile.documentId, { force: true, onRevision: (read) => (revision = read) })
        current = editProfile.value
        // Read after the revision, so a change in between is refused at the save.
        managed = (await getMetadataDocument(profile.documentId)).public
      }
    } catch (error) {
      if (generation === seedGeneration && editId.value === id) readError.value = errorMessage(error)
      return
    } finally {
      if (seedingGeneration === generation) seedingGeneration = 0
    }
    if (generation !== seedGeneration || editId.value !== id) return
    if (!seeded.value && current && named(current, id)) {
      opened.value = { ...current, managed }
      seedDraft(opened.value)
      seedRevision = revision
      if (parsed?.datePublished) builder.datePublished = parsed.datePublished
      if (parsed?.license) builder.license = parsed.license
    }
  },
  { immediate: true },
)

// A viewer of the profile's group may open the builder by its address but saves nothing there.
const writableGroups = useWorkflowGroups()
const readOnly = computed(() => writableGroups.groups.value.some((group) => group.group_id === builder.groupId) && !writableGroups.canWrite(builder.groupId))
const readOnlyGroup = computed(() => writableGroups.groups.value.find((group) => group.group_id === builder.groupId)?.display_name || 'this group')

// A new profile belongs to the group of the top bar, also when that changes while it is written.
watch([activeGroupId, seeded], ([id, ready]) => {
  if (id && ready && !isEditing.value && !hostedBuilder) builder.groupId = id
}, { immediate: true })
// A page can open before the group list arrives, so fill the default once it does.
watch(groups, (available) => {
  if (!builder.groupId && available.length) builder.groupId = available[0].id
})

function goBack() {
  if (step.value > 1) goStep(step.value - 1)
}

function goNext() {
  if (step.value < STEP_COUNT && !currentStepErrors.value.length) goStep(step.value + 1)
}

async function submit() {
  if (!seeded.value || blockers.value.length || publishing.value) return
  builder.submitError = null
  publishing.value = true
  const edited = opened.value
  const generation = seedGeneration
  const epoch = sessionEpoch.value
  const isPublic = builder.isPublic
  const groupId = builder.groupId
  try {
    const basics = builder.profileBasics()
    const entityRules = builder.normalizedEntities
    const crateInput = {
      ...basics,
      entityRules,
      importedMode: builder.importedMode ?? undefined,
      customShapesText: builder.customShapesText.trim() ? builder.customShapesText : undefined,
    }
    // Public profiles publish mode/schema/html/shapes to S3 and reference them
    // by DRS id + contentUrl; the shapes text also stays embedded for the node's
    // validation. Private profiles keep every artifact embedded as text.
    // A destination that resolves to today's default is passed as undefined so
    // the default publish path stays byte-identical.
    const chosenBucket = selectedDestBucket.value
    const chosenPrefix = destFolder.value
    const isDefaultDestination =
      chosenBucket === `profiles-${builder.groupId.toLowerCase()}` && chosenPrefix === `profiles/${basics.slug}`
    const destination = isDefaultDestination
      ? undefined
      : { bucket: chosenBucket, prefix: chosenPrefix }
    const stored = edited?.documentId ? await fetchRevisedCrate(edited.documentId) : undefined
    if (generation !== seedGeneration || epoch !== sessionEpoch.value) return
    // Known before the public files are written.
    if (stored && stored.revision !== seedRevision) throw new Error(CONFLICT)
    const externalArtifacts = isPublic
      ? await publishProfileArtifacts(groupId, basics.slug, buildProfileArtifactTexts(crateInput), destination, publishedFolder(edited))
      : undefined
    const profileCrate = buildProfileCrate({ ...crateInput, externalArtifacts })
    if (generation !== seedGeneration || epoch !== sessionEpoch.value) return
    if (edited?.documentId) {
      await replaceMetadataRoCrate(edited.documentId, {
        rocrate: updateProfileCrate(stored?.rocrate, profileCrate),
        public: isPublic,
        ...(seedRevision ? { expected_revision: seedRevision } : {}),
      })
      submitted.value = true
      void router.push({ name: 'profile', params: { profileId: edited.documentId } })
      return
    }
    const created = await createMetadata({
      group_id: groupId,
      path: `profiles/${basics.slug}`,
      public: isPublic,
      rocrate: profileCrate,
    })
    submitted.value = true
    // The document id names this profile even when another group's profile shares its slug.
    void router.push({ name: 'profile', params: { profileId: created.document_id } })
  } catch (err) {
    if (generation === seedGeneration && epoch === sessionEpoch.value) {
      const status = err instanceof ApiError ? err.status : 0
      builder.submitError = status === 412 ? CONFLICT : status === 404 && edited?.documentId ? NOT_FOUND : errorMessage(err)
    }
  } finally {
    publishing.value = false
  }
}
</script>

<template>
  <div class="relative">
    <PageHeader
      :title="isEditing ? 'Edit profile' : 'New profile'"
      :crumbs="[{ label: isEditing ? 'Edit profile' : 'New profile' }]"
      :description="isEditing ? 'Saving replaces the stored profile' : undefined"
      :docs="{ topic: 'build-a-profile', section: 'The root dataset shape' }"
    >
      <template v-if="!isEditing" #actions>
        <AskAiButton label="Build with the assistant" prompt="Help me build this profile." subject="the profile form" />
      </template>
    </PageHeader>

    <div class="w-full page-x space-y-5 py-6">
      <Notice v-if="readOnly && !reading" tone="info">You may only read profiles of {{ readOnlyGroup }}.</Notice>
      <!-- One card in every step: the steps on top, the form, the buttons at the bottom. -->
      <ErrorPanel v-if="reading && readFailure" :message="readFailure" @retry="readAgain" />
      <SectionSkeleton v-else-if="reading" :lines="5" label="Loading the profile" />
      <section v-else class="surface overflow-clip" aria-label="Profile">
      <div class="border-b border-border-subtle px-5 py-4"><WizardSteps :steps="steps" :current="step - 1" :missing="missingSteps" pickable @pick="(index: number) => goStep(index + 1)" /></div>
      <div v-if="step > 1 && missingFields.length" class="flex items-center gap-3 border-b border-border-subtle px-5 py-4" :data-tutorial="step === 3 ? 'profile-review' : undefined">
        <IconTile :icon="ClipboardList" size="sm" />
        <div class="min-w-0">
          <p class="text-sm font-medium text-foreground">{{ missingFields.length }} missing in {{ steps[0] }}</p>
          <ul class="flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-[18px]">
            <li v-for="id in missingFields" :key="id"><button type="button" class="font-medium text-primary hover:underline" @click="goField(id)">{{ FIELD_LABELS[id] }}</button></li>
          </ul>
        </div>
      </div>
      <!-- What is typed while it publishes would be lost, so the form is closed until then. -->
      <div :class="step === 1 ? 'space-y-4 p-5' : ''" :inert="publishing || submitted">
        <ProfileBasicsStep
          v-if="step === 1 && isEditing"
          :builder="builder"
          :reference-warning="referenceWarning"
          :opens="wholeBucketPublic ? 'bucket' : 'folder'"
          locked
        />
        <Tabs v-else-if="step === 1" v-model="startTab">
          <TabsList class="max-sm:[&_.tab-icon]:hidden">
            <TabsTrigger value="create" :icon="Plus">Create</TabsTrigger>
            <TabsTrigger value="import" :icon="FileUp">Import</TabsTrigger>
          </TabsList>
          <TabsContent value="create" class="space-y-4">
            <div v-if="builder.importSummary" class="flex items-center gap-2 rounded-md border border-status-ok-edge bg-status-ok-ground px-3 py-2 text-xs text-status-ok">
              <CheckCircle2 class="h-3.5 w-3.5 shrink-0" />
              <span>
                Imported from {{ builder.importSummary.kind === 'mode' ? 'a mode file' : 'a profile RO-Crate' }}<template v-if="builder.importSummary.name">: <b>{{ builder.importSummary.name }}</b></template>, review the prefilled fields below.
              </span>
            </div>
            <ProfileBasicsStep :builder="builder" :opens="wholeBucketPublic ? 'bucket' : 'folder'" />
          </TabsContent>
          <TabsContent value="import">
            <ImportProfileSection :builder="builder" @imported="startTab = 'create'" />
          </TabsContent>
        </Tabs>
        <ProfileEntityRulesStep v-else-if="step === 2" :builder="builder" />
        <ProfileReviewStep
          v-else
          :builder="builder"
          :blockers="blockers"
          :warnings="referenceWarnings"
          @step="goStep"
        />

        <Notice
          v-if="step < 3 && currentStepCallout.length"
          tone="warning"
          title="To continue:"
          :lines="currentStepCallout"
          :class="step === 2 ? 'mx-5 mb-5' : ''"
        />

      <!-- Publish destination. Always rendered on the review step, including when
           the profile is private or publishing is blocked: an author who came
           looking for "which bucket does this go to" must find an answer rather
           than an absent control. -->
      <section v-if="step === 3" class="border-t border-border-subtle p-5" aria-labelledby="destination-heading">
        <SectionHeading id="destination-heading" title="Publish destination" :icon="FolderOutput" :level="3" />
        <!-- Visibility is chosen once, on the basics step; here it stands beside what it opens. -->
        <ProfileVisibility :builder="builder" readonly @change="goStep(1)" />

        <!-- Group only: nothing is uploaded, so there is no bucket to choose. Public, but nothing to
             publish with yet: the blocker list above says why. -->
        <template v-if="builder.isPublic">
        <p v-if="publishBlocked" class="mt-4 flex items-center gap-3 text-sm text-foreground">
          <IconTile :icon="KeyRound" size="sm" /> Destination unavailable. Node lacks S3 storage.
        </p>

        <div v-else class="mt-4 grid gap-4 sm:grid-cols-2">
          <div class="min-w-0">
            <label class="text-xs font-medium text-foreground">Bucket <span v-if="!destBucket" class="font-normal text-muted-foreground">Default</span></label>
            <Select
              class="mt-1"
              :options="destBucketOptions"
              :model-value="selectedDestBucket"
              aria-label="Publish destination bucket"
              @update:model-value="onDestBucketChange"
            />
            <p v-if="localNodeId" class="mt-1.5 flex gap-1 text-xs text-muted-foreground">Node: <NodeLabel :node-id="localNodeId" class="[&>span]:text-xs" /></p>
          </div>
          <div class="min-w-0">
            <label class="text-xs font-medium text-foreground">Folder</label>
            <Input
              class="mt-1"
              :model-value="destPrefix"
              placeholder="profiles/slug"
              aria-label="Publish destination folder"
              @update:model-value="(value: string | number) => onDestPrefixInput(String(value))"
            />
          </div>
        </div>
        <Notice v-if="!publishBlocked" tone="warning" class="mt-4">
          <p class="font-medium">Every file in this {{ wholeBucketPublic ? 'bucket becomes public, including files outside this folder' : 'folder becomes public' }}</p>
          <!-- The bucket stands in its field; the folder is named as it will be written. -->
          <p v-if="!wholeBucketPublic || destFolder !== destPrefix.trim()" class="mt-0.5 font-mono text-[12.5px] [overflow-wrap:anywhere]"><template v-for="(part, index) in urlSegments(`${destFolder}/`)" :key="index"><wbr v-if="index" />{{ part }}</template></p>
        </Notice>
        </template>
      </section>

        <Notice v-if="builder.submitError" tone="error" :class="step > 1 ? 'mx-5 mb-5' : ''">{{ builder.submitError }}</Notice>
      </div>
      <!-- On a phone the last button takes its own row, the way back stands above it. -->
      <div class="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle px-5 py-3">
        <Button variant="outline" class="max-sm:flex-1" @click="cancel">Cancel</Button>
        <Button v-if="step > 1" variant="outline" class="max-sm:flex-1" @click="goBack">
          <ArrowLeft class="h-3.5 w-3.5" /> Back
        </Button>
        <Button v-if="step < 3" :class="step > 1 ? 'max-sm:basis-full' : 'max-sm:flex-1'" :disabled="currentStepErrors.length > 0" @click="goNext">
          Next: {{ steps[step] }} <ArrowRight class="h-3.5 w-3.5" />
        </Button>
        <Button
          v-else-if="!readOnly"
          data-tour="profile-create" data-tutorial="profile-create"
          class="max-sm:basis-full"
          :disabled="blockers.length > 0 || publishing"
          @click="submit"
        >
          {{ submitLabel }}
        </Button>
      </div>
      </section>
    </div>

    <DiscardDraftConfirm :open="confirmDiscardOpen" @keep="keepDraft" @discard="discardDraft" />
  </div>
</template>
