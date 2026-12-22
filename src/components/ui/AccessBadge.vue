<script setup lang="ts">
// A role as a small tag, blue for one that administers; pills are kept for states. The slot holds
// what can be done with the role, such as taking it away.
import type { BucketAccess, GroupRole, RealmRole } from '@/data/types'
import { cn } from '@/lib/utils'

const props = defineProps<{
  access?: BucketAccess | GroupRole | RealmRole | string
  label?: string
  class?: string
}>()
</script>

<template>
  <span
    :class="cn(
      'inline-flex h-6 items-center gap-1 rounded-md border px-2 text-xs font-medium',
      props.access === 'admin' || props.access === 'realm-admin'
        ? 'border-aruna-royal/25 bg-aruna-royal/10 text-primary dark:border-aruna-tagline/30 dark:bg-aruna-royal/20'
        : 'border-border-subtle bg-muted/60 text-foreground/80',
      props.class,
    )"
  ><span class="inline-block first-letter:uppercase">{{ label ?? access }}</span><slot /></span>
</template>
