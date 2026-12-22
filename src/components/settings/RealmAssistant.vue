<script setup lang="ts">
// The realm assistant an admin sets up for every member: the provider, its key,
// the models members may pick and how many calls each member gets per day.
import { computed, onMounted, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import FactTile from '@/components/ui/FactTile.vue'
import TechnicalDetails from '@/components/ui/TechnicalDetails.vue'
import Input from '@/components/ui/Input.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { apiBaseUrl, authToken } from '@/composables/aruna/state'
import { useAssistantProviders } from '@/composables/useAssistantProviders'
import { useUserDirectory } from '@/composables/useUserDirectory'
import {
  ADDABLE_PROVIDER_KINDS,
  PROVIDER_KIND_LABELS,
  SESSION_HEADER,
  apiErrorMessage,
  deleteCentralAssistant,
  getCentralAssistant,
  putCentralAssistant,
  testCentralAssistant,
  type AssistantProviderKind,
  type CentralAssistant,
} from '@/lib/api'
import { formatDateTime, relativeTime } from '@/lib/utils'
import { CircleCheck, CircleX, PlugZap, RefreshCw, Save, Server, Trash2, UserRound } from '@lucide/vue'

const USER_HEADER = 'x-user-id'

const providers = useAssistantProviders()
const { resolveUsers, cachedUser } = useUserDirectory()

const setup = ref<CentralAssistant | null>(null)
const loading = ref(true)
const busy = ref(false)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)
const confirmRemove = ref(false)
const tested = ref<{ ok: boolean; message: string; at: string } | null>(null)

const kind = ref<AssistantProviderKind>('openai_compatible')
const label = ref('Realm assistant')
const baseUrl = ref('')
const apiKey = ref('')
const available = ref<string[]>([])
const allowed = ref<string[]>([])
const defaultModel = ref('')
const dailyLimit = ref('')
const userHeader = ref(USER_HEADER)
const sessionHeader = ref(SESSION_HEADER)

const kindOptions = ADDABLE_PROVIDER_KINDS.map((value) => ({ value, label: PROVIDER_KIND_LABELS[value] }))
const changedBy = computed(() => {
  const id = setup.value?.admin?.changed_by
  return id ? cachedUser(id)?.name ?? id : ''
})

// The form as it was last read or stored, so Save waits for a change.
const formText = () => JSON.stringify([kind.value, label.value, baseUrl.value, apiKey.value, allowed.value, defaultModel.value, dailyLimit.value, userHeader.value, sessionHeader.value])
const baseline = ref('')
const dirty = computed(() => formText() !== baseline.value)

function client() {
  return { baseUrl: apiBaseUrl.value, token: authToken.value }
}

function fill(next: CentralAssistant | null) {
  setup.value = next
  apiKey.value = ''
  if (!next) return
  kind.value = next.kind
  label.value = next.label
  baseUrl.value = next.admin?.base_url ?? ''
  allowed.value = next.models.map((model) => model.id)
  available.value = [...new Set([...allowed.value, ...available.value])]
  defaultModel.value = next.default_model ?? ''
  dailyLimit.value = next.daily_limit == null ? '' : String(next.daily_limit)
  userHeader.value = next.admin?.user_header ?? USER_HEADER
  sessionHeader.value = next.admin?.session_header ?? SESSION_HEADER
  if (next.admin) void resolveUsers([next.admin.changed_by])
  baseline.value = formText()
}

async function run(action: () => Promise<void>) {
  busy.value = true
  error.value = null
  notice.value = null
  try {
    await action()
  } catch (cause) {
    error.value = apiErrorMessage(cause)
  } finally {
    busy.value = false
  }
}

async function test() {
  const result = await testCentralAssistant(client())
  tested.value = { ok: result.ok, message: result.message, at: new Date().toISOString() }
  if (result.ok) available.value = [...new Set([...allowed.value, ...result.models.map((model) => model.id)])]
}

