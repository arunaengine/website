<script setup lang="ts">
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import { useLocalPicker } from '@/composables/usePicker'
import Avatar from '@/components/ui/Avatar.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import IconTile from '@/components/ui/IconTile.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionRow from '@/components/settings/SectionRow.vue'
import ThemePreview from '@/components/settings/ThemePreview.vue'
import DevicesPanel from '@/components/onboarding/DevicesPanel.vue'
import SessionsPanel from '@/components/settings/SessionsPanel.vue'
import S3SessionsPanel from '@/components/settings/S3SessionsPanel.vue'
import FileServerPanel from '@/components/mounts/FileServerPanel.vue'
import FeatureSettings from '@/components/settings/FeatureSettings.vue'
import AssistantProviders from '@/components/settings/AssistantProviders.vue'
import VaultSettings from '@/components/settings/VaultSettings.vue'
import SharedLinksPanel from '@/components/settings/SharedLinksPanel.vue'
import NotificationChannels from '@/components/settings/NotificationChannels.vue'
import McpConnect from '@/components/settings/McpConnect.vue'
import LinkAccount from '@/components/federation/LinkAccount.vue'
import LinkedLogins from '@/components/federation/LinkedLogins.vue'
import ProviderLinks from '@/components/auth/ProviderLinks.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DiscardDraftConfirm from '@/components/ui/DiscardDraftConfirm.vue'
import { isAssignableProfile, PROFILE_SCOPE_REASON, profileKey, profileNamed } from '@/lib/profiles/assignable'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import { useTheme, type ThemeMode } from '@/composables/useTheme'
import { useAruna } from '@/composables/useAruna'
import { useRefresh } from '@/composables/useRefresh'
import { useFirstPaint } from '@/composables/useFirstPaint'
import { useRouteTab } from '@/composables/useRouteTab'
import { useAuth } from '@/composables/useAuth'
import { homeRealmLabel } from '@/composables/useFederation'
import { useWatches } from '@/composables/useWatches'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { onBeforeRouteLeave, RouterLink } from 'vue-router'
import { apiOrigin } from '@/lib/api'
import { isDesktop } from '@/lib/desktop'
import { errorMessage, formatNumber } from '@/lib/utils'
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { Bell, Check, ChevronDown, ChevronRight, CircleSlash2, Eye, KeyRound, Laptop, Link2, ListChecks, Lock, LogIn, Monitor, Moon, Palette, Save, Sparkles, Sun, Unplug, UserRound } from '@lucide/vue'
import { SETTINGS_TAB_ANCHORS } from '@/components/layout/nav'
import { asyncChunkError } from '@/lib/chunk-recovery'

// The desktop's tools, keys and program setup; the web never loads them.
const ConnectTools = defineAsyncComponent({
  loader: () => import('@/components/settings/ConnectTools.vue'),
  onError: asyncChunkError,
})
const desktop = isDesktop()

const {
  apiBaseUrl,
  authToken,
  currentUser,
  nodeInfo,
  userInfo,
  myGroups,
  profiles,
  realm,
  authError,
  bootstrapped,
  loading,
  sessionEpoch,
  saving,
  refresh,
  setAuthToken,
  setApiBaseUrl,
  updateUserProfile,
} = useAruna()
const { requestSignIn, isAuthenticated, authPending, stage, stageError } = useAuth()
// Account-dependent panels paint together with the shared session bootstrap;
// later refreshes update the rendered tab in place.
const painted = useFirstPaint(
  () => bootstrapped.value && !loading.value && !authPending.value,
  () => String(sessionEpoch.value),
)
// Optimistic until a watch request answers 404/403 (mirrors the bell's probe).
const { available: watchesAvailable, watches, listLoaded: watchesRead, ensureLoaded: readWatches } = useWatches()
const { shown } = usePortalFeatures()

