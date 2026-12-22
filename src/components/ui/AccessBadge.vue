<script setup lang="ts">
// A role in plain words; pills are kept for states. A role that administers reads stronger.
import type { BucketAccess, GroupRole, RealmRole } from '@/data/types'
import { cn } from '@/lib/utils'

const props = defineProps<{
  access?: BucketAccess | GroupRole | RealmRole | string
  label?: string
  class?: string
}>()
</script>

<template>
  <span :class="cn('inline-flex items-center text-xs font-medium', props.access === 'admin' || props.access === 'realm-admin' ? 'text-foreground' : 'text-muted-foreground', props.class)">{{ label ?? access }}</span>
</template>
