<script setup lang="ts">
import type { Component } from 'vue'

// Label and value pairs: a 12 px label above its value, no box around each. `mono` is for ids,
// hashes, keys, commands, digests and addresses; plain values stay in the text face. A named
// slot per item key overrides the plain value.
export interface Detail {
  key?: string
  label: string
  value: string
  mono?: boolean
  /** The main facts of a card lead with an icon in a column of its own. */
  icon?: Component
}

withDefaults(defineProps<{ items: readonly Detail[]; class?: string }>(), { class: undefined })
</script>

<template>
  <dl :class="['grid gap-x-6 gap-y-4 sm:grid-cols-2', $props.class]">
    <div v-for="item in items" :key="item.key ?? item.label" class="min-w-0" :class="item.icon ? 'relative pl-8' : ''">
      <dt class="type-label"><component :is="item.icon" v-if="item.icon" class="absolute left-0 top-2.5 size-5 text-tone-neutral" aria-hidden="true" />{{ item.label }}</dt>
      <dd :class="[item.icon ? 'mt-0.5 text-[15px] font-medium leading-[22px]' : 'mt-1 text-sm leading-5', 'text-foreground', item.mono ? 'break-all font-mono text-[12.5px] font-normal' : 'break-words']">
        <slot :name="item.key ?? item.label" :item="item">{{ item.value }}</slot>
      </dd>
    </div>
  </dl>
</template>
