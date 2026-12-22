<script setup lang="ts">
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconTile from '@/components/ui/IconTile.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { computed, ref, watch } from 'vue'
import { ChevronDown, ShieldAlert, ShieldCheck } from '@lucide/vue'
import { ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/utils'
import { isPoliciesUnsupported, usePolicies } from '@/composables/usePolicies'
import { effectLabel, type ScopedPolicy } from '@/lib/policies'

// Read-only merge of realm and group policies, in the order they are evaluated; those that are off
// wait in a fold. A change of `revision` reads them again.
const props = defineProps<{ groupId?: string; revision?: number }>()

const { getEffective } = usePolicies()

const policies = ref<ScopedPolicy[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const hidden = ref(false)
const unsupported = ref(false)

const lists = computed(() => ({ on: policies.value.filter((policy) => policy.enabled), off: policies.value.filter((policy) => !policy.enabled) }))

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

watch([() => props.groupId, () => props.revision], () => void load(), { immediate: true })
</script>

<template>
  <section v-if="!hidden && !unsupported">
    <SectionHeading title="Active policies" :icon="ShieldCheck" :level="3" :count="policies.length ? String(lists.on.length) : undefined" info="Realm rules run first. The first denial stops the request." />

    <div v-if="loading && !policies.length" class="space-y-2">
      <Skeleton v-for="n in 2" :key="n" class="h-12 w-full" />
    </div>
    <ErrorPanel v-else-if="error" :message="error" @retry="load" />
    <EmptyState v-else-if="!policies.length" compact :icon="ShieldCheck" title="No policies apply here" />
    <div v-else class="surface overflow-hidden">
      <EmptyState v-if="!lists.on.length" compact bare :icon="ShieldCheck" title="No active policies" />
      <template v-for="group in (['on', 'off'] as const)" :key="group">
        <component :is="group === 'off' ? 'details' : 'div'" v-if="lists[group].length" class="group/off border-border-subtle [*+&]:border-t">
          <summary v-if="group === 'off'" class="flex cursor-pointer list-none items-center gap-2 px-5 py-3 text-sm font-medium text-foreground hover:bg-muted/40">
            Off <span class="flex-1 font-normal tabular-nums text-muted-foreground">{{ lists.off.length }}</span><ChevronDown class="size-4 transition-transform group-open/off:rotate-180" aria-hidden="true" />
          </summary>
          <ul class="divide-y divide-border-subtle" :class="group === 'off' ? 'border-t border-border-subtle' : ''">
            <li v-for="(policy, index) in lists[group]" :key="`${policy.policy_id}-${index}`">
              <details class="group/policy">
                <summary class="flex cursor-pointer list-none items-center gap-3 px-5 py-3 hover:bg-muted/40">
                  <IconTile :icon="ShieldAlert" :tone="policy.enabled ? undefined : 'muted'" size="sm" class="self-start" />
                  <span class="min-w-0 flex-1">
                    <span class="block text-sm font-medium" :class="policy.enabled ? 'text-foreground' : 'text-muted-foreground'">{{ policy.name }}</span>
                    <span class="flex flex-wrap gap-x-4 type-secondary"><span>{{ effectLabel(policy) }}</span><span>{{ policy.scope === 'realm' ? 'Whole realm' : 'This group' }}</span></span>
                  </span>
                  <ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform group-open/policy:rotate-180" aria-hidden="true" />
                </summary>
                <dl class="grid gap-4 border-t border-border-subtle px-5 py-4 sm:grid-cols-2 sm:pl-16">
                  <div><dt class="type-label">Condition</dt><dd class="mt-1 whitespace-pre-wrap font-mono text-xs leading-[18px] text-foreground [overflow-wrap:anywhere]" :class="policy.when ? '' : 'font-sans text-[13px] text-muted-foreground'">{{ policy.when || 'Every request' }}</dd></div>
                  <div><dt class="type-label">{{ policy.kind === 'require' ? 'Denies unless' : 'Denies when' }}</dt><dd class="mt-1 whitespace-pre-wrap font-mono text-xs leading-[18px] text-foreground [overflow-wrap:anywhere]">{{ policy.expression }}</dd></div>
                </dl>
              </details>
            </li>
          </ul>
        </component>
      </template>
    </div>
  </section>
</template>
