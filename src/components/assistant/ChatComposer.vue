<script setup lang="ts">
// The message box: one rounded card with what goes along, the text, the model with
// its settings, and Send, whose place Stop takes while an answer runs. Enter sends,
// Shift+Enter breaks the line, and the turn's context is gathered here.
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useRealmBucketCount } from '@/composables/useBucketCount'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import Textarea from '@/components/ui/Textarea.vue'
import AccessMenu from '@/components/assistant/AccessMenu.vue'
import AssistantSettings from '@/components/assistant/AssistantSettings.vue'
import ContextChip from '@/components/assistant/ContextChip.vue'
import { usePageSubject, type Start } from '@/components/assistant/pageSubject'
import VaultUnlockForm from '@/components/settings/VaultUnlockForm.vue'
import { useAruna } from '@/composables/useAruna'
import { useRealm } from '@/composables/useRealm'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useAssistantChat } from '@/composables/useAssistantChat'
import { useAssistantDesk } from '@/composables/useAssistantDesk'
import { useAssistantEditor } from '@/composables/useAssistantEditor'
import { useAssistantProfileForm } from '@/composables/useAssistantProfileForm'
import { useAssistantRunForm } from '@/composables/useAssistantRunForm'
import { usePageContext } from '@/composables/usePageContext'
import { useUserVault } from '@/composables/useUserVault'
import { useAssistantProviders } from '@/composables/useAssistantProviders'
import { CENTRAL_PROVIDER_ID } from '@/lib/api'
import { isAssignableProfile } from '@/lib/profiles/assignable'
import { nodeOnline } from '@/components/nodes/node-display'
import type { PromptContext } from '@/lib/assistant/prompt'
import { LockKeyhole, SendHorizontal, Settings2, Square } from '@lucide/vue'

/** About eight rows; the card scrolls inside itself beyond that. */
const MAX_HEIGHT = 206

const props = withDefaults(
  defineProps<{
    /** Set in the floating window, so the settings popover opens above it. */
    raised?: boolean
  }>(),
  { raised: false },
)

const route = useRoute()
const { currentUser, profiles, myGroups, discoverableGroups, realmInfo, usageInfo } = useAruna()
const realmBuckets = useRealmBucketCount(computed(() => usageInfo.value?.realm))
const { realmId, realmDisplayName } = useRealm()
const { bridge } = useAssistantEditor()
const { bridge: runForm } = useAssistantRunForm()
const { bridge: profileForm } = useAssistantProfileForm()
const { currentPage } = usePageContext()
const { subject, included, toggle } = usePageSubject()
const { attached } = useAssistantDesk()
const {
  busy,
  running,
  pending,
  pendingQuestion,
  draft,
  toolsNote,
  provider,
  providerId,
  model,
  historyReady,
  loadModels,
  send,
  stopAnswer,
  removed,
  switchNotice,
  confirmSwitch,
  keepCurrent,
} = useAssistantChat()
const { state: vaultState } = useUserVault()

const box = ref<{ $el: HTMLTextAreaElement } | null>(null)
const unlockOpen = ref(false)
// The chosen provider is one sealed on the node when nothing is ready, or when
// the choice names a provider the ready list does not hold.
const keysLocked = computed(() =>
  vaultState.value === 'locked'
  && (!provider.value || (providerId.value !== '' && providerId.value !== provider.value.provider_id)))
