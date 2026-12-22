<script setup lang="ts">
import Badge from '@/components/ui/Badge.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconTile from '@/components/ui/IconTile.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { computed, ref, watch } from 'vue'
import { Globe, ShieldCheck, Users } from '@lucide/vue'
import { ApiError } from '@/lib/api'
import { errorMessage, spaced } from '@/lib/utils'
import { isPoliciesUnsupported, usePolicies } from '@/composables/usePolicies'
import { useRefresh } from '@/composables/useRefresh'
import { scopeLabel, type ScopedPolicy } from '@/lib/policies'

// Read-only merge of realm and group policies, in the order they are evaluated.
const props = defineProps<{ groupId?: string }>()

const { getEffective } = usePolicies()

const policies = ref<ScopedPolicy[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const hidden = ref(false)
const unsupported = ref(false)

const summary = computed(() => {
  if (!policies.value.length) return undefined
  const active = policies.value.filter((policy) => policy.enabled).length
  const off = policies.value.length - active
  return spaced([`${active} active`, off > 0 && `${off} off`])
})

let loadSeq = 0
async function load() {
  const seq = ++loadSeq
  loading.value = true
  error.value = null
  hidden.value = false
  unsupported.value = false
  try {
    const response = await getEffective(props.groupId)
    if (seq !== loadSeq) return
    policies.value = response.policies
  } catch (err) {
    if (seq !== loadSeq) return
    if (isPoliciesUnsupported(err)) unsupported.value = true
    else if (err instanceof ApiError && (err.status === 401 || err.status === 403)) hidden.value = true
    else error.value = errorMessage(err)
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

const { busy: reloadBusy, refresh: onReload } = useRefresh(load)
const spinning = computed(() => reloadBusy.value || loading.value)

watch(() => props.groupId, () => void load(), { immediate: true })

defineExpose({ reload: load })
</script>

<template>
  <section v-if="!hidden && !unsupported">
    <SectionHeading title="Effective policies" :icon="ShieldCheck" :level="3" :count="summary" info="Realm rules run first. The first denial stops the request.">
      <template #actions><RefreshButton :busy="spinning" sr-label="Reload the effective policies" @click="onReload" /></template>
    </SectionHeading>

    <div v-if="loading && !policies.length" class="space-y-2">
      <Skeleton v-for="n in 2" :key="n" class="h-12 w-full" />
    </div>
    <ErrorPanel v-else-if="error" :message="error" @retry="load" />
    <EmptyState v-else-if="!policies.length" compact :icon="ShieldCheck" title="No policies apply here" />
    <ul v-else class="surface divide-y divide-border-subtle">
      <li v-for="(policy, index) in policies" :key="`${policy.policy_id}-${index}`" class="flex items-start gap-3 px-5 py-3">
        <IconTile :icon="policy.scope === 'realm' ? Globe : Users" :tone="policy.enabled ? undefined : 'muted'" size="sm" />
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span class="text-sm font-medium" :class="policy.enabled ? 'text-foreground' : 'text-muted-foreground'">{{ policy.name }}</span>
            <Badge v-if="!policy.enabled" variant="secondary" size="sm">Off</Badge>
            <span class="text-[13px] text-muted-foreground">{{ policy.kind === 'require' ? 'Requires' : 'Denies' }}</span>
            <span class="text-[13px] text-muted-foreground">{{ policy.scope === 'realm' ? 'Whole realm' : scopeLabel(policy.scope) }}</span>
          </div>
          <p class="mt-0.5 break-words font-mono text-xs leading-[18px] text-muted-foreground">{{ policy.expression }}</p>
          <p v-if="policy.when" class="break-words font-mono text-xs leading-[18px] text-muted-foreground">when {{ policy.when }}</p>
        </div>
      </li>
    </ul>
  </section>
</template>
