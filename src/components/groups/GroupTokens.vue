<script setup lang="ts">
// Tokens this node holds that grant access to the group, for its administrators.
import SectionRow from '@/components/settings/SectionRow.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { computed, ref, watch } from 'vue'
import { Ban, KeyRound } from '@lucide/vue'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { useRemotePicker } from '@/composables/usePicker'
import { refreshContext, sessionEpoch } from '@/composables/aruna/state'
import { listGroupTokens, revokeGroupToken, type GroupToken, type GroupTokenKind } from '@/lib/api'
import { stateVariant } from '@/lib/stateBadge'
import { errorMessage, formatDateTime, shortUserId } from '@/lib/utils'

const props = defineProps<{ groupId: string; reloadKey?: number }>()

const KIND_LABELS: Record<GroupTokenKind, string> = {
  session: 'Service account token',
  s3_credential: 'S3 key',
  s3_session: 'S3 session',
}

const { resolveUsers, cachedUser } = useUserDirectory()
const target = ref<GroupToken | null>(null)
const busy = ref(false)
const revokeError = ref<string | null>(null)
// The node pages the tokens by cursor and may answer an empty page while more follow, so
// "no tokens" shows only once no page is left.
const pages = useRemotePicker<GroupToken>({
  fetchPage: async (_query, cursor) => {
    const { client } = refreshContext()
    const response = await listGroupTokens(props.groupId, client, cursor)
    void resolveUsers(response.tokens.map((token) => token.owner))
    return { items: response.tokens, next: response.next_cursor ?? null }
  },
  key: (token) => `${token.kind}/${token.id}`,
})
const tokens = computed(() => (pages.state.value === 'ready' ? pages.items.value : null))
const loadError = pages.error
const none = computed(() => !loadError.value && tokens.value?.length === 0 && !pages.hasPrevious.value)

function load() {
  return pages.search('')
}

watch([() => props.groupId, () => props.reloadKey, sessionEpoch], () => void load(), { immediate: true })

function owner(token: GroupToken): string {
  return cachedUser(token.owner)?.name ?? shortUserId(token.owner)
}

function when(value: string | null): string {
  return value ? formatDateTime(value) : 'Unknown'
}

// The end of the ID, which is no secret, tells two tokens of one owner apart.
const ending = (token: GroupToken) => (token.id.length > 8 ? `…${token.id.slice(-6)}` : token.id)

async function confirmRevoke() {
  const token = target.value
  if (!token || busy.value) return
  const { epoch, client } = refreshContext()
  busy.value = true
  revokeError.value = null
  try {
    await revokeGroupToken(props.groupId, token.kind, token.id, client)
    if (epoch !== sessionEpoch.value) return
    target.value = null
    await load()
  } catch (err) {
    if (epoch === sessionEpoch.value) revokeError.value = errorMessage(err)
  } finally {
    busy.value = false
  }
}

function statusLabel(token: GroupToken): string {
  return token.status.charAt(0).toUpperCase() + token.status.slice(1)
}
</script>

<template>
  <SectionRow v-if="none" id="group-tokens-heading" title="Tokens" note="None on this node" :icon="KeyRound" info="Service account tokens and S3 keys bound to this group." />
  <section v-else aria-labelledby="group-tokens-heading">
    <SectionHeading id="group-tokens-heading" title="Tokens" :icon="KeyRound" info="Service account tokens and S3 keys bound to this group, as this node holds them." />
    <div class="surface overflow-x-auto">
    <div v-if="loadError" class="p-4"><Notice tone="error">{{ loadError }}</Notice></div>
    <div v-else-if="tokens === null" class="flex justify-center p-6"><Spinner label="Loading tokens" /></div>
    <table v-else class="data-table data-table-stack">
      <thead>
        <tr>
          <th scope="col" class="px-5 py-2 text-left font-semibold">Owner</th>
          <th scope="col" class="px-5 py-2 text-left font-semibold">Kind</th>
          <th scope="col" class="px-5 py-2 text-left font-semibold">Created</th>
          <th scope="col" class="px-5 py-2 text-left font-semibold">Last used</th>
          <th scope="col" class="px-5 py-2 text-left font-semibold">Expires</th>
          <th scope="col" class="px-5 py-2 text-left font-semibold">Status</th>
          <th scope="col" class="px-5 py-2 text-right font-semibold">Actions</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="token in tokens" :key="`${token.kind}/${token.id}`" class="border-t border-border-subtle">
          <td class="px-5 py-2.5 text-sm text-foreground">{{ owner(token) }}</td>
          <td data-label="Kind" class="px-5 py-2.5 text-xs">{{ KIND_LABELS[token.kind] }}<span class="block font-mono text-muted-foreground" :title="`ID ${token.id}`">{{ ending(token) }}</span></td>
          <td data-label="Created" class="px-5 py-2.5 text-xs text-muted-foreground">{{ when(token.created_at) }}</td>
          <td data-label="Last used" class="px-5 py-2.5 text-xs text-muted-foreground">{{ when(token.last_used_at) }}</td>
          <td data-label="Expires" class="px-5 py-2.5 text-xs text-muted-foreground">{{ when(token.expires_at) }}</td>
          <td data-label="Status" class="px-5 py-2.5"><Badge state :variant="stateVariant(token.status)">{{ statusLabel(token) }}</Badge></td>
          <td class="px-5 py-2.5 text-right">
            <Button v-if="token.status === 'active'" variant="outline" size="sm" :disabled="busy" @click="target = token; revokeError = null">
              <Ban class="h-3.5 w-3.5" /> Revoke
            </Button>
          </td>
        </tr>
      </tbody>
    </table>
    <div v-if="tokens && (pages.hasPrevious.value || pages.hasNext.value)" class="flex items-center justify-end gap-2 border-t border-border-subtle px-5 py-2 text-xs text-muted-foreground">
      <span>Page {{ pages.page.value }}</span>
      <Button variant="outline" size="sm" :disabled="!pages.hasPrevious.value" @click="pages.previousPage()">Previous</Button>
      <Button variant="outline" size="sm" :disabled="!pages.hasNext.value" @click="pages.nextPage()">Next</Button>
    </div>
    </div>

    <ConfirmDialog
      :open="target !== null"
      title="Revoke token"
      :description="target ? `${KIND_LABELS[target.kind]} ${ending(target)} of ${owner(target)}. It stops working at once.` : undefined"
      confirm-label="Revoke"
      :busy="busy"
      :error="revokeError"
      @update:open="(open) => { if (!open) target = null }"
      @confirm="confirmRevoke"
    />
  </section>
</template>
