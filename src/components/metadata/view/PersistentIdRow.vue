<script setup lang="ts">
// The dataset's persistent ID with its state, as one About row; Details explains a state that is not fine.
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import FactTile from '@/components/ui/FactTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import { useAruna } from '@/composables/useAruna'
import { graphIriFor } from '@/lib/graphIri'
import { listPersistentIds, pidStateMeta, type PersistentIdView } from '@/lib/pid'
import { truncateMiddle } from '@/lib/utils'
import { Fingerprint } from '@lucide/vue'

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
  <FactTile :icon="Fingerprint" label="Persistent ID">
   <span class="flex min-w-0 flex-wrap items-center gap-2">
    <component
      :is="view?.state === 'active' ? 'a' : 'code'"
      v-bind="view?.state === 'active' ? { href: pid, target: '_blank', rel: 'noopener noreferrer' } : {}"
      class="min-w-0 truncate font-mono text-[13px] font-medium [&[href]]:text-primary [&[href]]:hover:underline"
      :title="pid"
    ><span class="sm:hidden">{{ truncateMiddle(pid, 18, 10) }}</span><span class="max-sm:hidden">{{ pid }}</span></component>
    <CopyButton :value="pid" label="Copy persistent ID" />
    <!-- An ID that others cannot open yet earns no green word. -->
    <InfoHint v-if="isPublic === false && view?.state === 'active'" label="Others can open this link once the dataset is public" name="About the persistent ID" />
    <Badge v-if="read && !(view?.state === 'active' && isPublic === false)" state :variant="meta.variant">{{ meta.label }}</Badge>
   </span>
  </FactTile>
</template>
