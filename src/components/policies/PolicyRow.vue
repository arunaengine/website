<script setup lang="ts">
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import Switch from '@/components/ui/Switch.vue'
import Textarea from '@/components/ui/Textarea.vue'
import { computed, ref, watch } from 'vue'
import { CheckCircle2, ChevronDown, ShieldAlert, Trash2, XCircle } from '@lucide/vue'
import { usePolicies } from '@/composables/usePolicies'
import { errorMessage } from '@/lib/utils'
import {
  MAX_POLICY_EXPRESSION_BYTES,
  POLICY_KINDS,
  expressionBytes,
  policyProblems,
  type Policy,
  type ValidatePolicyResponse,
} from '@/lib/policies'

const props = defineProps<{ policy: Policy; canAdmin: boolean; startOpen?: boolean }>()
const emit = defineEmits<{
  (e: 'update', policy: Policy): void
  (e: 'remove'): void
}>()

const { validatePolicy } = usePolicies()

const open = ref(props.startOpen ?? false)
const checking = ref(false)
const checkError = ref<string | null>(null)
const analysis = ref<ValidatePolicyResponse | null>(null)

const kindOptions = POLICY_KINDS.map((k) => ({ value: k.kind, label: k.label }))
const kindHint = computed(
  () => POLICY_KINDS.find((k) => k.kind === props.policy.kind)?.description ?? '',
)

const problems = computed(() => policyProblems(props.policy))
const problemFor = (field: 'name' | 'expression' | 'when') =>
  problems.value.find((p) => p.field === field)?.message

const bytes = computed(() => expressionBytes(props.policy.expression))
const nearCap = computed(() => bytes.value > MAX_POLICY_EXPRESSION_BYTES * 0.8)

// A stale verdict next to an edited expression reads as a fresh pass.
watch(
  () => [props.policy.expression, props.policy.when, props.policy.kind],
  () => {
    analysis.value = null
    checkError.value = null
  },
)

function patch(fields: Partial<Policy>) {
  emit('update', { ...props.policy, ...fields })
}

async function check() {
  checking.value = true
  checkError.value = null
  try {
    analysis.value = await validatePolicy({
      kind: props.policy.kind,
      when: props.policy.when?.trim() || null,
      expression: props.policy.expression,
    })
  } catch (err) {
    analysis.value = null
    checkError.value = errorMessage(err)
  } finally {
    checking.value = false
  }
}

const summary = computed(() => props.policy.expression.trim() || 'No expression')
</script>

