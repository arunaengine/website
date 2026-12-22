<script setup lang="ts">
// The dataset's persistent ID with its state, as one About row; Details explains a state that is not fine.
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import ExternalLink from '@/components/ui/ExternalLink.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import { useAruna } from '@/composables/useAruna'
import { graphIriFor } from '@/lib/graphIri'
import { listPersistentIds, pidStateMeta, type PersistentIdView } from '@/lib/pid'
import { truncateMiddle } from '@/lib/utils'

// Until the visibility is known, nothing is said about who can open the ID.
const props = withDefaults(defineProps<{ documentId: string; isPublic?: boolean }>(), { isPublic: undefined })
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
    <!-- Who can open the dataset behind the ID; an ID that others cannot open yet earns no green word. -->
    <span v-if="isPublic !== undefined" class="inline-flex items-center gap-1.5 text-[13px] text-foreground">
      {{ isPublic ? 'Public' : 'Group only' }}
      <InfoHint v-if="!isPublic && view?.state === 'active'" label="Others can open this link once the dataset is public" name="About the persistent ID" />
    </span>
    <Badge v-if="read && !(view?.state === 'active' && isPublic === false)" state :variant="meta.variant">{{ meta.label }}</Badge>
    <ExternalLink v-if="view?.state === 'active' && isPublic" :href="pid" label="Open landing page" class="text-xs" />
  </dd>
</template>