function toggle(id: string) {
  allowed.value = allowed.value.includes(id) ? allowed.value.filter((entry) => entry !== id) : [...allowed.value, id]
  if (!allowed.value.includes(defaultModel.value)) defaultModel.value = allowed.value[0] ?? ''
}

function limitValue(): number | null {
  const text = dailyLimit.value.trim()
  if (!text) return null
  const value = Number(text)
  if (!Number.isInteger(value) || value < 0) throw new Error('The daily limit must be a whole number.')
  return value
}

async function save() {
  await run(async () => {
    const saved = await putCentralAssistant({
      kind: kind.value,
      label: label.value.trim() || 'Realm assistant',
      ...(apiKey.value ? { api_key: apiKey.value } : {}),
      ...(baseUrl.value.trim() ? { base_url: baseUrl.value.trim() } : {}),
      models: allowed.value.map((id) => ({ id })),
      ...(defaultModel.value ? { default_model: defaultModel.value } : {}),
      daily_limit: limitValue(),
      user_header: userHeader.value.trim() || USER_HEADER,
      session_header: sessionHeader.value.trim() || SESSION_HEADER,
    }, client())
    fill(saved)
    notice.value = allowed.value.length ? 'Saved.' : 'Saved. Load the models and allow at least one.'
    void providers.centralChanged()
  })
}

async function remove() {
  await run(async () => {
    await deleteCentralAssistant(client())
    confirmRemove.value = false
    tested.value = null
    fill(null)
    notice.value = 'The realm assistant was removed.'
    void providers.centralChanged()
  })
}