const settingsTabs = [
  { id: 'profile', label: 'Account', icon: UserRound },
  { id: 'access', label: 'Access', icon: KeyRound },
  { id: 'devices', label: 'Devices', icon: Laptop },
  { id: 'links', label: 'Shared links', icon: Link2 },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'assistant', label: 'Assistant', icon: Sparkles },
  { id: 'keys', label: 'Vault', icon: Lock },
  { id: 'appearance', label: 'Appearance', icon: Palette },
] as const
// Links and bookmarks still carry the ids of the tabs merged into `access`.
const legacyTabs: Record<string, string> = { sessions: 'access', connection: 'access' }
const routeTab = useRouteTab(
  [...settingsTabs.map((entry) => entry.id), ...Object.keys(legacyTabs)],
  'profile',
)
const tab = computed({
  get: () => legacyTabs[routeTab.value] ?? routeTab.value,
  set: (next: string) => (routeTab.value = next),
})
// The docs button stands on every tab and follows it.
const TAB_DOCS: Record<string, { topic: string; section?: string }> = {
  profile: { topic: 'portal-tour' },
  access: { topic: 'storage-access' },
  devices: { topic: 'realm-nodes-groups', section: 'Nodes and the realm' },
  links: { topic: 'upload-data', section: 'Share with a link' },
  assistant: { topic: 'assistant' },
  notifications: { topic: 'portal-tour', section: 'The top bar' },
  keys: { topic: 'assistant', section: 'Where your provider keys are kept' },
  appearance: { topic: 'portal-tour', section: 'The sidebar' },
}

// One refresh in the header reads the page and every panel's list again.
const panelRevision = ref(0)
const { busy: refreshBusy, refresh: onRefresh } = useRefresh(() => {
  panelRevision.value++
  return refresh()
})
const apiBaseDraft = ref(apiBaseUrl.value)
const tokenDraft = ref(authToken.value)
watch(authToken, (token) => (tokenDraft.value = token))
const onboardingSecret = ref('')
const signingIn = computed(() => stage.value === 'redirecting')

function startSignIn() {
  void requestSignIn({ onboardingSecret: onboardingSecret.value, redirectTo: '/app/settings' })
}
const identityOpen = ref(false)
// The home realm of a visitor, which alone holds and changes the profile; null for an account of this realm.
const homeRealm = computed(() => (currentUser.value ? homeRealmLabel(currentUser.value.id, realm.value.id) : null))
const name = ref('')
const email = ref('')
const affiliation = ref('')
const orcid = ref('')
const visibility = ref<Record<string, boolean>>({})
// The node sets reserved attributes itself and refuses a whole save that names one (update_user.rs).
const RESERVED = 'aruna-engine.org/'
const profileFields = computed(() => [...new Set([
  'name', 'email', 'affiliation', 'orcid',
  ...Object.keys(userInfo.value?.user.attributes ?? {}).filter((key) =>
    !key.startsWith('ui.') && !key.startsWith('profile.visibility.') && !key.startsWith(RESERVED)),
])])
const accountFields = [
  { key: 'name', value: name, placeholder: '' },
  { key: 'email', value: email, placeholder: '' },
  { key: 'affiliation', value: affiliation, placeholder: '' },
  { key: 'orcid', value: orcid, placeholder: '0000-0000-0000-0000' },
]
// Attributes a node or an admin added have no input here, only their visibility.
const otherFields = computed(() => profileFields.value.filter((key) => !accountFields.some((field) => field.key === key)))
const fieldLabels: Record<string, string> = { name: 'Full name', email: 'Email', affiliation: 'Affiliation', orcid: 'ORCID' }
function fieldPublic(key: string): boolean {
  const value = userInfo.value?.user.attributes?.[`profile.visibility.${key}`]
  return value === undefined ? key === 'name' : value === 'public'
}
// Reseed drafts only when the stored values change, not on every profile refresh.
const storedVisibility = () =>
  [userInfo.value?.user.user_id, ...profileFields.value.map((key) => `${key}=${fieldPublic(key)}`)].join('\n')
watch(storedVisibility, () => {
  visibility.value = Object.fromEntries(profileFields.value.map((key) => [key, fieldPublic(key)]))
}, { immediate: true })
const preferredProfileId = ref('')
// An older setting holds a path name, which counts only where one profile has it.
const storedDefault = computed(() => {
  const stored = currentUser.value?.preferredProfileId ?? ''
  const named = profileNamed(profiles.value, stored)
  return named ? profileKey(named) : stored
})
const defaultError = ref<string | null>(null)
const profileMessage = ref<string | null>(null)
const profileError = ref<string | null>(null)

