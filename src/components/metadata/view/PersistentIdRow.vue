<script setup lang="ts">
// The dataset's persistent ID with its state, as one About row; Details explains the state.
import { Lock } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import { useAruna } from '@/composables/useAruna'
import { graphIriFor } from '@/lib/graphIri'
import { listPersistentIds, pidStateMeta, type PersistentIdView } from '@/lib/pid'
import { truncateMiddle } from '@/lib/utils'

const props = defineProps<{ documentId: string; isPublic?: boolean }>()
/** The address once the ID is registered and resolves, else null. */
const emit = defineEmits<{ (e: 'active', address: string | null): void }>()
const { apiBaseUrl, authToken, sessionEpoch } = useAruna()

const view = ref<PersistentIdView | null>(null)
const read = ref(false)
const pid = computed(() => view.value?.value ?? graphIriFor(props.documentId))
let run = 0
watch([() => props.documentId, sessionEpoch], async ([id]) => {
  const mine = ++run
  view.value = null
  read.value = false
  if (!id) return
  const answer = await listPersistentIds(id, { baseUrl: apiBaseUrl.value, token: authToken.value }).catch(() => null)
  if (mine !== run) return
  view.value = answer?.[0] ?? null
  read.value = true
  emit('active', view.value?.state === 'active' ? pid.value : null)
}, { immediate: true })

const meta = computed(() => pidStateMeta(view.value?.state ?? 'unknown'))
</script>

<template>
  <dt class="text-muted-foreground">Persistent ID</dt>
  <dd class="flex min-w-0 flex-wrap items-center gap-2">
    <code class="min-w-0 truncate font-mono text-xs" :title="pid"><span class="sm:hidden">{{ truncateMiddle(pid, 18, 10) }}</span><span class="max-sm:hidden">{{ pid }}</span></code>
    <CopyButton :value="pid" label="Copy persistent ID" />
    <Badge state v-if="read" :variant="meta.variant">{{ meta.label }}</Badge>
    <span v-if="view?.state === 'active' && isPublic === false" class="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Lock class="size-3.5" aria-hidden="true" />Opens for others once the dataset is public</span>
  </dd>
</template>
