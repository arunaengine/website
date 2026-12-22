<script setup lang="ts">
import { computed } from 'vue'
import { Bot, CircleUserRound, Server, Sparkles } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import type { ProviderChoice } from './providerKinds'

const props = defineProps<{ choice: ProviderChoice; class?: string }>()

const ICONS = {
  anthropic: Sparkles,
  openai: Bot,
  compatible: Server,
  chatgpt: CircleUserRound,
} as const
const icon = computed(() => ICONS[props.choice])
</script>

<template>
  <IconTile :icon="icon" tone="royal" size="sm" :class="props.class" />
</template>