const storedProfile = () => {
  const user = currentUser.value
  return [user?.id, user?.name, user?.email, user?.affiliation, user?.orcid].join('\n')
}
watch(storedProfile, () => {
  const user = currentUser.value
  name.value = user?.name ?? ''
  email.value = user?.email ?? ''
  affiliation.value = user?.affiliation ?? ''
  orcid.value = user?.orcid ?? ''
}, { immediate: true })
watch(() => [currentUser.value?.id, storedDefault.value].join('\n'), () => {
  preferredProfileId.value = storedDefault.value
}, { immediate: true })
watch(preferredProfileId, () => {
  defaultError.value = null
})

// The row of the watched resources says how many there are.
watch([() => tab.value === 'notifications', watchesAvailable], ([open, available]) => {
  if (open && available) void readWatches()
}, { immediate: true })

const profileDirty = computed(() => {
  const user = currentUser.value
  if (!user) return false
  return (
    profileFields.value.some((key) => visibility.value[key] !== fieldPublic(key)) ||
    name.value !== (user.name ?? '') ||
    email.value !== (user.email ?? '') ||
    affiliation.value !== (user.affiliation ?? '') ||
    orcid.value !== (user.orcid ?? '')
  )
})

// Editing again invalidates the last save/error feedback.
watch(profileDirty, (dirty) => {
  if (dirty) {
    profileMessage.value = null
    profileError.value = null
  }
})

const defaultDirty = computed(() => Boolean(currentUser.value) && preferredProfileId.value !== storedDefault.value)
const preferredProfile = computed(() => profiles.value.find((profile) => profileKey(profile) === preferredProfileId.value))

// Only a profile a dataset of yours could actually declare can be the default;
// the editor would silently ignore any other one.
const defaultProfiles = computed(() => profiles.value.filter((profile) =>
  isAssignableProfile(profile) || myGroups.value.some((group) => isAssignableProfile(profile, group.id))))
const hiddenProfiles = computed(() => profiles.value.length - defaultProfiles.value.length)
// A long list of usable profiles is searched by name and paged, never rendered whole.
const profileChoices = useLocalPicker(defaultProfiles, (profile) => profile.name)

// Swagger UI is served from the API root, not under /api/v1, and not from the
// portal origin, which is a separate listener when the node splits the two.
const swaggerUrl = computed(() => {
  let origin = apiOrigin(apiBaseUrl.value)
  const restUrl = nodeInfo.value?.services.interfaces.rest.url
  if (restUrl) {
    try {
      origin = new URL(restUrl).origin
    } catch {
      // keep the API origin
    }
  }
  return `${origin}/swagger-ui`
})

function saveConnection() {
  const previousBaseUrl = apiBaseUrl.value
  // The shell owns the base in the desktop app; the draft would be stale.
  if (!isDesktop()) setApiBaseUrl(apiBaseDraft.value)
  // Changing endpoint resets the session; authenticate explicitly after the
  // new endpoint's public realm information has loaded.
  if (apiBaseUrl.value === previousBaseUrl) setAuthToken(tokenDraft.value)
  void refresh()
}

async function saveProfile() {
  profileMessage.value = null
  profileError.value = null
  // Only what changed is sent, so an older page writes no other field back.
  const user = currentUser.value
  const edited = [['email', email.value, user?.email], ['affiliation', affiliation.value, user?.affiliation], ['orcid', orcid.value, user?.orcid]]
    .filter(([, value, stored]) => value !== (stored ?? '')) as [string, string][]
  try {
    await updateUserProfile({
      ...(name.value === (user?.name ?? '') ? {} : { name: name.value }),
      set_attributes: Object.fromEntries([
        ...profileFields.value
          .filter((key) => visibility.value[key] !== fieldPublic(key))
          .map((key) => [`profile.visibility.${key}`, visibility.value[key] ? 'public' : 'private']),
        ...edited.filter(([, value]) => value),
      ]),
      remove_attributes: edited.filter(([, value]) => !value).map(([key]) => key),
    })
    profileMessage.value = 'Saved.'
  } catch (err) {
    profileError.value = errorMessage(err)
  }
}

async function saveDefault() {
  defaultError.value = null
  try {
    await updateUserProfile(
      preferredProfileId.value
        ? { set_attributes: { 'ui.preferred_profile_path': `profiles/${preferredProfileId.value}` } }
        : { remove_attributes: ['ui.preferred_profile_path'] },
    )
  } catch (err) {
    defaultError.value = errorMessage(err)
  }
}

