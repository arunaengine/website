<script setup lang="ts">
// Admin, Features: the realm feature policy (GET and PUT /system/realm/features). Each row says
// where its feature is in effect, read against every node; groups and nodes are one dialog further.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, RouterLink, useRouter, type RouteLocationNormalized } from 'vue-router'
import { ChevronRight, Ellipsis, Globe, Pencil, RefreshCw, Save, Server, SlidersHorizontal, Trash2, UserRound, Users } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Switch from '@/components/ui/Switch.vue'
import FeatureConsequences from '@/components/settings/FeatureConsequences.vue'
import FeatureEditDialog from '@/components/settings/FeatureEditDialog.vue'
import FeaturePolicySave from '@/components/settings/FeaturePolicySave.vue'
import { useFeatureNodes } from '@/composables/useFeatureNodes'
import { useFeaturePolicy } from '@/composables/useFeaturePolicy'
import { activeGroupId } from '@/composables/useGroupSelection'
import type { FeatureKey } from '@/lib/api'
import { describeSetting, differingGroups, realmSentence, settingOf, switchNote, switchOn } from '@/lib/featurePolicy'
import { FEATURE_GROUPS, FEATURE_KEEPS, featureInfo, nodeFeature, type FeatureInfo, type PortalFeature } from '@/lib/features'

const props = withDefaults(defineProps<{ readOnly?: boolean }>(), { readOnly: false })

const policy = useFeaturePolicy()
const { stored, current, draft, changed, legacyCompute, read, readError, older } = policy
const nodes = useFeatureNodes(() => null)
const views = nodes.views
const saver = ref<InstanceType<typeof FeaturePolicySave> | null>(null)
const editing = ref<FeatureKey | null>(null)
const details = ref<FeatureInfo | null>(null)
const discarding = ref(false)

onMounted(() => {
  if (!draft.value) void policy.load()
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', warnUnload)
})
onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('beforeunload', warnUnload)
})

// Leaving the tab or the page with unsaved changes asks first. A group's Features tab
// shows the same draft, so going there keeps it without asking.
const router = useRouter()
const leaveTarget = ref<string | null>(null)
function askBeforeLeaving(to: RouteLocationNormalized) {
  if (props.readOnly || !changed.value.length) return true
  if (to.name === 'admin' && to.query.tab === 'portal-features') return true
  if (to.name === 'group' && to.query.tab === 'features') return true
  leaveTarget.value = to.fullPath
  return false
}
onBeforeRouteLeave(askBeforeLeaving)
onBeforeRouteUpdate(askBeforeLeaving)
function warnUnload(event: BeforeUnloadEvent) {
  if (props.readOnly || !changed.value.length) return
  event.preventDefault()
  event.returnValue = ''
}
function discardAndLeave() {
  const target = leaveTarget.value
  policy.discard()
  leaveTarget.value = null
  if (target) void router.push(target)
}

const LAYERS = [
  { icon: Globe, label: 'Realm' },
  { icon: Users, label: 'Group' },
  { icon: Server, label: 'Node' },
  { icon: UserRound, label: 'Person' },
]
const unknownNodes = computed(() => views.value.filter((node) => node.off === null).map((node) => node.name))

function parentLabel(info: FeatureInfo) {
  return info.needs ? featureInfo(info.needs)?.label : undefined
}

function note(info: FeatureInfo) {
  return [switchNote(current.value, info.node, views.value, legacyCompute.value, policy.groupName), olderNote(info)].filter(Boolean).join('. ')
}

/** The one parent that holds every differing group, so its dialog is where to change them. */
function holder(info: FeatureInfo): FeatureKey | undefined {
  const groups = differingGroups(current.value, info.node, legacyCompute.value)
  const parents = new Set(groups.map((group) => (group.reason === 'dependency' ? group.dependency : undefined)))
  const [parent] = parents
  return groups.length && parents.size === 1 ? parent : undefined
}

function hasGroupSettings(info: FeatureInfo) {
  const setting = settingOf(current.value, info.node)
  return setting?.mode === 'scoped' && Object.keys(setting.groups).length > 0
}

