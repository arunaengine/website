<script setup lang="ts">
// Tokens this node holds that grant access to the group, for its administrators.
import SectionRow from '@/components/settings/SectionRow.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Notice from '@/components/ui/Notice.vue'
import IconTile from '@/components/ui/IconTile.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { computed, ref, watch } from 'vue'
import { KeyRound } from '@lucide/vue'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { useRemotePicker } from '@/composables/usePicker'
import { refreshContext, sessionEpoch } from '@/composables/aruna/state'
import { listGroupTokens, revokeGroupToken, type GroupToken, type GroupTokenKind } from '@/lib/api'
import { stateVariant } from '@/lib/stateBadge'
import { errorMessage, formatDateTime, relativeTime, shortUserId } from '@/lib/utils'

const props = defineProps<{ groupId: string; reloadKey?: number }>()

const KIND_LABELS: Record<GroupTokenKind, string> = {
  session: 'Service account token',
  s3_credential: 'S3 key',
  s3_session: 'Temporary S3 key',
}

const { resolveUsers, cachedUser } = useUserDirectory()
const { localNodeId, displayName } = useRealmNodes()
const here = computed(() => (localNodeId.value ? displayName(localNodeId.value) : 'this node'))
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

function when(value: string | null, missing = 'Unknown'): string {
  return value ? formatDateTime(value) : missing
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
  <SectionRow v-if="none" id="group-tokens-heading" title="Tokens" :note="`None on ${here}`" :icon="KeyRound" info="Service account tokens and S3 keys bound to this group." />
  <section v-else aria-labelledby="group-tokens-heading">
    <SectionHeading id="group-tokens-heading" title="Tokens" :icon="KeyRound" :count="`on ${here}`" info="Service account tokens and S3 keys bound to this group." />
    <div class="surface overflow-x-auto">
    <div v-if="loadError" class="p-4"><Notice tone="error">{{ loadError }}</Notice></div>
    <div v-else-if="tokens === null" class="flex justify-center p-6"><Spinner label="Loading tokens" /></div>
    <table v-else class="data-table">
      <thead class="max-sm:hidden">
        <tr>
          <th scope="col" class="px-5!">Token</th>
          <th scope="col">Owner</th>
          <th scope="col">Created</th>
          <th scope="col">Last used</th>
          <th scope="col">Expires</th>
          <th scope="col"><span class="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="token in tokens" :key="`${token.kind}/${token.id}`">
          <td class="px-5! text-foreground">
            <span class="flex items-center gap-3">
              <IconTile :icon="KeyRound" size="sm" />
              <span class="min-w-0">
                <span class="flex flex-wrap items-center gap-x-2" :title="`ID ${token.id}`"><span class="font-medium">{{ KIND_LABELS[token.kind] }}</span><span class="font-mono text-xs text-muted-foreground">{{ ending(token) }}</span><Badge v-if="token.status !== 'active'" state size="sm" :variant="stateVariant(token.status)">{{ statusLabel(token) }}</Badge></span>
                <!-- A phone keeps two lines; the question before a revoke names the other times. -->
                <span class="flex flex-col type-secondary sm:hidden"><span>Owner: {{ owner(token) }}</span><span :title="when(token.expires_at, 'Never')">{{ token.expires_at ? `Expires ${relativeTime(token.expires_at)}` : 'Never expires' }}</span></span>
              </span>
            </span>
          </td>
          <td class="text-muted-foreground max-sm:hidden">{{ owner(token) }}</td>
          <td class="whitespace-nowrap tabular-nums text-muted-foreground max-sm:hidden">{{ when(token.created_at) }}</td>
          <td class="whitespace-nowrap tabular-nums text-muted-foreground max-sm:hidden">{{ when(token.last_used_at) }}</td>
          <td class="whitespace-nowrap tabular-nums text-muted-foreground max-sm:hidden" :title="when(token.expires_at, 'Never')">{{ token.expires_at ? relativeTime(token.expires_at) : 'Never' }}</td>
          <td class="px-5! text-right">
            <Button v-if="token.status === 'active' && token.kind !== 'session'" variant="outline" size="sm" :disabled="busy" @click="target = token; revokeError = null">Revoke</Button>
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
      :description="target ? `${KIND_LABELS[target.kind]} ${ending(target)} of ${owner(target)}, created ${when(target.created_at)}, last used ${when(target.last_used_at).replace('Unknown', 'at an unknown time')}. It stops working at once.` : undefined"
      confirm-label="Revoke"
      :busy="busy"
      :error="revokeError"
      @update:open="(open) => { if (!open) target = null }"
      @confirm="confirmRevoke"
    />
  </section>
</template>