// Profile fields that are not saved would be gone with the page, so leaving it asks first.
const confirmLeave = ref(false)
let leave: ((go: boolean) => void) | null = null
const unsaved = () => profileDirty.value || defaultDirty.value
onBeforeRouteLeave(() => {
  if (!unsaved()) return true
  leave?.(false)
  confirmLeave.value = true
  return new Promise<boolean>((resolve) => (leave = resolve))
})
function answerLeave(go: boolean) {
  confirmLeave.value = false
  leave?.(go)
  leave = null
}
function warnUnload(event: BeforeUnloadEvent) {
  if (unsaved()) event.preventDefault()
}
onMounted(() => {
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', warnUnload)
})
onUnmounted(() => {
  if (typeof window !== 'undefined') window.removeEventListener('beforeunload', warnUnload)
})

const themeOptions: Array<{ id: ThemeMode; title: string; icon: unknown }> = [
  { id: 'light', title: 'Light', icon: Sun },
  { id: 'dark', title: 'Dark', icon: Moon },
  { id: 'system', title: 'System', icon: Monitor },
]
const { mode: appearance, resolved: resolvedTheme, setTheme } = useTheme()
</script>

<template>
  <div>
    <PageHeader title="Settings" :docs="TAB_DOCS[tab]">
      <template #actions>
        <RefreshButton :busy="refreshBusy" @click="onRefresh" />
      </template>
    </PageHeader>

    <Tabs v-model="tab" side>
      <div class="w-full page-x pt-6 lg:h-full lg:pr-0 lg:contain-size">
        <TabsList aria-label="Settings sections" :picker="settingsTabs.map((entry) => ({ value: entry.id, label: entry.label, icon: entry.icon }))">
          <TabsTrigger
            v-for="entry in settingsTabs"
            :key="entry.id"
            :value="entry.id"
            :icon="entry.icon"
            :data-tour="SETTINGS_TAB_ANCHORS[entry.id]"
          >
            {{ entry.label }}
          </TabsTrigger>
        </TabsList>
      </div>

      <div v-if="!painted" class="w-full page-x space-y-8 py-6">
        <SectionSkeleton :lines="4" />
        <SectionSkeleton :lines="3" />
      </div>

      <template v-else>
      <TabsContent value="access" class="w-full page-x mt-0 min-w-0 space-y-8 py-6">
        <ConnectTools v-if="desktop" />
        <section v-if="authPending || !isAuthenticated" class="surface">
          <!-- While the stored session restores, show a placeholder instead of
               flashing "Not signed in" plus a Sign in button. -->
          <div v-if="authPending" class="flex items-center justify-between gap-3 border-b border-border-subtle px-5 py-4">
            <div class="min-w-0 flex-1 space-y-1.5">
              <Skeleton class="h-4 w-44" />
              <Skeleton class="h-3 w-64" />
            </div>
          </div>
          <!-- Signed in, the sessions panel below already names this browser's
               session and revoking it is the sign-out. -->
          <div v-else-if="!isAuthenticated" class="flex items-center justify-between gap-3 border-b border-border-subtle px-5 py-4">
            <div class="text-sm">
              <div class="font-medium text-foreground">Not signed in</div>
              <div class="text-xs text-muted-foreground">Public endpoints only, sign in to manage data.</div>
            </div>
            <Button size="sm" :disabled="signingIn" @click="startSignIn"><LogIn class="h-3.5 w-3.5" /> Sign in</Button>
          </div>
        </section>

        <SessionsPanel :refresh-revision="panelRevision" />

        <!-- The desktop lists every long-lived key above, with the place it works. -->
        <S3SessionsPanel :keys="shown('s3-keys') && !desktop" :refresh-revision="panelRevision" />
        <FileServerPanel :refresh-revision="panelRevision" />
        <!-- API address, bearer token, identity and the API reference, folded away. -->
        <details data-section-row class="surface group/api overflow-hidden [[data-section-row]+&]:rounded-t-none">
          <summary class="flex cursor-pointer list-none items-center gap-3 px-5 py-3 text-sm font-medium text-foreground hover:bg-muted/40">
            <IconTile :icon="Unplug" size="sm" />
            <span class="flex-1">API connection</span><ChevronDown class="size-4 text-muted-foreground transition-transform group-open/api:rotate-180" aria-hidden="true" />
          </summary>
          <div class="border-t border-border-subtle">
          <div v-if="isAuthenticated && userInfo" class="border-b border-border-subtle px-5 py-3">
            <button
              type="button"
              class="flex w-full items-center gap-3 text-left text-sm font-medium text-foreground"
              :aria-expanded="identityOpen"
              @click="identityOpen = !identityOpen"
            >
              <span class="flex-1">Identity details</span>
              <ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform" :class="identityOpen ? 'rotate-180' : ''" aria-hidden="true" />
            </button>
            <div v-if="identityOpen" class="mt-2 flex items-start gap-2 rounded-md border border-border bg-muted/30 px-3 py-2">
              <div class="min-w-0 flex-1">
                <div class="text-xs font-semibold text-muted-foreground">Full user identity</div>
                <code class="mt-0.5 block break-all font-mono text-xs leading-relaxed text-foreground/80">{{ userInfo.user.user_id }}</code>
              </div>
              <CopyButton :value="userInfo.user.user_id" label="Copy user identity" />
            </div>
          </div>
          <div v-if="!isAuthenticated && !authPending" class="grid gap-5 border-b border-border-subtle p-5 md:grid-cols-2">
            <div>
              <label for="settings-onboarding" class="text-xs font-medium text-foreground">Onboarding secret (first admin, optional)</label>
              <Input id="settings-onboarding" v-model="onboardingSecret" class="mt-1" type="password" placeholder="Paste onboarding secret" />
              <p class="mt-1 text-xs text-muted-foreground">Only for the first user on a fresh node, claims the realm admin role. Applied on the next sign-in.</p>
            </div>
            <div>
              <label for="settings-token-signin" class="text-xs font-medium text-foreground">Existing API token (advanced)</label>
              <Input id="settings-token-signin" v-model="tokenDraft" class="mt-1" type="password" placeholder="Paste Aruna token" />
              <p class="mt-1 text-xs text-muted-foreground">Skip single sign-on and authenticate with a previously issued token, then Apply connection.</p>
            </div>
          </div>
          <div class="grid gap-5 p-5 md:grid-cols-2">
            <div>
              <template v-if="!isDesktop()">
                <label for="settings-api-base" class="text-xs font-medium text-foreground">API base URL</label>
                <Input id="settings-api-base" v-model="apiBaseDraft" class="mt-1" placeholder="/api/v1" />
              </template>
              <a :href="swaggerUrl" target="_blank" rel="noopener" class="mt-2 inline-block text-xs text-primary hover:underline">
                API reference
              </a>
            </div>
            <div v-if="isAuthenticated">
              <label for="settings-token" class="text-xs font-medium text-foreground">Bearer token (advanced)</label>
              <Input id="settings-token" v-model="tokenDraft" class="mt-1" type="password" placeholder="Paste Aruna token" />
              <p class="mt-1 text-xs text-muted-foreground">Filled automatically by sign-in; paste a token here to authenticate manually.</p>
            </div>
          </div>
          <div class="flex items-center justify-between gap-3 border-t border-border-subtle px-5 py-3">
            <div class="text-xs" :class="authError || stageError ? 'text-status-warn' : 'text-muted-foreground'">
              {{ stageError || authError || '' }}
            </div>
            <Button size="sm" variant="outline" @click="saveConnection">Apply connection</Button>
          </div>
          </div>
        </details>

      </TabsContent>

      <TabsContent value="devices" class="w-full page-x mt-0 min-w-0 space-y-8 py-6">
        <DevicesPanel :refresh-revision="panelRevision" />
      </TabsContent>

      <TabsContent value="links" class="w-full page-x mt-0 min-w-0 space-y-8 py-6">
        <SharedLinksPanel :refresh-revision="panelRevision" />
      </TabsContent>

      <TabsContent value="profile" class="w-full page-x mt-0 min-w-0 space-y-8 py-6">
        <LinkAccount />
        <section aria-label="Account">
          <div class="surface">
          <div v-if="!currentUser" class="px-5 py-5 text-sm text-muted-foreground">Sign in to manage your account</div>
          <div v-else-if="homeRealm" class="px-5 py-5 text-sm text-muted-foreground" data-visitor-profile>Your profile is kept in {{ homeRealm }}. Change it there.</div>
          <template v-else>
          <div class="flex gap-5 p-5 max-sm:flex-col">
            <Avatar :user="currentUser" size="lg" class="sm:mt-5 sm:size-14 sm:text-lg" />
            <div class="grid min-w-0 flex-1 gap-5 md:grid-cols-2">
              <div v-for="field in accountFields" :key="field.key">
                <div class="flex items-center justify-between gap-3">
                  <label :for="`settings-${field.key}`" class="text-xs font-medium text-foreground">{{ fieldLabels[field.key] }}</label>
                  <label class="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <input v-model="visibility[field.key]" type="checkbox" :aria-label="`Make ${fieldLabels[field.key]} public`" class="size-3.5! rounded-[4px]!" :disabled="saving" /> Public
                  </label>
                </div>
                <Input :id="`settings-${field.key}`" v-model="field.value.value" :placeholder="field.placeholder" class="mt-1.5" :disabled="saving" />
              </div>
              <p class="-mt-2 type-secondary md:col-span-2">Admins see all fields</p>
            </div>
          </div>
          <div v-if="otherFields.length" class="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border-subtle px-5 py-4">
            <span class="text-sm font-medium text-foreground">Other public fields</span>
            <label v-for="field in otherFields" :key="field" class="flex items-center gap-2 text-sm">
              <input v-model="visibility[field]" type="checkbox" :aria-label="`Make ${field} public`" :disabled="saving" /> {{ field }}
            </label>
          </div>
          <div class="flex flex-wrap items-center gap-3 border-t border-border-subtle px-5 py-3">
            <Button variant="outline" size="sm" as-child>
              <RouterLink :to="{ name: 'user', params: { id: currentUser.id } }"><Eye class="h-3.5 w-3.5" /> View public profile</RouterLink>
            </Button>
            <span class="ml-auto flex min-w-0 items-center gap-3">
            <p class="min-w-0 text-xs" :class="profileError ? 'text-destructive' : profileMessage ? 'text-status-ok' : 'text-muted-foreground'">
              {{ profileError ?? profileMessage ?? (profileDirty ? 'Unsaved changes' : '') }}
            </p>
            <Button size="sm" :disabled="!currentUser || saving || !profileDirty" @click="saveProfile">
              <Save class="h-3.5 w-3.5" /> {{ saving ? 'Saving…' : 'Save' }}
            </Button>
            </span>
          </div>
          </template>
          </div>
        </section>

        <section v-if="currentUser && !homeRealm" aria-labelledby="settings-default-profile-heading">
          <SectionHeading id="settings-default-profile-heading" title="Default dataset profile" :icon="ListChecks">
            <template v-if="shown('profiles')" #actions>
              <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'profiles' }"><ListChecks class="h-3.5 w-3.5" /> Browse profiles</RouterLink></Button>
            </template>
          </SectionHeading>
          <div class="surface">
          <div v-if="defaultProfiles.length > 10" class="px-5 pt-5"><Input v-model="profileChoices.query.value" type="search" class="h-8 w-full sm:w-72" placeholder="Find a profile" aria-label="Find a default profile" /></div>
          <div class="space-y-2 p-5" role="radiogroup" aria-labelledby="settings-default-profile-heading">
            <button v-if="defaultProfiles.length" type="button" role="radio" :aria-checked="!preferredProfileId" class="flex w-full items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :class="preferredProfileId ? 'border-border hover:bg-muted/40' : 'border-chosen-edge bg-chosen'" @click="preferredProfileId = ''">
              <input type="radio" :checked="!preferredProfileId" class="pointer-events-none" tabindex="-1" aria-hidden="true" />
              <IconTile :icon="CircleSlash2" size="sm" />
              <span class="min-w-0 flex-1 text-sm font-medium text-foreground">No default</span>
            </button>
            <button v-for="profile in profileChoices.items.value" :key="profileKey(profile)" type="button" role="radio" :aria-checked="preferredProfileId === profileKey(profile)" class="flex w-full items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :class="preferredProfileId === profileKey(profile) ? 'border-chosen-edge bg-chosen' : 'border-border hover:bg-muted/40'" @click="preferredProfileId = profileKey(profile)">
              <input type="radio" :checked="preferredProfileId === profileKey(profile)" class="pointer-events-none" tabindex="-1" aria-hidden="true" />
              <IconTile :icon="ListChecks" size="sm" />
              <span class="min-w-0 flex-1 text-sm font-medium text-foreground" :title="profile.description">{{ profile.name }}</span>
            </button>
            <EmptyState v-if="!defaultProfiles.length" compact bare :icon="ListChecks" title="No available profiles" />
          </div>
          <ListPager v-if="profileChoices.total.value > 10" v-model:page="profileChoices.page.value" v-model:page-size="profileChoices.pageSize.value" :total="profileChoices.total.value" class="border-t border-border-subtle" />
          <p v-if="hiddenProfiles" class="px-5 pb-3 text-xs text-muted-foreground">
            {{ PROFILE_SCOPE_REASON }} {{ hiddenProfiles }} {{ hiddenProfiles === 1 ? 'profile is' : 'profiles are' }} not listed here.
          </p>
          <div v-if="defaultDirty || defaultError" class="flex items-center justify-between gap-3 border-t border-border-subtle px-5 py-3">
            <p class="min-w-0 text-[13px]" :class="defaultError ? 'text-destructive' : 'text-muted-foreground'">{{ defaultError ?? `${preferredProfile?.name ?? 'No default'}, not saved` }}</p>
            <Button size="sm" :disabled="saving || !defaultDirty" @click="saveDefault"><Save class="h-3.5 w-3.5" /> {{ saving ? 'Saving…' : 'Save' }}</Button>
          </div>
          </div>
        </section>
        <section aria-labelledby="settings-sign-ins-heading">
          <SectionHeading id="settings-sign-ins-heading" title="Linked sign-ins" :icon="LogIn" />
          <div class="surface overflow-hidden">
            <ProviderLinks />
            <LinkedLogins />
          </div>
        </section>
      </TabsContent>

      <TabsContent value="notifications" class="w-full page-x mt-0 min-w-0 space-y-8 py-6">
        <NotificationChannels :refresh-revision="panelRevision">
          <SectionRow v-if="watchesAvailable && shown('watches')" class="relative hover:bg-muted/40" title="Watched resources" :icon="Bell" :note="watchesRead ? (watches.length ? formatNumber(watches.length) : 'None') : ''">
            <template #actions><RouterLink :to="{ name: 'settings-watches' }" aria-label="Open watched resources" class="inline-flex after:absolute after:inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ChevronRight class="size-4 text-muted-foreground" aria-hidden="true" /></RouterLink></template>
          </SectionRow>
        </NotificationChannels>
      </TabsContent>

      <TabsContent value="assistant" class="w-full page-x mt-0 min-w-0 space-y-8 py-6">
        <AssistantProviders :revision="panelRevision" />
        <McpConnect />
      </TabsContent>

      <TabsContent value="keys" class="w-full page-x mt-0 min-w-0 space-y-8 py-6">
        <VaultSettings :revision="panelRevision" />
      </TabsContent>

      <TabsContent value="appearance" class="w-full page-x mt-0 min-w-0 space-y-8 py-6">
        <section aria-label="Theme">
          <div class="grid grid-cols-3 gap-2 sm:gap-4">
            <button v-for="option in themeOptions" :key="option.id" type="button" :aria-pressed="appearance === option.id" class="group/theme rounded-xl border p-2 text-left sm:p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :class="appearance === option.id ? 'surface surface-chosen' : 'surface hover:border-primary/50'" @click="setTheme(option.id)">
              <ThemePreview :scheme="option.id" />
              <span class="mt-3 flex items-center gap-2 text-sm font-medium text-foreground">
                <component :is="option.icon" class="size-4" :class="appearance === option.id ? 'text-primary' : 'text-tone-neutral'" aria-hidden="true" /> {{ option.title }}
                <span v-if="appearance === option.id" class="ml-auto grid size-5 place-items-center rounded-full bg-aruna-royal text-white" aria-hidden="true"><Check class="size-3.5" /></span>
              </span>
              <span v-if="option.id === 'system' && appearance === 'system'" class="mt-0.5 block text-xs text-muted-foreground">Follows your system setting, now {{ resolvedTheme }}.</span>
            </button>
          </div>
        </section>
        <FeatureSettings />
      </TabsContent>
      </template>
    </Tabs>
    <DiscardDraftConfirm :open="confirmLeave" @keep="answerLeave(false)" @discard="answerLeave(true)" />
  </div>
</template>