/** An older portal switch decides while the policy sets nothing: Runs off for all, others hidden from members. */
function olderNote(info: FeatureInfo) {
  if (settingOf(current.value, info.node)) return ''
  if (info.node === 'runs') return legacyCompute.value === false ? 'Off by an older portal switch.' : ''
  return older.value?.[info.key] === false ? 'Hidden from members by an older portal switch.' : ''
}

/** Puts the older switch into the policy as off, so the older entry no longer counts. */
function takeOver(info: FeatureInfo) {
  policy.setFeature(info.node, { mode: 'scoped', default: false, groups: {} }, true)
  saver.value?.openReview()
}

/** A needed feature that is off holds this one off; the switch keeps its own setting but looks inactive. */
function held(info: FeatureInfo) {
  return Boolean(info.needs) && note(info).startsWith('Off, needs ')
}

function moved(info: FeatureInfo) {
  return !changed.value.includes(info.node)
    && realmSentence(current.value, info.node, views.value, legacyCompute.value) !== realmSentence(stored.value, info.node, views.value, legacyCompute.value)
}

function sourceWord(info: FeatureInfo) {
  if (settingOf(current.value, info.node)) return ''
  const older = info.node === 'runs' ? typeof legacyCompute.value === 'boolean' : olderNote(info) !== ''
  return older ? 'Older portal switch' : 'Built-in default'
}

function neededBy(info: FeatureInfo) {
  return FEATURE_GROUPS.flatMap((group) => group.features).filter((other) => other.needs === info.key).map((other) => other.label)
}

const olderRows = computed(() =>
  Object.entries(older.value ?? {}).map(([key, on]) => ({
    key,
    label: featureInfo(key as PortalFeature)?.label ?? nodeFeature(key)?.label ?? key,
    value: (on ? 'On' : 'Off') + (key === 'compute' && settingOf(stored.value, 'runs') ? ', follows Runs' : ''),
  })),
)

function confirmDiscard() {
  policy.discard()
  discarding.value = false
}
</script>

