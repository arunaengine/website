<script setup lang="ts">
// Next steps the assistant offers as buttons. Each opens a named place of this portal; the actions are
// checked against the allow-list again here, so a stored or changed card never leads anywhere else.
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import { safeActions } from '@/lib/assistant/actions'
import type { ActionsView } from '@/lib/assistant/types'
import { Compass } from '@lucide/vue'

const props = defineProps<{ view: ActionsView }>()

const actions = computed(() => safeActions(props.view.actions))
</script>

<template>
  <div v-if="actions.length" class="surface-inline overflow-hidden text-xs" data-actions-card>
    <div class="flex items-center gap-2 border-b border-border-subtle px-2.5 py-1.5">
      <Compass class="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate font-medium text-foreground">{{ view.title }}</span>
    </div>
    <ul class="space-y-2 px-3 py-2.5">
      <li v-for="(action, index) in actions" :key="index" class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button variant="outline" size="sm" as-child>
          <RouterLink :to="{ name: action.route, params: action.params ?? {}, query: action.query ?? {} }" data-action>{{ action.label }}</RouterLink>
        </Button>
        <span v-if="action.hint" class="min-w-0 flex-1 text-muted-foreground">{{ action.hint }}</span>
      </li>
    </ul>
  </div>
</template>
