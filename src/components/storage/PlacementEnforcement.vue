<script setup lang="ts">
// What this one node did with the copies it holds. A copy that no longer fits
// its rules is held back here; nothing is moved and nothing is deleted.
import { ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import FactTile from '@/components/ui/FactTile.vue'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { placementPoliciesErrorMessage } from '@/lib/placementPolicies'
import type {
  CopyViolationBody,
  DiagnosticsResponse,
  QuarantineResolveResponse,
} from '@/lib/placementPolicies'
import { formatNumber, truncateMiddle } from '@/lib/utils'
import { Ban, CircleCheck, CopyCheck, HardDrive, MapPin, RotateCcw, ShieldAlert, Unlink, UserX } from '@lucide/vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'

const props = defineProps<{ ready: boolean; revision?: number }>()

const { getPlacementDiagnostics, resolvePlacementQuarantine } = usePlacementPolicies()

const diagnostics = ref<DiagnosticsResponse | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
const busy = ref(false)
const actionError = ref<string | null>(null)
const result = ref<QuarantineResolveResponse | null>(null)
const releaseTarget = ref<CopyViolationBody | null>(null)

async function load(cursor?: string) {
  loading.value = true
  loadError.value = null
  try {
    diagnostics.value = await getPlacementDiagnostics({ cursor, limit: 128 })
  } catch (error) {
    diagnostics.value = null
    loadError.value = placementPoliciesErrorMessage(error)
  } finally {
    loading.value = false
  }
}

// The refresh of the page header reads this again too.
watch(() => props.revision, () => { if (props.ready) void load() })

watch(() => props.ready, (ready) => { if (ready) void load() }, { immediate: true })

async function revalidateAll() {
  if (busy.value) return
  busy.value = true
  actionError.value = null
  result.value = null
  try {
    result.value = await resolvePlacementQuarantine({ action: 'revalidate' })
    await load()
  } catch (error) {
    actionError.value = placementPoliciesErrorMessage(error, 'quarantine')
  } finally {
    busy.value = false
  }
}

async function releaseCopy() {
  const target = releaseTarget.value
  if (!target || busy.value) return
  busy.value = true
  actionError.value = null
  result.value = null
  try {
    result.value = await resolvePlacementQuarantine({
      action: 'release',
      bucket: target.bucket,
      key: target.key,
      version_id: target.version_id,
    })
    releaseTarget.value = null
    await load()
  } catch (error) {
    actionError.value = placementPoliciesErrorMessage(error, 'quarantine')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section>
    <SectionHeading title="Local enforcement" :icon="ShieldAlert" :level="3" info="What this node did with the copies it holds. Nothing is moved or deleted.">
      <template #actions>
        <Button variant="outline" size="sm" :disabled="busy" @click="revalidateAll">
          <RotateCcw class="size-3.5" /> {{ busy ? 'Checking…' : 'Recheck' }}
        </Button>
      </template>
    </SectionHeading>
    <div v-if="loading && !diagnostics" class="space-y-2"><Skeleton class="h-16" /><Skeleton class="h-32" /></div>
    <ErrorPanel v-else-if="loadError" :message="loadError" @retry="() => load()" />
    <div v-else-if="diagnostics" class="surface divide-y divide-border-subtle">
      <dl class="grid grid-cols-2 gap-x-4 gap-y-5 px-5 py-4 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
        <FactTile :icon="diagnostics.serving_blocked ? Ban : CircleCheck" :tone="diagnostics.serving_blocked ? 'failed' : 'ok'" label="Governed data">
          {{ diagnostics.serving_blocked ? 'Not served' : 'Served' }}
          <Badge state v-if="diagnostics.policy_draining" variant="warn" size="sm" class="ml-1">Draining</Badge>
        </FactTile>
        <FactTile :icon="MapPin" label="Reported location">{{ diagnostics.subject_location ?? 'Not published' }}</FactTile>
        <FactTile :icon="CopyCheck" label="Copies checked">{{ formatNumber(diagnostics.observed) }}</FactTile>
        <FactTile :icon="HardDrive" label="Stored here">{{ formatNumber(diagnostics.registered) }}</FactTile>
        <FactTile v-if="diagnostics.quarantined" :icon="ShieldAlert" tone="warn" label="Held back">{{ formatNumber(diagnostics.quarantined) }}</FactTile>
        <FactTile v-if="diagnostics.unresolved_departed" :icon="UserX" tone="warn" label="Owner left the realm">{{ formatNumber(diagnostics.unresolved_departed) }}</FactTile>
      </dl>

      <table v-if="diagnostics.violations.length" class="data-table data-table-tall data-table-stack [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-5 max-sm:[&_td]:px-5!">
        <caption class="sr-only">Copies this node holds back, with the exact version each belongs to.</caption>
        <thead>
          <tr>
            <th>Bucket and key</th>
            <th>Version</th>
            <th>Why</th>
            <th><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="violation in diagnostics.violations" :key="`${violation.bucket}:${violation.key}:${violation.version_id}`">
            <td>
              <div class="font-medium">{{ violation.bucket }}</div>
              <div class="break-all font-mono text-xs text-muted-foreground">{{ violation.key }}</div>
            </td>
            <td data-label="Version" class="font-mono text-xs" :title="violation.version_id">{{ truncateMiddle(violation.version_id) }}</td>
            <td data-label="Why">
              <Badge state :variant="violation.state === 'quarantined' ? 'destructive' : 'warn'" size="sm">
                {{ violation.state === 'quarantined' ? 'No longer fits its rules' : 'Owner left the realm' }}
              </Badge>
            </td>
            <td class="text-right">
              <Button variant="outline" size="sm" :disabled="busy" @click="releaseTarget = violation">Release</Button>
            </td>
          </tr>
        </tbody>
      </table>
      <EmptyState v-else compact bare :icon="CircleCheck" title="No copies withheld" />

      <div v-if="diagnostics.cursor" class="flex justify-end px-5 py-3">
        <Button variant="outline" size="sm" :disabled="loading" :aria-busy="loading" @click="load(diagnostics.cursor)">
          <Spinner v-if="loading" label="Loading the next page" class="text-current" /> Next page
        </Button>
      </div>
    </div>

    <RefusalNote v-if="actionError" :message="actionError" class="mt-3" />
    <p v-else-if="result" class="mt-3 text-[13px] text-status-ok" role="status">
      {{ result.released ? 'Released the copy. ' : '' }}
      Looked at {{ result.scanned }}, restored {{ result.restored }}, held back {{ result.quarantined }}.
      {{ result.cleared ? 'This node serves governed data again.' : 'This node keeps holding data back.' }}
    </p>

    <Dialog :open="releaseTarget !== null" @update:open="(value: boolean) => { if (!value && !busy) releaseTarget = null }">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="Unlink">Release copy</DialogTitle>
          <DialogDescription>
            This node stops holding the exact version below. If it was the last one held back,
            governed data is served again here.
          </DialogDescription>
        </DialogHeader>
        <div v-if="releaseTarget" class="rounded-md border border-border bg-muted/20 p-3 font-mono text-xs">
          <div>{{ releaseTarget.bucket }}</div>
          <div class="break-all">{{ releaseTarget.key }}</div>
          <div>{{ releaseTarget.version_id }}</div>
        </div>
        <RefusalNote v-if="actionError" :message="actionError" />
        <DialogFooter>
          <DialogClose as-child><Button variant="outline" :disabled="busy">Cancel</Button></DialogClose>
          <Button variant="destructive" :disabled="busy" @click="releaseCopy">
            {{ busy ? 'Releasing…' : 'Release this version' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
</template>