<template>
  <section class="space-y-6">
    <div class="surface flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
      <ol class="flex items-center gap-1.5" aria-label="Realm, then group, then node, then person">
        <template v-for="(layer, index) in LAYERS" :key="layer.label">
          <ChevronRight v-if="index" class="size-3.5 text-muted-foreground" aria-hidden="true" />
          <li class="flex flex-col items-center gap-0.5 text-[11px]" :class="index ? 'text-muted-foreground' : 'text-primary'">
            <component :is="layer.icon" class="size-4" aria-hidden="true" />{{ layer.label }}
          </li>
        </template>
      </ol>
      <p class="min-w-[16rem] flex-1 text-xs text-muted-foreground">
        The realm sets the default. A group setting wins over the realm's. A node can turn a feature off for itself, and that wins over both. A person can only hide what is on.
      </p>
    </div>

    <Notice v-if="unknownNodes.length" tone="warning" :title="`${unknownNodes.join(', ')}: not known right now.`">
      <p>The node cannot read the realm settings or did not answer. Its features are not known, except what it turns off itself.</p>
      <Button v-if="nodes.silent.value.length" size="sm" variant="outline" class="mt-2" @click="nodes.retry()"><RefreshCw class="h-3.5 w-3.5" /> Ask again</Button>
    </Notice>

    <FeaturePolicySave v-if="!readOnly" ref="saver" :nodes="views" />

    <Spinner v-if="read === 'loading' || read === 'idle'" label="Reading the feature policy" class="m-2" />
    <Notice v-else-if="read !== 'ready'" tone="error" :title="read === 'refused' ? 'You may not read the feature policy.' : 'The feature policy could not be read.'">
      <p>{{ readError }} Nothing here means that features are on or off.</p>
      <Button v-if="read !== 'refused'" size="sm" variant="outline" class="mt-2" @click="policy.load()"><RefreshCw class="h-3.5 w-3.5" /> Read again</Button>
    </Notice>

    <section v-else aria-labelledby="features-heading">
      <SectionHeading
        id="features-heading"
        title="Features"
        :icon="SlidersHorizontal"
        :level="3"
        :info="readOnly ? 'The realm setting of each feature. Only realm admins change it.' : 'The realm setting of each feature. Groups and nodes can differ, and each row says where.'"
      >
        <template v-if="!readOnly" #actions>
          <Button v-if="draft" size="sm" variant="outline" @click="discarding = true"><Trash2 class="size-3.5" /> Discard</Button>
          <Button size="sm" :disabled="!draft" @click="saver?.openReview()"><Save class="size-3.5" /> Save</Button>
        </template>
      </SectionHeading>
      <div class="surface">
        <div class="grid gap-x-8 gap-y-5 p-5 lg:grid-cols-2">
          <div v-for="group in FEATURE_GROUPS" :key="group.label">
            <h4 class="text-xs font-semibold text-muted-foreground">{{ group.label }}</h4>
            <ul class="mt-1 divide-y divide-border">
              <!-- On a narrow screen the controls move below the text instead of past the right edge. -->
              <li v-for="info in group.features" :key="info.key" class="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
                <component :is="info.icon" class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div class="min-w-0 flex-1 basis-48">
                  <button type="button" class="text-left text-sm font-medium text-foreground hover:underline" @click="details = info">{{ info.label }}</button>
                  <div class="text-xs text-muted-foreground">{{ info.description }}<template v-if="info.needs"> Needs {{ parentLabel(info) }}.</template></div>
                  <div v-if="note(info)" :id="`feature-note-${info.key}`" class="mt-0.5 text-xs text-foreground">{{ note(info) }}</div>
                  <button v-if="!readOnly && holder(info)" type="button" class="text-xs text-primary hover:underline" @click="editing = holder(info)!">
                    Edit {{ nodeFeature(holder(info)!)?.label }}
                  </button>
                  <div v-if="changed.includes(info.node)" class="text-xs font-medium text-primary">Not saved</div>
                  <div v-else-if="moved(info)" class="text-xs font-medium text-primary">Changes with {{ parentLabel(info) }}</div>
                </div>
                <div class="ml-auto flex shrink-0 items-center gap-4">
                <template v-if="readOnly">
                  <span class="whitespace-nowrap text-xs text-muted-foreground">{{ describeSetting(settingOf(current, info.node), info.node) }}</span>
                </template>
                <template v-else>
                  <span v-if="sourceWord(info)" class="whitespace-nowrap text-xs text-muted-foreground">{{ sourceWord(info) }}</span>
                  <Switch
                    :checked="switchOn(current, info.node, legacyCompute)"
                    :class="held(info) ? 'opacity-50' : ''"
                    :aria-label="`${info.label} on for the realm`"
                    :aria-describedby="note(info) ? `feature-note-${info.key}` : undefined"
                    @update:checked="(on: boolean) => policy.setSwitch(info.node, on)"
                  />
                  <IconButton :label="`Groups and nodes of ${info.label}`" @click="editing = info.node"><Pencil class="size-4" /></IconButton>
                  <DropdownMenu>
                    <DropdownMenuTrigger as-child>
                      <Button variant="ghost" size="icon-sm" :aria-label="`More for ${info.label}`"><Ellipsis class="size-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" class="w-56 p-1.5">
                      <DropdownMenuItem class="cursor-pointer" @click="details = info">Details</DropdownMenuItem>
                      <DropdownMenuItem v-if="changed.includes(info.node)" class="cursor-pointer" @click="policy.undo(info.node)">Undo this change</DropdownMenuItem>
                      <DropdownMenuItem v-if="hasGroupSettings(info)" class="cursor-pointer" @click="policy.clearGroupOverrides(info.node)">Apply to all groups</DropdownMenuItem>
                      <DropdownMenuItem v-if="olderNote(info)" class="cursor-pointer" @click="takeOver(info)">Take over the older switch</DropdownMenuItem>
                      <DropdownMenuItem v-if="activeGroupId" as-child class="cursor-pointer">
                        <RouterLink :to="{ name: 'group', params: { id: activeGroupId }, query: { tab: 'features' } }">As your group sees it</RouterLink>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </template>
                </div>
              </li>
            </ul>
          </div>
        </div>
        <div v-if="draft && !readOnly" class="space-y-2 border-t border-border px-5 py-3">
          <p class="text-sm font-medium text-foreground">{{ changed.length }} change{{ changed.length === 1 ? '' : 's' }} not saved</p>
          <FeatureConsequences :before="stored" :after="current" :nodes="views" :legacy-compute="legacyCompute" :group-name="policy.groupName" after-lines />
        </div>
      </div>
    </section>

    <details v-if="olderRows.length" class="group">
      <summary class="cursor-pointer type-section-title">Older portal switches</summary>
      <p class="mb-3 mt-3 text-xs text-muted-foreground">
        Portals before this one read this list for their own menus. This portal follows the feature policy above. Its Runs switch follows the realm setting of Runs.
      </p>
      <div class="surface overflow-hidden">
        <table class="w-full text-sm">
          <thead><tr class="border-b border-border text-left text-xs text-muted-foreground"><th class="px-5 py-2 font-medium">Switch</th><th class="px-5 py-2 font-medium">Value</th></tr></thead>
          <tbody class="divide-y divide-border">
            <tr v-for="row in olderRows" :key="row.key"><td class="px-5 py-2">{{ row.label }}</td><td class="px-5 py-2">{{ row.value }}</td></tr>
          </tbody>
        </table>
      </div>
    </details>

    <FeatureEditDialog
      v-if="editing"
      :open="Boolean(editing)"
      :feature-key="editing"
      :nodes="views"
      @update:open="(open: boolean) => !open && (editing = null)"
      @edit="(key: FeatureKey) => (editing = key)"
    />

    <Dialog :open="Boolean(details)" @update:open="(open: boolean) => !open && (details = null)">
      <DialogContent v-if="details" class="max-w-2xl">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2"><component :is="details.icon" class="h-4 w-4 text-primary" /> {{ details.label }}</DialogTitle>
          <DialogDescription>{{ details.description }}</DialogDescription>
        </DialogHeader>
        <dl class="grid grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt class="text-muted-foreground">In effect</dt>
          <dd class="text-foreground">
            {{ realmSentence(stored, details.node, views, legacyCompute) }}
            <span v-if="changed.includes(details.node)" class="block text-xs text-muted-foreground">After saving: {{ realmSentence(current, details.node, views, legacyCompute) }}</span>
          </dd>
          <dt class="text-muted-foreground">Realm setting</dt>
          <dd class="text-foreground">{{ describeSetting(settingOf(stored, details.node), details.node) }}</dd>
          <dt class="text-muted-foreground">Needs</dt>
          <dd class="text-foreground">{{ parentLabel(details) ?? 'Nothing' }}</dd>
          <dt class="text-muted-foreground">Needed by</dt>
          <dd class="text-foreground">{{ neededBy(details).join(', ') || 'Nothing' }}</dd>
          <dt class="text-muted-foreground">Built-in default</dt>
          <dd class="text-foreground">{{ details.offByDefault ? 'Off' : 'On' }}</dd>
          <dt class="text-muted-foreground">When off, it stops</dt>
          <dd class="text-foreground">{{ details.stops }}<span v-if="details.note" class="block text-xs text-muted-foreground">{{ details.note }}</span></dd>
        </dl>
        <Notice>Off deletes nothing. New starts and writes are refused while a feature is off. {{ FEATURE_KEEPS.join(' ') }}</Notice>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="discarding"
      title="Discard the changes"
      description="The tab goes back to the stored policy. This also discards changes made on a group's Features tab."
      confirm-label="Discard"
      @update:open="(open: boolean) => (discarding = open)"
      @confirm="confirmDiscard"
    />

    <ConfirmDialog
      :open="leaveTarget !== null"
      title="Leave without saving"
      description="The feature changes are not saved. Leaving discards them, also those made on a group's Features tab."
      confirm-label="Discard and leave"
      @update:open="(open: boolean) => !open && (leaveTarget = null)"
      @confirm="discardAndLeave"
    />
  </section>
</template>
