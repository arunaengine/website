<script setup lang="ts">
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import { X } from '@lucide/vue'
import { useAruna } from '@/composables/useAruna'
import { useGlobalErrors } from '@/composables/useGlobalErrors'

// A banner is the notice run edge to edge, so it drops the rounding and keeps
// only its bottom rule.
const BANNER = 'flex items-center justify-between gap-3 rounded-none border-x-0 border-t-0 px-4 py-2 text-sm'

const { error, authError, refresh } = useAruna()
const { errors, dismissGlobalError } = useGlobalErrors()
</script>

<template>
  <div v-if="authError || error || errors.length">
    <Notice v-if="authError" tone="warning" :class="BANNER">
      <span>Your account could not be read: {{ authError }}</span>
      <Button variant="outline" size="sm" class="shrink-0" @click="refresh">Retry</Button>
    </Notice>
    <Notice v-if="error" tone="error" :class="BANNER">
      <span>API error: {{ error }}</span>
      <Button variant="outline" size="sm" class="shrink-0" @click="refresh">Retry</Button>
    </Notice>
    <Notice v-for="e in errors" :key="e.id" tone="error" :class="BANNER">
      <span>{{ e.message }}</span>
      <button
        class="shrink-0 rounded-md p-1 hover:bg-destructive/15"
        aria-label="Dismiss"
        @click="dismissGlobalError(e.id)"
      >
        <X class="h-4 w-4" />
      </button>
    </Notice>
  </div>
</template>
