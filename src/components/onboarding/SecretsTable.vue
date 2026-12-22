<script setup lang="ts">
// Outstanding-secrets table over VIEW-MODEL rows (SecretRow), not the raw API
// type, so the device-enrollment flow (aruna#271) can map its own enrollments
// into the same table, with presence labels ("online"/"offline") via the
// optional per-row statusLabel/statusVariant overrides and an "Evict" action
// via the revokeLabel prop. All labels/variants/links are supplied by the
// caller; no onboarding copy or API calls live here. Revoke is an inline
// two-step confirm; no extra dialog component. Every extension is an optional
// prop defaulting to today's behaviour, so the AdminOnboardingView call site is
// unchanged.
import { computed, onUnmounted, ref } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import type { BadgeVariant } from '@/components/nodes/node-display'
import { truncateMiddle } from '@/lib/utils'

export interface SecretRow {
  id: string
  kindLabel: string
  kindVariant: BadgeVariant
  // Owner a device enrollment is bound to (aruna#271): the raw user id plus the
  // caller's resolved display for it. Only rendered when showOwner is set.
  owner?: string | null
  ownerLabel?: string
  // null = never expires.
  expiresAt: number | null
  expiresHint?: string
  status: 'outstanding' | 'claimed' | 'expired'
  // Optional overrides for the status badge (aruna#271 renders presence as
  // "online"/"offline"/"not in realm"); default to the status text/variant.
  statusLabel?: string
  statusVariant?: BadgeVariant
  claimedBy?: string | null
  // Rendered as a RouterLink when set (e.g. a deep link to Status).
  claimedLink?: RouteLocationRaw | null
}

const props = withDefaults(
  defineProps<{
    rows: SecretRow[]
    busyIds: string[]
    canRevoke: boolean
    // Action label + empty copy (aruna#271 uses "Evict"); default to today's values.
    revokeLabel?: string
    emptyText?: string
    // In-progress label shown while a row is being revoked/evicted (aruna#271
    // uses "Evicting…"); default to today's value.
    busyLabel?: string
    // First-column header and whether the owner column renders at all; a
    // self-scoped device list has one owner and gains nothing from it.
    kindHeader?: string
    showOwner?: boolean
  }>(),
  {
    revokeLabel: 'Revoke',
    emptyText: 'No outstanding onboarding secrets.',
    busyLabel: 'Revoking…',
    kindHeader: 'Kind',
    showOwner: false,
  },
)
const emit = defineEmits<{ (e: 'revoke', id: string): void }>()

const busy = computed(() => new Set(props.busyIds))

// Live clock for the expiry countdown; 1s cadence, cleared on unmount.
const nowMs = ref(Date.now())
const clock = window.setInterval(() => (nowMs.value = Date.now()), 1000)
onUnmounted(() => window.clearInterval(clock))

function expiresLabel(row: SecretRow): string {
  if (row.expiresAt == null) return 'never'
  const remaining = Math.floor(row.expiresAt - nowMs.value / 1000)
  if (remaining <= 0) return 'expired'
  const h = Math.floor(remaining / 3600)
  const m = Math.floor((remaining % 3600) / 60)
  const s = remaining % 60
  if (h > 0) return `in ${h}h ${m}m`
  if (m > 0) return `in ${m}m ${s}s`
  return `in ${s}s`
}

const STATUS_VARIANT: Record<SecretRow['status'], BadgeVariant> = {
  outstanding: 'outline',
  claimed: 'success',
  expired: 'secondary',
}

// Inline two-step confirm so revoke needs no extra dialog component; the pending
// confirm auto-resets after 4s.
const confirmingId = ref<string | null>(null)
let confirmTimer: number | undefined

function requestRevoke(id: string) {
  window.clearTimeout(confirmTimer)
  confirmingId.value = id
  confirmTimer = window.setTimeout(() => (confirmingId.value = null), 4000)
}

function confirmRevoke(id: string) {
  window.clearTimeout(confirmTimer)
  confirmingId.value = null
  emit('revoke', id)
}

onUnmounted(() => window.clearTimeout(confirmTimer))
</script>

<template>
  <div class="overflow-x-auto">
    <table class="data-table data-table-stack [&_:is(th,td):first-child]:pl-5! [&_:is(th,td):last-child]:pr-5! max-sm:[&_td]:px-5!">
      <thead>
        <tr>
          <th>{{ props.kindHeader }}</th>
          <th v-if="props.showOwner">Owner</th>
          <th>Enrollment ID</th>
          <th>Expires</th>
          <th>Status</th>
          <th />
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td>
            <Badge size="sm" :variant="row.kindVariant">{{ row.kindLabel }}</Badge>
          </td>
          <td v-if="props.showOwner" data-label="Owner">
            <span v-if="row.owner" class="text-[13px] text-foreground" :title="row.owner">
              {{ row.ownerLabel ?? row.owner }}
            </span>
            <span v-else class="text-xs text-muted-foreground">n/a</span>
          </td>
          <td data-label="Enrollment ID">
            <div class="flex items-center gap-1.5">
              <code class="font-mono text-[13px] text-foreground" :title="row.id">{{ truncateMiddle(row.id, 8, 6) }}</code>
              <CopyButton :value="row.id" label="Copy enrollment id" />
            </div>
          </td>
          <td data-label="Expires">
            <div class="tabular-nums text-[13px] text-foreground">{{ expiresLabel(row) }}</div>
            <div v-if="row.expiresHint" class="text-xs text-muted-foreground">{{ row.expiresHint }}</div>
          </td>
          <td data-label="Status">
            <div class="flex flex-col items-start gap-0.5">
              <Badge state size="sm" :variant="row.statusVariant ?? STATUS_VARIANT[row.status]">{{ row.statusLabel ?? row.status }}</Badge>
              <RouterLink
                v-if="row.status === 'claimed' && row.claimedBy && row.claimedLink"
                :to="row.claimedLink"
                class="font-mono text-xs text-primary hover:underline"
                :title="row.claimedBy"
              >
                {{ truncateMiddle(row.claimedBy, 8, 6) }}
              </RouterLink>
              <span
                v-else-if="row.status === 'claimed' && row.claimedBy"
                class="font-mono text-xs text-muted-foreground"
                :title="row.claimedBy"
              >
                {{ truncateMiddle(row.claimedBy, 8, 6) }}
              </span>
            </div>
          </td>
          <td class="text-right">
            <template v-if="canRevoke">
              <span v-if="busy.has(row.id)" class="text-xs text-muted-foreground">{{ props.busyLabel }}</span>
              <Button
                v-else-if="confirmingId === row.id"
                variant="destructive"
                size="sm"
                @click="confirmRevoke(row.id)"
              >
                Confirm {{ props.revokeLabel.toLowerCase() }}
              </Button>
              <Button
                v-else
                variant="outline"
                size="sm"
                @click="requestRevoke(row.id)"
              >
                {{ props.revokeLabel }}
              </Button>
            </template>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="props.showOwner ? 6 : 5" class="px-3 py-8 text-center text-xs text-muted-foreground">
            {{ props.emptyText }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
