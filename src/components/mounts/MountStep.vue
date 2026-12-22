<script setup lang="ts">
// One numbered step with where it runs and what it needs first.
defineProps<{ number: number; title: string; where: string; needs?: string }>()
</script>

<template>
  <li class="flex gap-3">
    <span class="grid size-6 shrink-0 place-items-center rounded-full bg-tone-neutral-ground text-xs font-semibold text-primary" aria-hidden="true">{{ number }}</span>
    <div class="min-w-0 flex-1 space-y-2">
      <p class="text-sm font-medium text-foreground">{{ title }}</p>
      <dl class="grid gap-x-4 gap-y-0.5 text-xs sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt class="text-muted-foreground">Runs on</dt>
        <dd class="text-foreground">{{ where }}</dd>
        <template v-if="needs">
          <dt class="text-muted-foreground">Needs first</dt>
          <dd class="text-foreground">{{ needs }}</dd>
        </template>
      </dl>
      <slot />
    </div>
  </li>
</template>
