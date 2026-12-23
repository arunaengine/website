<script setup lang="ts">
// The choices of the chat, one row each, in a popover that opens from the message box.
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import Popover from '@/components/ui/Popover.vue'
import Select from '@/components/ui/Select.vue'
import Switch from '@/components/ui/Switch.vue'
import ModelCombobox from '@/components/assistant/ModelCombobox.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import { effortLabel } from '@/lib/assistant/modelOptions'

const props = withDefaults(defineProps<{
  align?: 'start' | 'center' | 'end'
  /** Set inside the assistant window, so the popover and its lists float above it. */
  raised?: boolean
}>(), { align: 'end', raised: false })

const {
  provider,
  providers,
  model,
  modelChoices,
  modelsError,
  approveWrites,
  webSearch,
  reasoningEffort,
  effortOptions,
  selectProvider,
  selectModel,
  switchNotice,
  setApproveWrites,
  setWebSearch,
  setReasoningEffort,
} = useAssistantChat()

// While a change waits for its confirmation, the fields show what was picked.
const shownProvider = computed(() => switchNotice.value?.providerId ?? provider.value?.provider_id ?? '')
const shownModel = computed(() => switchNotice.value?.model ?? model.value)

const providerOptions = computed(() =>
  providers.value.map((entry) => ({ value: entry.provider_id, label: entry.label })))

const effortChoices = computed(() =>
  effortOptions.value.map((value) => ({ value, label: effortLabel(value) })))
</script>

<template>
  <Popover calm side="top" :align="props.align" :raised="props.raised">
    <slot />
    <template #content>
      <div class="flex items-center justify-between gap-3 pb-1">
        <p class="type-card-title">Chat settings</p>
        <Button variant="ghost" size="sm" as-child class="-mr-1.5 px-2 text-muted-foreground">
          <RouterLink :to="{ name: 'settings', query: { tab: 'assistant' } }">All settings</RouterLink>
        </Button>
      </div>
      <div class="settings-rows text-[13px]">
        <div>
          <span>Provider</span>
          <span v-if="providers.length < 2 && provider" class="min-w-0 truncate text-muted-foreground" :title="provider.label">{{ provider.label }}</span>
          <Select
            v-else
            :model-value="shownProvider"
            :options="providerOptions"
            :raised="props.raised"
            placeholder="None ready"
            class="h-8 w-40 text-xs"
            aria-label="Provider"
            @update:model-value="selectProvider"
          />
        </div>
        <div>
          <span>Model</span>
          <ModelCombobox
            :model-value="shownModel"
            :suggestions="modelChoices"
            :raised="props.raised"
            class="h-8 w-40"
            aria-label="Model"
            required
            @update:model-value="selectModel"
          />
        </div>
        <p v-if="modelsError" class="pb-2 text-xs text-muted-foreground">{{ modelsError }}</p>
        <div v-if="effortChoices.length">
          <span>Reasoning</span>
          <Select
            :model-value="reasoningEffort"
            :options="effortChoices"
            :raised="props.raised"
            class="h-8 w-40 text-xs"
            aria-label="Reasoning"
            @update:model-value="setReasoningEffort"
          />
        </div>
        <div>
          <span>Web search</span>
          <Switch :checked="webSearch" aria-label="Web search" @update:checked="setWebSearch" />
        </div>
        <div>
          <span>Ask before changes</span>
          <Switch :checked="approveWrites" aria-label="Ask before changes" @update:checked="setApproveWrites" />
        </div>
        <p v-if="!approveWrites" role="status" class="text-xs text-status-warn">Changes run without asking. Deletes still ask.</p>
      </div>
    </template>
  </Popover>
</template>

<style scoped>
.settings-rows > div { display: flex; min-height: 2.75rem; align-items: center; justify-content: space-between; gap: 0.75rem; }
.settings-rows > div > span:first-child { flex-shrink: 0; font-weight: 500; }
</style>
