<script setup lang="ts">
// How freely the assistant changes things, chosen and always in view beside the message.
import { computed, type Component } from 'vue'
import { Check, Hand, ShieldCheck, ShieldOff } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import type { AccessMode } from '@/lib/assistant/types'

/** Set inside the assistant window, so the menu floats above it. */
defineProps<{ raised?: boolean }>()

const { accessMode, setAccessMode } = useAssistantChat()

const MODES: Array<{ mode: AccessMode; name: string; line: string; icon: Component }> = [
  { mode: 'supervised', name: 'Supervised', line: 'Asks before every change', icon: Hand },
  { mode: 'auto', name: 'Auto', line: 'Asks only before something is lost or made public', icon: ShieldCheck },
  { mode: 'full', name: 'Full access', line: 'Never asks, not even before a delete', icon: ShieldOff },
]
const chosen = computed(() => MODES.find((entry) => entry.mode === accessMode.value) ?? MODES[0]!)
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button
        variant="ghost"
        size="sm"
        class="shrink-0 px-2 max-md:h-10"
        :class="chosen.mode === 'full' ? 'text-status-warn hover:text-status-warn' : 'text-muted-foreground'"
        :aria-label="`Access mode, ${chosen.name}`"
        :title="chosen.line"
        data-access
      >
        <component :is="chosen.icon" class="size-4" aria-hidden="true" />{{ chosen.name }}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" side="top" :collision-padding="24" class="w-72" :class="raised ? 'z-[var(--z-assistant-modal)]' : ''">
      <DropdownMenuItem
        v-for="entry in MODES"
        :key="entry.mode"
        role="menuitemradio"
        :aria-checked="entry.mode === chosen.mode"
        class="cursor-pointer items-start gap-2.5 px-2.5 py-2"
        @select="setAccessMode(entry.mode)"
      >
        <component :is="entry.icon" class="mt-0.5 size-4 shrink-0" :class="entry.mode === 'full' ? 'text-status-warn' : 'text-tone-neutral'" aria-hidden="true" />
        <span class="min-w-0 flex-1">
          <span class="block text-[13px] font-medium">{{ entry.name }}</span>
          <span class="block text-xs leading-4 text-muted-foreground">{{ entry.line }}</span>
        </span>
        <Check v-if="entry.mode === chosen.mode" class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