<template>
  <div class="px-5 py-3">
    <div class="flex items-center gap-3">
      <IconTile :icon="ShieldAlert" size="sm" class="self-start" />
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span class="text-sm font-medium" :class="policy.enabled ? 'text-foreground' : 'text-muted-foreground'">{{ policy.name || 'Unnamed policy' }}</span>
          <span class="text-[13px] text-muted-foreground">Effect: {{ policy.kind === 'require' ? 'Require' : 'Deny' }}</span>
          <Badge v-if="problems.length" state variant="warn" size="sm">Incomplete</Badge>
        </div>
        <p v-if="!open" class="mt-0.5 truncate font-mono text-xs leading-[18px] text-muted-foreground max-sm:hidden">{{ summary }}</p>
      </div>

      <Switch
        :checked="policy.enabled"
        :disabled="!canAdmin"
        :aria-label="`Enable ${policy.name || 'policy'}`"
        @update:checked="patch({ enabled: $event })"
      />
      <Button v-if="canAdmin" variant="ghost" size="icon-sm" class="text-muted-foreground max-sm:-mx-1" :aria-label="`Remove ${policy.name || 'policy'}`" @click="emit('remove')">
        <Trash2 class="h-4 w-4" />
      </Button>
      <Button variant="ghost" size="icon-sm" class="text-muted-foreground" :aria-expanded="open" :aria-label="open ? 'Collapse policy' : 'Expand policy'" @click="open = !open">
        <ChevronDown class="h-4 w-4 transition-transform" :class="open ? 'rotate-180' : ''" />
      </Button>
    </div>
    <!-- On a phone the expression takes the whole width below the controls. -->
    <p v-if="!open" class="mt-1 pl-11 font-mono text-xs leading-[18px] text-muted-foreground [overflow-wrap:anywhere] sm:hidden">{{ summary }}</p>

    <div v-if="open" class="mt-3 space-y-3 border-t border-border-subtle pt-3">
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-muted-foreground">Name</span>
          <Input
            :model-value="policy.name"
            :disabled="!canAdmin"
            :invalid="problemFor('name') ? 'error' : undefined"
            placeholder="no-public-writes"
            @update:model-value="patch({ name: String($event) })"
          />
          <span v-if="problemFor('name')" class="mt-1 block text-xs text-destructive">
            {{ problemFor('name') }}
          </span>
        </label>
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-muted-foreground">Kind</span>
          <Select
            :model-value="String(policy.kind)"
            :options="kindOptions"
            :disabled="!canAdmin"
            aria-label="Policy kind"
            @update:model-value="patch({ kind: $event })"
          />
          <span class="mt-1 block text-xs text-muted-foreground">{{ kindHint }}</span>
        </label>
      </div>

      <label class="block">
        <span class="mb-1 block text-xs font-medium text-muted-foreground">
          Guard
        </span>
        <Textarea
          :model-value="policy.when ?? ''"
          :disabled="!canAdmin"
          :invalid="problemFor('when') ? 'error' : undefined"
          rows="2"
          placeholder='permission == "write"'
          @update:model-value="patch({ when: $event })"
        />
        <span v-if="problemFor('when')" class="mt-1 block text-xs text-destructive">
          {{ problemFor('when') }}
        </span>
      </label>

      <label class="block">
        <span class="mb-1 flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>Expression</span>
          <span :class="nearCap ? 'text-status-warn' : ''">
            {{ bytes }} / {{ MAX_POLICY_EXPRESSION_BYTES }} bytes
          </span>
        </span>
        <Textarea
          :model-value="policy.expression"
          :disabled="!canAdmin"
          :invalid="problemFor('expression') ? 'error' : undefined"
          rows="3"
          placeholder='anonymous &amp;&amp; permission == "write"'
          @update:model-value="patch({ expression: $event })"
        />
        <span v-if="problemFor('expression')" class="mt-1 block text-xs text-destructive">
          {{ problemFor('expression') }}
        </span>
      </label>

      <div class="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" :disabled="checking || !policy.expression.trim()" @click="check">
          {{ checking ? 'Checking…' : 'Check syntax' }}
        </Button>
        <span v-if="checkError" class="text-xs text-destructive">{{ checkError }}</span>
        <span v-else-if="analysis?.valid" class="flex items-center gap-1 text-xs text-status-ok">
          <CheckCircle2 class="h-3.5 w-3.5" /> Compiles
        </span>
        <span v-else-if="analysis" class="flex items-center gap-1 text-xs text-destructive">
          <XCircle class="h-3.5 w-3.5" /> Does not compile
        </span>
      </div>

      <div v-if="analysis" class="space-y-1.5 text-xs">
        <p v-for="error in analysis.errors" :key="error" class="font-mono text-destructive">{{ error }}</p>
        <p v-if="analysis.unknown_variables.length" class="text-status-warn">
          Unknown variables: <span class="font-mono">{{ analysis.unknown_variables.join(', ') }}</span>
          (these are always absent, so the policy fails closed at request time).
        </p>
        <p v-if="analysis.unknown_functions.length" class="text-status-warn">
          Unknown functions: <span class="font-mono">{{ analysis.unknown_functions.join(', ') }}</span>
        </p>
        <p v-if="analysis.valid && analysis.referenced_variables.length" class="text-muted-foreground">
          Reads: <span class="font-mono">{{ analysis.referenced_variables.join(', ') }}</span>
        </p>
      </div>
    </div>
  </div>
</template>
