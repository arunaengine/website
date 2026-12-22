<script setup lang="ts">
import Switch from '@/components/ui/Switch.vue'
import ShareBar from '@/components/ui/ShareBar.vue'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import IconTile from '@/components/ui/IconTile.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import type { Share } from '@/components/ui/ShareBar.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import LiftNotesPanel from '@/components/metadata/profile-builder/LiftNotesPanel.vue'
import ExternalLink from '@/components/ui/ExternalLink.vue'
import { computed, ref, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { profileRulesLoadState, useAruna } from '@/composables/useAruna'
import { useLocalPicker } from '@/composables/usePicker'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import { useGroupRights } from '@/composables/useRepository'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { Asterisk, ChevronDown, CircleDashed, Download, FileJson2, Globe, Lightbulb, ListChecks, ListTodo, Pencil, Plus, Star, Tag, Trash2 } from '@lucide/vue'
import { GROUP_PROFILE_HINT, profileScope } from '@/lib/profiles/assignable'
import {
  OBLIGATION_ORDER,
  PROFILE_OBLIGATION_LABELS,
  PROFILE_VALUE_KIND_LABELS,
} from '@/lib/profiles/labels'
import { deriveEntityObligation, entityRulesToMode } from '@/lib/profiles/mode'
import { buildProfileCrate } from '@/lib/profiles/rocrate'
import { isRecord } from '@/lib/profiles/uri'
import { entityTypeLabel } from '@/lib/profiles/entityTypes'
import { cloneLiftNotes } from '@/lib/shacl/lift'
import type { MetadataProfile } from '@/data/types'
import type { ProfilePropertyRule } from '@/lib/profiles/types'
import { errorMessage, truncateMiddle } from '@/lib/utils'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ListSkeleton from '@/components/ui/ListSkeleton.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import { useFirstPaint } from '@/composables/useFirstPaint'

const route = useRoute()
const router = useRouter()
const {
  profiles,
  profileItems,
  currentUser,
  loading,
  bootstrapped,
  updateUserProfile,
  saving,
  loadRoCrate,
  loadProfileCrate,
  profileCrateParses,
  deleteMetadataDocument,
  fullCrates,
  refreshProfiles,
} = useAruna()

// Profiles can appear from other nodes or sessions; entering the tab
// revalidates in the background while the current set stays rendered.
onMounted(() => void refreshProfiles())
const showDelete = ref(false)
const deleteError = ref<string | null>(null)

const visibleProfiles = computed(() => profiles.value)
// A long list is searched by name and paged, never rendered whole.
const profileList = useLocalPicker(visibleProfiles, (profile) => `${profile.name} ${profile.description ?? ''}`)

// A persistent profile link names the document id; the list names profiles by their slug.
const selected = computed(() => {
  const asked = route.params.profileId as string
  const list = visibleProfiles.value
  return (asked && list.find((profile) => profile.documentId === asked)) || list.find((profile) => profile.id === (asked || list[0]?.id))
})
const selectedId = computed(() => selected.value?.id || (route.params.profileId as string) || '')
const isSelected = (profile: MetadataProfile) => selected.value?.id === profile.id && selected.value?.documentId === profile.documentId
const preferredId = computed(() => currentUser.value?.preferredProfileId ?? '')

// A slug that two profiles share is named by document id.
function routeId(profile: MetadataProfile) {
  const shared = profile.documentId && visibleProfiles.value.some((other) => other.id === profile.id && other.documentId !== profile.documentId)
  return shared ? profile.documentId! : profile.id
}

function select(profile: MetadataProfile) {
  router.push({ name: 'profile', params: { profileId: routeId(profile) } })
}

// WRITE on the owning group's metadata, as the dataset page asks; the node still decides.
const selectedGroup = computed(() => profileItems.value.find((entry) => entry.document_id === selected.value?.documentId)?.group_id ?? '')
const { canWriteMeta } = useGroupRights(() => selectedGroup.value)
const canEditSelected = computed(() => Boolean(selectedGroup.value) && canWriteMeta.value)
// A new profile is written into a group, which a viewer may only read.
const { writable } = useWorkflowGroups()

function openEdit(profile: MetadataProfile) {
  router.push({ name: 'profile-edit', params: { profileId: routeId(profile) } })
}

function openCreate() {
  router.push({ name: 'profile-new' })
}

// Opens the builder on this profile with the public choice preselected; the
// author still confirms it by saving.
function makePublic(profile: MetadataProfile) {
  router.push({ name: 'profile-edit', params: { profileId: routeId(profile) }, query: { visibility: 'public' } })
}

async function confirmDelete() {
  if (!selected.value?.documentId) return
  deleteError.value = null
  try {
    await deleteMetadataDocument(selected.value.documentId)
    showDelete.value = false
    router.push({ name: 'profiles' })
  } catch (err) {
    deleteError.value = errorMessage(err)
  }
}

async function setPreferred(id: string) {
  await updateUserProfile({ set_attributes: { 'ui.preferred_profile_path': `profiles/${id}` } })
}

// Profile list summaries can omit rule artifacts. Fetch the selected full crate
// once so stored SHACL-only profiles can be lifted and unsupported constraints
// can be presented. Failures stay explicit and Retry starts the same bounded
// materialization load again.
const loadingCrateIds = ref<Record<string, boolean>>({})
const loadedCrateIds = ref<Record<string, boolean>>({})
const profileLoadErrors = ref<Record<string, string>>({})
async function ensureFullProfile(profile: MetadataProfile | undefined, force = false) {
  if (!profile?.documentId) return
  const docId = profile.documentId
  if (loadingCrateIds.value[docId]) return
  if (!force && (profileCrateParses.value[docId] || loadedCrateIds.value[docId])) return
  loadingCrateIds.value = { ...loadingCrateIds.value, [docId]: true }
  const { [docId]: _cleared, ...otherErrors } = profileLoadErrors.value
  profileLoadErrors.value = otherErrors
  try {
    await loadProfileCrate(docId, { force })
    loadedCrateIds.value = { ...loadedCrateIds.value, [docId]: true }
  } catch (err) {
    profileLoadErrors.value = {
      ...profileLoadErrors.value,
      [docId]: errorMessage(err),
    }
  } finally {
    loadingCrateIds.value = { ...loadingCrateIds.value, [docId]: false }
  }
}
watch(selected, (profile) => { void ensureFullProfile(profile) }, { immediate: true })

const selectedProfileParse = computed(() => {
  const docId = selected.value?.documentId
  return docId ? profileCrateParses.value[docId] : undefined
})
const selectedLoadError = computed(() => {
  const docId = selected.value?.documentId
  return docId ? profileLoadErrors.value[docId] : undefined
})
const selectedHasRules = computed(() => Boolean(
  selected.value?.entityRules.length
    || selected.value?.propertyRules.length
    || selected.value?.schema
    || selected.value?.shapesText
    || selected.value?.customShapesText,
))
const selectedRuleState = computed(() => {
  const profile = selected.value
  const docId = profile?.documentId
  return profileRulesLoadState({
    loading: Boolean(docId && loadingCrateIds.value[docId]),
    unavailable: Boolean(selectedLoadError.value),
    complete: Boolean(profile && (!docId || selectedProfileParse.value || loadedCrateIds.value[docId])),
    hasRules: selectedHasRules.value,
  })
})
const selectedLoadingFull = computed(() => selectedRuleState.value === 'loading')
// Rule counts only count once the rules are in; loading or unavailable is never zero.
const rulesKnown = computed(() => selectedRuleState.value === 'ready' || selectedRuleState.value === 'empty')
// The list and the selected profile's rules paint together; switching the
// selection waits for its rules once, a later revalidation refreshes in place.
const painted = useFirstPaint(
  () => bootstrapped.value && !loading.value && !selectedLoadingFull.value,
  () => selectedId.value,
)
const additionalRequirements = computed(() => cloneLiftNotes(selectedProfileParse.value?.liftNotes ?? []))

function propertyCount(profile: MetadataProfile): number {
  return profile.entityRules.length
    ? profile.entityRules.reduce((sum, rule) => sum + rule.propertyRules.length, 0)
    : profile.propertyRules.length
}

// All property rules across every entity rule (fallback: the flat root-Dataset rules).
const allPropertyRules = computed<ProfilePropertyRule[]>(() => {
  const profile = selected.value
  if (!profile) return []
  return profile.entityRules.length
    ? profile.entityRules.flatMap((rule) => rule.propertyRules)
    : profile.propertyRules
})
const requiredPropertyCount = computed(() => allPropertyRules.value.filter((rule) => rule.obligation === 'MUST').length)
const recommendedPropertyCount = computed(() => allPropertyRules.value.filter((rule) => rule.obligation === 'SHOULD').length)
const OBLIGATION_ICON = { MUST: Asterisk, SHOULD: Lightbulb, MAY: CircleDashed } as const
const OBLIGATION_TONE = { MUST: 'royal', SHOULD: 'aqua', MAY: 'muted' } as const
// The properties by how much the profile asks for them, as the bar of the first card.
// The code names and schema addresses of the properties wait until someone asks for them.
const technical = ref(false)
const requiredNames = computed(() => (selected.value?.entityRules ?? []).flatMap((entity) => entity.propertyRules.filter((rule) => rule.obligation === 'MUST').map((rule) => `${rule.label} (${(entity.label || entityTypeLabel(entity.type)).toLowerCase()})`)).slice(0, 6).join(', '))
const tierShares = computed<Share[]>(() => [
  { label: 'Required', value: requiredPropertyCount.value, tone: 'royal' },
  { label: 'Recommended', value: recommendedPropertyCount.value, tone: 'aqua' },
  { label: 'Optional', value: allPropertyRules.value.length - requiredPropertyCount.value - recommendedPropertyCount.value, tone: 'muted' },
])
// A long description reads as its first line; the whole of it is behind the hint.
const LONG_DESCRIPTION = 120

// Entity-level obligation is derived (not stored): an entity type is required /
// recommended iff a MUST / SHOULD property references it via its entityTypes.
// `via` names the strongest referencing property so the header can explain it.
// The first kind of a profile starts open, the others wait for a click.
const toggledRules = ref<Set<string>>(new Set())
const isOpen = (id: string) => (entityRulesWithObligation.value[0]?.rule.id === id) !== toggledRules.value.has(id)
function toggleRules(id: string) {
  const next = new Set(toggledRules.value)
  if (!next.delete(id)) next.add(id)
  toggledRules.value = next
}
const entityRulesWithObligation = computed(() => {
  const entities = selected.value?.entityRules ?? []
  // Every crate has its root dataset, which no other entity has to name.
  return entities.map((rule) => ({ rule, ...deriveEntityObligation(rule.type, entities), ...(rule.type.endsWith('Dataset') && rule === entities[0] ? { obligation: 'MUST' as const } : {}) }))
})

function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

// Full-fidelity export (D1): the profile's stored crate carries mode + schema
// losslessly. Prefer the already-loaded crate; when it is not loaded yet, fetch it
// on demand (L9) rather than rebuilding with fabricated basics. Only if the fetch
// fails do we rebuild from the record's fields, and then omit datePublished /
// license (buildProfileCrate drops empty ones) instead of inventing them.
const downloadingCrate = ref(false)
async function downloadProfileCrate(profile: MetadataProfile) {
  let crate = profile.documentId ? fullCrates.value[profile.documentId] : undefined
  if (!(isRecord(crate) && Array.isArray(crate['@graph'])) && profile.documentId) {
    downloadingCrate.value = true
    try {
      crate = await loadRoCrate(profile.documentId)
    } catch {
      crate = undefined
    } finally {
      downloadingCrate.value = false
    }
  }
  const finalCrate =
    isRecord(crate) && Array.isArray(crate['@graph'])
      ? crate
      : buildProfileCrate({
          slug: profile.id,
          name: profile.name,
          description: profile.description,
          version: profile.version,
          datePublished: '',
          license: '',
          entityRules: profile.entityRules,
          importedMode: profile.mode ?? undefined,
          // An attached shapes.custom.ttl survives the best-effort rebuild too.
          customShapesText: profile.customShapesText,
        })
  downloadJson(finalCrate, `${profile.id}.crate.json`)
}

// Secondary export: the Describo/Crate-O mode file: form structure only. The
// verbatim imported mode when present, else generated from the entity rules.
function downloadModeFile(profile: MetadataProfile) {
  const mode =
    profile.mode ??
    entityRulesToMode(
      { name: profile.name, description: profile.description, version: profile.version ?? '' },
      profile.entityRules,
    )
  downloadJson(mode, `${profile.id}.mode.json`)
}

// SHACL export: the stored generated shapes (plus attached custom shapes when
// present) as .ttl files, so the profile's constraints are usable in any SHACL
// tool outside the portal.
function downloadShapes(profile: MetadataProfile) {
  const parts = [...new Set(
    [profile.shapesText, profile.customShapesText].filter((text): text is string => Boolean(text?.trim())),
  )]
  if (!parts.length) return
  const blob = new Blob([parts.join('\n\n')], { type: 'text/turtle' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${profile.id}.shapes.ttl`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

function groupByObligation(rules: ProfilePropertyRule[]) {
  return OBLIGATION_ORDER
    .map((obligation) => ({ obligation, rules: rules.filter((rule) => rule.obligation === obligation) }))
    .filter((group) => group.rules.length)
}

// Compact, human-readable constraint chips: only the ones that are actually set.
function constraintSummary(rule: ProfilePropertyRule): string[] {
  const parts: string[] = []
  if (rule.pattern) parts.push(`pattern ${rule.pattern}`)
  if (rule.minLength != null) parts.push(`min length ${rule.minLength}`)
  if (rule.maxLength != null) parts.push(`max length ${rule.maxLength}`)
  if (rule.minValue != null) parts.push(`min ${rule.minValue}`)
  if (rule.maxValue != null) parts.push(`max ${rule.maxValue}`)
  if (rule.stepValue != null) parts.push(`step ${rule.stepValue}`)
  if (rule.multipleValues) parts.push('multiple values')
  return parts
}
</script>

<template>
  <div>
    <PageHeader
      title="Profiles"
      description="A profile says which metadata a kind of dataset needs, and checks it."
      :docs="{ topic: 'profiles-conformance', section: 'Profiles define minimum requirements' }"
    >
      <template #actions>
        <Button v-if="writable.length" size="sm" @click="openCreate" :disabled="!currentUser">
          <Plus class="h-4 w-4" /> New profile
        </Button>
      </template>
    </PageHeader>

    <div v-if="!painted" class="w-full px-4 sm:px-6 grid gap-6 py-6 lg:grid-cols-[360px_1fr]">
      <ListSkeleton :rows="5" label="Loading profiles" />
      <div class="space-y-5">
        <SectionSkeleton :header="false" :lines="3" :tiles="3" />
        <SectionSkeleton :lines="4" />
      </div>
    </div>

    <div v-else class="w-full px-4 sm:px-6 grid gap-6 py-6 lg:grid-cols-[360px_1fr]">
      <aside aria-labelledby="profiles-list-heading">
        <SectionHeading id="profiles-list-heading" title="All profiles" :icon="ListChecks" :count="String(visibleProfiles.length)" info="Profiles are RO-Crate datasets stored under profiles/.">
        </SectionHeading>
        <Input v-if="visibleProfiles.length > 10" v-model="profileList.query.value" type="search" class="mb-2 h-8 text-xs" placeholder="Find a profile" aria-label="Find a profile" />
        <div class="surface overflow-hidden">
        <ul v-if="visibleProfiles.length" class="divide-y divide-border-subtle">
          <li v-for="profile in profileList.items.value" :key="profile.documentId ?? profile.id">
            <button
              type="button"
              :aria-current="isSelected(profile) ? 'true' : undefined"
              class="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/30"
              :class="isSelected(profile) ? 'bg-primary/[0.09] shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.16)]' : ''"
              @click="select(profile)"
            >
              <IconTile :icon="ListChecks" tone="aqua" size="sm" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5">
                  <span class="truncate text-sm font-medium text-foreground">{{ profile.name }}</span>
                  <Star v-if="preferredId === profile.id" class="h-3.5 w-3.5 shrink-0 text-status-warn" fill="currentColor" aria-label="Your default" />
                </div>
                <div class="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                  <span>{{ profileScope(profile) }}, {{ propertyCount(profile) }} properties</span>
                </div>
                <p v-if="profile.description && visibleProfiles.length > 1" class="mt-1 line-clamp-2 text-xs text-muted-foreground/90">{{ profile.description }}</p>
              </div>
            </button>
          </li>
        </ul>
        <div v-else class="p-8 text-center text-xs text-muted-foreground">
          No visible profiles under <code>profiles/</code>.
        </div>
        <button v-if="visibleProfiles.length < 3 && writable.length && currentUser" type="button" class="m-3 flex w-[calc(100%-1.5rem)] items-center gap-3 rounded-lg border border-dashed border-border px-3 py-3 text-left text-[13px] text-muted-foreground transition-colors hover:border-aruna-sky/50 hover:text-foreground" @click="openCreate">
          <Plus class="size-4 shrink-0 text-primary" aria-hidden="true" /> Make a profile for the data of your group
        </button>
        <ListPager v-if="profileList.total.value > 10" v-model:page="profileList.page.value" v-model:page-size="profileList.pageSize.value" :total="profileList.total.value" class="border-t border-border-subtle" />
        </div>
      </aside>

      <section v-if="selected" class="space-y-5">
        <div class="surface p-5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="flex min-w-0 items-start gap-4">
              <IconTile :icon="ListChecks" tone="aqua" />
              <div class="min-w-0">
                <h2 class="type-section-title">{{ selected.name }}</h2>
                <div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  <span>{{ selected.domain }}, {{ profileScope(selected) }}</span>
                </div>
                <p v-if="selected.description" class="mt-2 max-w-3xl text-sm text-muted-foreground">{{ selected.description }}</p>
                <p v-if="!selected.managed && !selected.builtIn" class="mt-1 max-w-3xl text-xs text-muted-foreground">
                  {{ GROUP_PROFILE_HINT }}
                </p>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                v-if="canEditSelected"
                variant="outline"
                size="sm"
                :disabled="selectedLoadingFull"
                title="Edit this profile's rules and details in the builder"
                @click="openEdit(selected)"
              >
                <Pencil class="h-3.5 w-3.5" /> Edit
              </Button>
              <Button
                v-if="canEditSelected && !selected.managed && !selected.builtIn"
                variant="outline"
                size="sm"
                @click="makePublic(selected)"
              >
                <Globe class="h-3.5 w-3.5" /> Make public
              </Button>
              <Button
                v-if="canEditSelected"
                variant="outline"
                size="sm"
                class="text-destructive hover:text-destructive"
                @click="deleteError = null; showDelete = true"
              >
                <Trash2 class="h-3.5 w-3.5" /> Delete
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger as-child>
                  <Button variant="outline" size="sm"><Download class="h-3.5 w-3.5" /> Download <ChevronDown class="h-3.5 w-3.5" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" class="w-64">
                  <DropdownMenuItem :disabled="downloadingCrate" @click="downloadProfileCrate(selected)">
                    <Download class="h-3.5 w-3.5" /> {{ downloadingCrate ? 'Preparing…' : 'Profile RO-Crate' }}
                  </DropdownMenuItem>
                  <DropdownMenuItem @click="downloadModeFile(selected)"><Download class="h-3.5 w-3.5" /> Mode file (Describo/Crate-O)</DropdownMenuItem>
                  <DropdownMenuItem v-if="selected.shapesText || selected.customShapesText" @click="downloadShapes(selected)">
                    <Download class="h-3.5 w-3.5" /> SHACL shapes
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button v-if="currentUser && preferredId !== selected.id" variant="outline" size="sm" :disabled="saving" @click="setPreferred(selected.id)">
                <Star class="h-3.5 w-3.5" /> Set as my default
              </Button>
              <span v-else-if="preferredId === selected.id" class="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                <Star class="h-3.5 w-3.5 text-status-warn" fill="currentColor" /> Your default
              </span>
            </div>
          </div>
          <div v-if="rulesKnown || selected.suggestedKeywords.length || selected.usedCount !== undefined" class="mt-5 space-y-3 border-t border-border-subtle pt-4">
            <div v-if="rulesKnown">
              <p class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
                <span><b class="font-medium text-foreground">{{ requiredPropertyCount }}</b> required</span>
                <span v-if="recommendedPropertyCount"><b class="font-medium text-foreground">{{ recommendedPropertyCount }}</b> recommended</span>
                <span v-if="allPropertyRules.length > requiredPropertyCount + recommendedPropertyCount"><b class="font-medium text-foreground">{{ allPropertyRules.length - requiredPropertyCount - recommendedPropertyCount }}</b> optional</span>
                <span v-if="selected.usedCount !== undefined"><b class="font-medium text-foreground">{{ selected.usedCount }}</b> datasets use it</span>
                <InfoHint label="Properties this profile leaves out stay allowed unless a closed SHACL rule says otherwise." name="About the properties" />
              </p>
              <ShareBar :parts="tierShares" class="mt-2 max-w-xl" />
              <p v-if="requiredNames" class="mt-2 text-[13px] text-foreground">Required: {{ requiredNames }}</p>
            </div>
            <p v-if="selected.suggestedKeywords.length" class="flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">Keywords <span v-for="keyword in selected.suggestedKeywords.slice(0, 6)" :key="keyword" class="chip">{{ keyword }}</span></p>
          </div>
        </div>

        <SectionHeading v-if="rulesKnown && selected.entityRules.length" title="What it asks for" :icon="ListTodo" :level="3" class="!mb-0 pt-3">
          <template #actions>
          <label class="flex items-center gap-2 text-[13px] text-muted-foreground"><Switch v-model:checked="technical" aria-label="Show technical names" /> Technical names</label>
          </template>
        </SectionHeading>

        <Spinner v-if="selectedLoadingFull" label="Preparing profile rules…" show-label class="px-1" />

        <Notice
          v-else-if="selectedRuleState === 'unavailable'"
          tone="error"
          title="Profile rules are unavailable."
          class="px-5 py-4"
        >
          <p class="mt-1">{{ selectedLoadError }}</p>
          <p class="mt-1">The profile may still be materializing. Retry runs the same bounded preparation check again.</p>
          <Button variant="outline" size="sm" class="mt-3" @click="ensureFullProfile(selected, true)">Retry</Button>
        </Notice>

        <section v-if="selectedRuleState === 'ready' && additionalRequirements.length" class="surface space-y-2 p-5">
          <div>
            <h3 class="text-sm font-semibold text-foreground">Additional requirements</h3>
            <p class="mt-0.5 text-xs text-muted-foreground">Read-only SHACL requirements retained for authoritative validation.</p>
          </div>
          <LiftNotesPanel :notes="additionalRequirements" attached />
        </section>

        <!-- Grouped entity-rule sections: what entities this profile expects and how they must be described. -->
        <template v-if="selectedRuleState !== 'unavailable' && selected.entityRules.length">
          <div v-for="entry in entityRulesWithObligation" :key="entry.rule.id" class="surface overflow-hidden">
            <h3>
              <button type="button" class="flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" :aria-expanded="isOpen(entry.rule.id)" @click="toggleRules(entry.rule.id)">
                <IconTile :icon="OBLIGATION_ICON[entry.obligation]" :tone="OBLIGATION_TONE[entry.obligation]" size="sm" />
                <span class="min-w-0 flex-1">
                  <span class="flex flex-wrap items-baseline gap-x-2">
                    <span class="type-card-title">{{ entry.rule.label || entityTypeLabel(entry.rule.type) }}</span>
                    <code v-if="technical && entry.rule.label && entry.rule.label.toLowerCase() !== entityTypeLabel(entry.rule.type).toLowerCase()" class="hash">{{ entityTypeLabel(entry.rule.type) }}</code>
                    <!-- Derived obligation is explained by the property that references this type. -->
                    <span v-if="technical && entry.via" class="text-xs text-muted-foreground">via {{ entry.via.valueName }}</span>
                  </span>
                  <span class="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground">{{ [`${PROFILE_OBLIGATION_LABELS[entry.obligation].label}.`, entry.rule.description].filter(Boolean).join(' ') }}</span>
                </span>
                <span class="shrink-0 text-xs tabular-nums text-muted-foreground max-sm:hidden">{{ entry.rule.propertyRules.length }} {{ entry.rule.propertyRules.length === 1 ? 'property' : 'properties' }}</span>
                <ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform" :class="isOpen(entry.rule.id) ? 'rotate-180' : ''" aria-hidden="true" />
              </button>
            </h3>

            <template v-if="isOpen(entry.rule.id)">
            <div v-if="entry.rule.propertyRules.length" class="border-t border-border-subtle">
              <div v-for="group in groupByObligation(entry.rule.propertyRules)" :key="group.obligation">
                <h4 class="flex items-center gap-2 px-5 pb-1 pt-4 text-sm font-semibold text-foreground">
                  <component :is="OBLIGATION_ICON[group.obligation]" class="size-4" :class="{ MUST: 'text-primary', SHOULD: 'text-cyan-700 dark:text-aruna-aqua', MAY: 'text-muted-foreground' }[group.obligation]" aria-hidden="true" />
                  {{ PROFILE_OBLIGATION_LABELS[group.obligation].label }}
                  <span class="font-normal tabular-nums text-muted-foreground">{{ group.rules.length }}</span>
                  <InfoHint :label="PROFILE_OBLIGATION_LABELS[group.obligation].help" :name="`About ${PROFILE_OBLIGATION_LABELS[group.obligation].label}`" />
                </h4>
                <ul class="divide-y divide-border-subtle border-b border-border-subtle">
                  <li v-for="rule in group.rules" :key="rule.id" class="px-5 py-3">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-sm font-medium text-foreground">{{ rule.label }}</span>
                      <code v-if="technical" class="hash rounded bg-muted px-1.5 py-0.5 text-foreground/70">{{ rule.valueName }}</code>
                      <span class="text-xs text-muted-foreground">{{ PROFILE_VALUE_KIND_LABELS[rule.kind] }}</span>
                      <!-- Absolute property term URI (mode input `id`), shortened; an
                           http(s) term IRI is a link to its vocabulary definition. -->
                      <ExternalLink
                        v-if="technical && rule.propertyUri"
                        :href="rule.propertyUri"
                        :label="truncateMiddle(rule.propertyUri.replace(/^https?:\/\//, ''), 20, 20)"
                        :show-icon="false"
                        class="align-middle font-mono text-xs text-muted-foreground hover:text-primary sm:ml-auto"
                        :title="rule.propertyUri"
                      />
                    </div>
                    <p v-if="rule.description" class="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
                      <span :class="rule.description.length > LONG_DESCRIPTION ? 'truncate' : ''">{{ rule.description }}</span>
                      <InfoHint v-if="rule.description.length > LONG_DESCRIPTION" :label="rule.description" :name="`About ${rule.label}`" />
                    </p>
                    <!-- What else the profile says of the value, as one plain line. -->
                    <p
                      v-if="(rule.kind === 'entity' && rule.entityTypes?.length) || rule.example || rule.enumOptions?.length || constraintSummary(rule).length"
                      class="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground"
                    >
                      <span v-if="rule.kind === 'entity' && rule.entityTypes?.length">References {{ rule.entityTypes.map(entityTypeLabel).join(', ') }}</span>
                      <span v-if="rule.example" class="font-mono">e.g. {{ rule.example }}</span>
                      <span v-if="rule.enumOptions?.length">One of {{ rule.enumOptions.join(', ') }}</span>
                      <span v-if="constraintSummary(rule).length">{{ constraintSummary(rule).join(', ').replace(/^./, (first) => first.toUpperCase()) }}</span>
                    </p>
                  </li>
                </ul>
              </div>
            </div>
            <EmptyState v-else compact bare :icon="ListChecks" title="No property rules defined for this entity type." />
            </template>
          </div>
        </template>

        <EmptyState
          v-else-if="selectedRuleState === 'ready' && (selected.shapesText || selected.customShapesText)"
          title="No editable controls could be generated"
          description="The retained SHACL requirements still apply during validation."
        />
        <EmptyState v-else-if="selectedRuleState === 'empty'" title="No rules are defined for this profile" />
      </section>

      <EmptyState v-else title="Select a visible profile" />
    </div>

    <Dialog :open="showDelete" @update:open="(value: boolean) => (showDelete = value)">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="Trash2" danger>Delete metadata profile</DialogTitle>
          <DialogDescription>
            Deletes <span class="font-medium text-foreground">{{ selected?.name }}</span> and its RO-Crate from the catalog. Published files are not touched.
          </DialogDescription>
        </DialogHeader>
        <Notice v-if="deleteError" tone="error">{{ deleteError }}</Notice>
        <DialogFooter>
          <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
          <Button variant="destructive" :disabled="saving" @click="confirmDelete">{{ saving ? 'Deleting…' : 'Delete' }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

  </div>
</template>