const { central, centralUnavailable, refreshCentral } = useAssistantProviders()
// Today's realm assistant calls, while it is the chosen provider and has a limit.
const quota = computed(() => {
  const setup = central.value
  if (provider.value?.provider_id !== CENTRAL_PROVIDER_ID || setup?.daily_limit == null) return null
  const reset = new Date(setup.resets_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return { left: Math.max(setup.daily_limit - setup.used_today, 0), limit: setup.daily_limit, reset }
})
// A used-up day ends at the reset; a server clock still before it is asked again a minute later.
let resetTimer: ReturnType<typeof setTimeout> | undefined
watch(quota, (next) => {
  clearTimeout(resetTimer)
  resetTimer = undefined
  if (next?.left !== 0 || !central.value) return
  const wait = Date.parse(central.value.resets_at) - Date.now()
  resetTimer = setTimeout(() => void refreshCentral(), wait > 0 ? wait + 1_000 : 60_000)
}, { immediate: true })

// A window coming back may have missed the reset or the end of an outage.
function onActive() {
  if (document.visibilityState === 'hidden') return
  if (quota.value || centralUnavailable.value) void refreshCentral()
}
onMounted(() => {
  if (typeof window === 'undefined') return
  window.addEventListener('focus', onActive)
  document.addEventListener('visibilitychange', onActive)
})
onUnmounted(() => {
  clearTimeout(resetTimer)
  if (typeof window === 'undefined') return
  window.removeEventListener('focus', onActive)
  document.removeEventListener('visibilitychange', onActive)
})

// A person's own turn takes the next message only as the answer to its question, or as what to change
// about the call that waits for approval.
const ready = computed(() =>
  historyReady.value && (!busy.value || pendingQuestion.value !== null || pending.value !== null) && Boolean(provider.value) && Boolean(model.value)
  && quota.value?.left !== 0)
const canSend = computed(() => ready.value && Boolean(draft.value.trim()))
const stops = computed(() => running.value && !canSend.value)
// What a person wants changed about a waiting call goes back alone, without the page.
const chip = computed(() => Boolean(attached.value || (subject.value && !pending.value)))

function resize() {
  const field = box.value?.$el
  if (!field?.style) return
  field.style.height = 'auto'
  field.style.height = `${Math.min(field.scrollHeight, MAX_HEIGHT)}px`
}

watch(draft, resize, { flush: 'post' })
onMounted(resize)

// The dashboard's realm figures, so simple count questions need no tool call.
function realmSummary() {
  if (!currentUser.value) return undefined
  const infra = (realmInfo.value?.nodes ?? []).filter((node) => node.kind !== 'user')
  const online = infra.filter((node) => nodeOnline(node)).length
  const usage = usageInfo.value
  return {
    datasets: usage?.metadata_documents ?? undefined,
    profiles: profiles.value.length,
    groups: myGroups.value.length + discoverableGroups.value.length,
    nodesOnline: infra.length ? `${online} / ${infra.length}` : undefined,
    // The flat usage fields are this node's own; the realm figures are summed over all nodes.
    objects: usage?.realm?.objects,
    buckets: realmBuckets.value?.count,
    bucketsExact: realmBuckets.value?.exact,
    storedBytes: usage?.realm?.stored_bytes ?? undefined,
  }
}

// The signed-in user and active group, so the model reuses these ids directly.
function identity() {
  const user = currentUser.value
  if (!user) return undefined
  const group = activeGroupId.value
  return {
    userId: user.id,
    userName: user.name || undefined,
    realmId: realmId.value || undefined,
    realmName: realmDisplayName.value || undefined,
    groupId: group || undefined,
    groupName: group ? myGroups.value.find((entry) => entry.id === group)?.name : undefined,
  }
}

// What the open profile builder is showing, so its tools have their subject.
function profileFormContext() {
  const form = profileForm.value?.summary()
  if (!form) return null
  return {
    name: form.name,
    group: form.group,
    entities: form.entities.length,
    rules: form.entities.reduce((total, entity) => total + entity.properties.length, 0),
    problems: form.problems.length,
  }
}

// What the open run page is showing, so the run tools have their subject.
function runFormContext() {
  const form = runForm.value?.summary()
  if (!form) return null
  return {
    name: form.name,
    executor: form.executor.runtime ? `the ${form.executor.runtime} runtime` : form.executor.image || 'a custom image',
    inputs: form.inputs.length,
    outputs: form.outputs.length,
    problems: form.problems.length,
  }
}

// Everything a turn knows of the portal. An attached element is part of its page, so that page goes along.
function turnContext(): PromptContext {
  const open = bridge.value?.summary() ?? null
  // A profile is assignable for the open draft's group, else for the active group.
  const scope = open?.groupId || activeGroupId.value
  const whole = included.value || attached.value
  return {
    // The address names the page too, so it stays out with it.
    route: whole ? route.fullPath : '/',
    page: whole ? currentPage() : null,
    draft: open,
    runForm: runFormContext(),
    profileForm: profileFormContext(),
    profiles: profiles.value.map((profile) => ({
      id: profile.id,
      ...(profile.documentId ? { document_id: profile.documentId } : {}),
      name: profile.name,
      assignable: isAssignableProfile(profile, scope),
    })),
    realm: realmSummary(),
    identity: identity(),
  }
}

function submit() {
  if (!canSend.value) return
  const text = draft.value
  draft.value = ''
  void send(text, turnContext())
}

/** A way to begin: a question goes off at once and leaves what is typed alone, longer work fills the box. */
function begin(start: Start) {
  if (start.asks && ready.value) {
    void send(start.text, turnContext())
    return
  }
  draft.value = start.text
  focus()
}

function focus() {
  void nextTick(() => {
    const field = box.value?.$el
    field?.focus?.({ preventScroll: true })
    field?.setSelectionRange?.(field.value.length, field.value.length)
  })
}

const placeholder = computed(() => {
  if (quota.value?.left === 0) return `The realm assistant is back at ${quota.value.reset}`
  if (pending.value) return 'Tell the assistant what to change'
  return pendingQuestion.value ? 'Answer the assistant' : 'Ask about your data'
})

// Stop leaves its place to Send, so the focus goes to the text.
function stop() {
  stopAnswer()
  focus()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  submit()
}

defineExpose({ begin, focus })
</script>

<template>
  <div class="space-y-2" data-composer>
    <Notice v-if="toolsNote" tone="info">{{ toolsNote }}</Notice>
    <Notice v-if="keysLocked" tone="warning" class="flex items-center justify-between gap-3">
      <span>
        Your provider keys are locked.
        <RouterLink :to="{ name: 'settings', query: { tab: 'keys' } }" class="text-primary hover:underline">
          Manage them in the Vault.
        </RouterLink>
      </span>
      <Button variant="outline" size="sm" @click="unlockOpen = true">Unlock</Button>
    </Notice>
    <Notice v-if="removed" tone="warning" class="flex items-center justify-between gap-3">
      <span>The provider {{ removed.label }} was removed. Pick a provider to continue.</span>
      <AssistantSettings :raised="props.raised">
        <Button variant="outline" size="sm" @click="loadModels">Pick a provider</Button>
      </AssistantSettings>
    </Notice>
    <Notice v-if="centralUnavailable && !provider" tone="warning">
      Realm assistant unavailable. Retry later or choose another provider.
    </Notice>
    <Notice v-if="switchNotice" tone="info" class="flex flex-wrap items-center justify-between gap-3">
      <span>
        Switching to {{ switchNotice.model }}: the new model reads the whole chat again
        ({{ switchNotice.messages }} {{ switchNotice.messages === 1 ? 'message' : 'messages' }},
        about {{ switchNotice.kiloChars }} thousand characters)
      </span>
      <span class="flex shrink-0 gap-2">
        <Button size="sm" @click="confirmSwitch">Switch</Button>
        <Button variant="outline" size="sm" @click="keepCurrent">Keep current</Button>
      </span>
    </Notice>
    <div class="rounded-2xl border border-border bg-card shadow-sm focus-within:border-ring">
      <div v-if="chip" class="flex min-w-0 px-2.5 pb-1.5 pt-2.5">
        <ContextChip v-if="attached" :label="attached.label" :name="attached.name" data-attached @toggle="attached = null" />
        <ContextChip v-else-if="subject" :label="subject.label" :name="subject.name" :out="!included" data-page-chip @toggle="toggle" />
      </div>
      <Textarea
        ref="box"
        v-model="draft"
        rows="1"
        class="max-h-[12.875rem] min-h-0 resize-none border-0 bg-transparent px-3.5 py-3 font-sans text-sm shadow-none focus-visible:border-0 focus-visible:ring-0"
        :class="chip ? 'pt-1.5' : ''"
        :placeholder="placeholder"
        aria-label="Message"
        @keydown="onKeydown"
      />
      <div class="flex items-center gap-1 px-2 pb-2">
        <AssistantSettings align="start" :raised="props.raised">
          <Button
            variant="ghost"
            size="sm"
            class="min-w-0 shrink px-2 text-muted-foreground"
            :aria-label="`Chat settings, ${model || 'no model'}`"
            title="Chat settings"
            @click="loadModels"
          >
            <Settings2 class="size-4" /><span class="truncate">{{ model || 'Choose a model' }}</span>
          </Button>
        </AssistantSettings>
        <AccessMenu :raised="props.raised" />
        <span
          v-if="quota"
          class="ml-auto whitespace-nowrap text-xs tabular-nums"
          :class="quota.left === 0 ? 'text-status-warn' : 'text-muted-foreground'"
        >{{ quota.left }} of {{ quota.limit }} left today</span>
        <Button v-if="stops" variant="outline" size="sm" class="shrink-0 max-md:h-10" :class="quota ? '' : 'ml-auto'" @click="stop">
          <Square class="size-3 fill-current" /> Stop
        </Button>
        <Button v-else size="icon-sm" class="shrink-0 max-md:size-10" :class="quota ? '' : 'ml-auto'" aria-label="Send" title="Send" :disabled="!canSend" @click="submit">
          <SendHorizontal class="size-4" />
        </Button>
      </div>
    </div>
    <Dialog :open="unlockOpen" @update:open="(open: boolean) => (unlockOpen = open)">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="LockKeyhole">Unlock your provider keys</DialogTitle>
          <DialogDescription class="sr-only">The keys on this node open with the passphrase you chose in settings.</DialogDescription>
        </DialogHeader>
        <VaultUnlockForm @done="unlockOpen = false" />
      </DialogContent>
    </Dialog>
  </div>
</template>