onMounted(async () => {
  try {
    fill(await getCentralAssistant(client()))
    if (setup.value) await test()
  } catch (cause) {
    error.value = apiErrorMessage(cause)
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <section aria-label="Realm assistant">
    <Spinner v-if="loading" label="Loading the realm assistant" />
    <div v-else class="grid gap-4 lg:grid-cols-3">
      <div class="surface self-start lg:col-span-2">
        <div class="grid gap-4 p-5 sm:grid-cols-2">
          <label class="space-y-1.5">
            <span class="text-xs font-medium">Kind</span>
            <Select
              :model-value="kind"
              :options="kindOptions"
              aria-label="Kind"
              @update:model-value="(value: string) => (kind = value as AssistantProviderKind)"
            />
          </label>
          <label class="space-y-1.5">
            <span class="text-xs font-medium">Display name</span>
            <Input v-model="label" aria-label="Name shown to members" />
          </label>
          <label class="space-y-1.5 sm:col-span-2">
            <span class="text-xs font-medium">Address</span>
            <Input v-model="baseUrl" class="font-mono" aria-label="Address" placeholder="https://chat.example.org/api" />
          </label>
          <label class="space-y-1.5">
            <span class="text-xs font-medium">API key</span>
            <Input
              v-model="apiKey"
              type="password"
              autocomplete="off"
              aria-label="API key"
              :placeholder="setup ? 'Saved, type to replace' : 'Paste the key'"
            />
          </label>
          <label class="space-y-1.5">
            <span class="text-xs font-medium">Daily limit</span>
            <span class="relative block">
              <Input v-model="dailyLimit" inputmode="numeric" class="pr-28 tabular-nums" placeholder="No limit" aria-label="Daily limit per member" />
              <span class="pointer-events-none absolute right-3 top-2 text-sm text-muted-foreground">calls per day</span>
            </span>
            <span class="block text-xs text-muted-foreground">Per member, resets at 00:00 UTC</span>
          </label>
          <div class="sm:col-span-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-medium">Allowed models</span>
              <Button variant="outline" size="sm" :disabled="busy || !setup" @click="run(test)">
                <RefreshCw class="size-3.5" /> Load models
              </Button>
            </div>
            <p v-if="!available.length" class="mt-2 border-t border-border-subtle pt-3 text-[13px] text-muted-foreground">
              {{ setup ? 'No models loaded' : 'Save first to load models' }}
            </p>
            <div v-else class="mt-2 divide-y divide-border-subtle border-t border-border-subtle">
              <label
                v-for="id in available"
                :key="id"
                class="flex items-center gap-3 py-2.5 text-sm last:pb-0"
                :class="allowed.includes(id) ? '' : 'text-muted-foreground'"
              >
                <input type="checkbox" :checked="allowed.includes(id)" :aria-label="`Allow ${id}`" @change="toggle(id)" />
                <span class="font-mono">{{ id }}</span>
                <span v-if="id === defaultModel" class="ml-auto text-xs text-muted-foreground">Default</span>
                <button
                  v-else-if="allowed.includes(id)"
                  type="button"
                  class="ml-auto text-xs text-primary hover:underline"
                  @click.prevent="defaultModel = id"
                >
                  Make default
                </button>
              </label>
            </div>
          </div>
          <Notice v-if="error || notice" :tone="error ? 'error' : 'success'" class="sm:col-span-2">{{ error ?? notice }}</Notice>
          <Notice v-if="confirmRemove" tone="warning" class="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
            <span>Remove realm assistant for all members</span>
            <span class="flex gap-2">
              <Button variant="destructive" size="sm" :disabled="busy" @click="remove">Remove</Button>
              <Button variant="outline" size="sm" @click="confirmRemove = false">Keep it</Button>
            </span>
          </Notice>
        </div>
        <TechnicalDetails label="Session headers">
          <div class="grid gap-4 sm:grid-cols-2">
            <label class="space-y-1.5">
              <span class="text-xs font-medium">User header</span>
              <Input v-model="userHeader" class="font-mono" aria-label="User header" />
            </label>
            <label class="space-y-1.5">
              <span class="text-xs font-medium">Chat header</span>
              <Input v-model="sessionHeader" class="font-mono" aria-label="Chat header" />
            </label>
          </div>
          <p class="mt-3! type-secondary">Anonymous user and chat IDs only</p>
        </TechnicalDetails>
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-5 py-3">
          <Button
            v-if="setup"
            variant="outline"
            size="sm"
            :disabled="busy"
            @click="confirmRemove = true"
          >
            <Trash2 class="size-3.5" /> Remove
          </Button>
          <span v-else />
          <span class="ml-auto flex flex-wrap items-center justify-end gap-2">
            <!-- Where the facts stand below the form, the connection is named beside its test. -->
            <span v-if="setup && tested" class="mr-1 text-[13px] lg:hidden" :class="tested.ok ? 'text-status-ok' : 'text-destructive'">{{ tested.ok ? 'Connected' : 'Not connected' }}</span>
            <Button variant="outline" size="sm" :disabled="busy || !setup" @click="run(test)">
              <PlugZap class="size-3.5" /> Test
            </Button>
            <Button size="sm" :disabled="busy || !dirty" @click="save"><Save class="size-3.5" /> Save</Button>
          </span>
        </div>
      </div>
      <dl v-if="setup" class="surface space-y-5 self-start p-5">
        <FactTile :icon="!tested ? PlugZap : tested.ok ? CircleCheck : CircleX" :tone="!tested ? 'muted' : tested.ok ? 'ok' : 'failed'" label="Connection" class="max-lg:hidden">
          {{ !tested ? 'Not tested yet' : tested.ok ? 'Connected' : 'Not connected' }}
          <span v-if="tested" class="block type-secondary font-normal">{{ tested.ok ? `Tested ${relativeTime(tested.at)}` : tested.message }}</span>
        </FactTile>
        <template v-if="setup.admin">
          <FactTile :icon="UserRound" label="Last change">{{ changedBy }}<span class="block type-secondary font-normal">{{ formatDateTime(setup.admin.changed_at) }}</span></FactTile>
          <FactTile :icon="Server" label="Kept on"><NodeLabel :node-id="setup.admin.holder_node" class="[&_span]:text-[15px]" /></FactTile>
        </template>
      </dl>
    </div>
  </section>
</template>
