// Browser providers are direct connections whose key lives in this browser
// session or, when the user chose so, sealed on the node. Node-managed
// provider summaries and the realm's central assistant are merged with both lists.
import { computed, ref, watch } from 'vue'
import {
  apiErrorMessage,
  CENTRAL_PROVIDER_ID,
  centralProvider,
  deleteAssistantProvider,
  fetchAssistantModels,
  getCentralAssistant,
  listAssistantProviders,
  type AssistantModel,
  type AssistantProvider,
  type CentralAssistant,
} from '@/lib/api'
import {
  createBrowserProviderStore,
  missingBrowserKey,
  validateBrowserProvider,
  type BrowserProvider,
} from '@/lib/assistant/browserProviders'
import { errorMessage } from '@/lib/utils'
import { apiBaseUrl, authToken, sessionEpoch, sessionRestored, userInfo } from './aruna/state'
import { assistantAvailable, assistantRemovedProvider, noteOffered } from './assistantState'
import { useUserVault } from './useUserVault'

/** Where a browser provider's key is kept. */
export type ProviderStorage = 'session' | 'node'

export interface BrowserProviderTestResponse {
  ok: boolean
  message: string
}

const KEY_GONE = 'Enter the key again in settings to list models.'

const browserStore = createBrowserProviderStore()
const vault = useUserVault()
const nodeProviders = ref<AssistantProvider[]>([])
const central = ref<CentralAssistant | null>(null)
/** Set when the realm assistant could not be read for another reason than being absent. */
const centralUnavailable = ref(false)
const providers = ref<AssistantProvider[]>([])
const loading = ref(false)
const loaded = ref(false)
const error = ref<string | null>(null)
const listedModels = ref<Record<string, AssistantModel[]>>({})
const modelErrors = ref<Record<string, string>>({})
const modelLoads = new Map<string, Promise<AssistantModel[]>>()
let nodeGeneration = 0
let inFlight: { epoch: number; generation: number; identity: string; promise: Promise<void> } | null = null

function client() {
  return { baseUrl: apiBaseUrl.value, token: authToken.value }
}

function directSummary(provider: BrowserProvider): AssistantProvider {
  const base = {
    provider_id: provider.id,
    kind: provider.kind,
    label: provider.label,
    models: provider.models?.length ? provider.models : [{ id: provider.model }],
    default_model: provider.model,
    status: 'ready' as const,
    // Direct providers have no node creation timestamp; this field is only
    // retained for the existing summary consumers.
    created_at: new Date(0).toISOString(),
  }
  if (provider.kind === 'anthropic') return base
  return {
    ...base,
    base_url: provider.baseUrl,
    header_names: Object.keys(provider.headers ?? {}),
  }
}

/** The keys on the node are listed only while they are unlocked. */
function sealed(): BrowserProvider[] {
  return vault.state.value === 'unlocked' ? vault.providers.value : []
}

function clearModels(providerId: string) {
  const { [providerId]: _models, ...remaining } = listedModels.value
  const { [providerId]: _error, ...errors } = modelErrors.value
  listedModels.value = remaining
  modelErrors.value = errors
  modelLoads.delete(providerId)
}

function rebuild() {
  // A setup without allowed models cannot answer anyone yet; an unreachable one stays listed.
  const shared = centralUnavailable.value
    ? [unreachableCentral()]
    : central.value?.models.length ? [centralProvider(central.value)] : []
  providers.value = [
    ...shared,
    ...browserStore.state.providers.map(directSummary),
    ...sealed().map(directSummary),
    ...nodeProviders.value,
  ]
  assistantAvailable.value = authenticated()
    && (centralUnavailable.value || providers.value.some((provider) => provider.status === 'ready'))
}

function unreachableCentral(): AssistantProvider {
  const known = central.value ? centralProvider(central.value) : null
  return {
    provider_id: CENTRAL_PROVIDER_ID,
    kind: known?.kind ?? 'openai_compatible',
    label: known?.label ?? 'Realm assistant',
    models: known?.models ?? [],
    status: 'error',
    created_at: new Date(0).toISOString(),
  }
}

// The node context in which the realm had no assistant: it is not asked again until that changes.
let centralAbsent: number | null = null
// The node, account and session contexts without one during this page load; a reload asks again.
const absentMarks = new Set<string>()

function absentMark(): string {
  return JSON.stringify([apiBaseUrl.value, identityKey(), sessionEpoch.value])
}

function rememberAbsent(mark: string | null) {
  if (mark) absentMarks.add(mark)
  else absentMarks.clear()
}

function knownAbsent(): boolean {
  return absentMarks.has(absentMark())
}

/** The setup, null when none exists; a failure other than 404 marks it unreachable. */
async function readCentral(): Promise<{ setup: CentralAssistant | null; unreachable: boolean }> {
  if (centralAbsent === nodeGeneration || knownAbsent()) return { setup: null, unreachable: false }
  const generation = nodeGeneration
  const mark = absentMark()
  try {
    const setup = await getCentralAssistant(client())
    if (!setup && generation === nodeGeneration) {
      centralAbsent = generation
      rememberAbsent(mark)
    }
    return { setup, unreachable: false }
  } catch {
    return { setup: central.value, unreachable: true }
  }
}

function direct(providerId: string): BrowserProvider | null {
  return browserStore.state.providers.find((provider) => provider.id === providerId)
    ?? sealed().find((provider) => provider.id === providerId)
    ?? null
}

function storageOf(providerId: string): ProviderStorage | null {
  if (browserStore.state.providers.some((provider) => provider.id === providerId)) return 'session'
  return sealed().some((provider) => provider.id === providerId) ? 'node' : null
}

function upsert(list: BrowserProvider[], next: BrowserProvider): BrowserProvider[] {
  return list.some((entry) => entry.id === next.id)
    ? list.map((entry) => (entry.id === next.id ? next : entry))
    : [...list, next]
}

// The node is written first in both directions, so a failed save leaves the
// provider where it was instead of in both places.
async function place(validated: BrowserProvider, storage: ProviderStorage, previous: ProviderStorage | null) {
  if (storage === 'node') {
    await vault.saveProviders(upsert(vault.providers.value, validated))
    if (previous === 'session') browserStore.remove(validated.id)
  } else {
    if (previous === 'node') await vault.saveProviders(vault.providers.value.filter((entry) => entry.id !== validated.id))
    browserStore.upsert(validated)
  }
  clearModels(validated.id)
  rebuild()
}

function identityKey(): string {
  return userInfo.value?.user.user_id ?? ''
}

function authenticated(): boolean {
  return Boolean(authToken.value.trim() && identityKey())
}

function currentNodeContext(epoch: number, generation: number, identity: string): boolean {
  return epoch === sessionEpoch.value && generation === nodeGeneration && identity === identityKey()
}

async function revalidate(epoch: number, generation: number, identity: string): Promise<void> {
  loading.value = true
  error.value = null
  void vault.load()
  try {
    // The realm assistant is read on its own, so a failed own list never hides its state.
    const [listed, read] = await Promise.all([
      listAssistantProviders(client()).then(
        (response) => ({ providers: response.providers, failed: false, cause: null as unknown }),
        (cause: unknown) => ({ providers: [], failed: true, cause }),
      ),
      readCentral(),
    ])
    if (!currentNodeContext(epoch, generation, identity)) return
    nodeProviders.value = listed.providers
    central.value = read.setup
    centralUnavailable.value = read.unreachable
    rebuild()
    noteOffered(assistantAvailable.value)
    if (listed.failed) error.value = apiErrorMessage(listed.cause)
    else loaded.value = true
  } finally {
    if (currentNodeContext(epoch, generation, identity)) {
      loading.value = false
      if (inFlight?.epoch === epoch && inFlight.generation === generation && inFlight.identity === identity) {
        inFlight = null
      }
    }
  }
}

function resetNodeCache() {
  nodeGeneration += 1
  nodeProviders.value = []
  central.value = null
  centralUnavailable.value = false
  loaded.value = false
  loading.value = false
  error.value = null
  inFlight = null
  listedModels.value = {}
  modelErrors.value = {}
  modelLoads.clear()
  rebuild()
}

function resetBrowserSession() {
  if (!sessionRestored()) {
    browserStore.clear()
    noteOffered(false)
  }
  resetNodeCache()
}

// Token or node changes clear direct credentials immediately, except the stored token restored
// at startup. A user-info-only change only invalidates node Codex summaries and in-flight loads.
watch(sessionEpoch, resetBrowserSession, { flush: 'sync' })
watch(() => userInfo.value?.user.user_id ?? '', resetNodeCache)
let heldRebuilds = 0
watch([vault.state, vault.providers], () => {
  if (!heldRebuilds) rebuild()
})

export function useAssistantProviders() {
  /** Revalidates the node-managed provider summaries once per concurrent wave. */
  function load(): Promise<void> {
    rebuild()
    if (!authenticated()) return Promise.resolve()
    const epoch = sessionEpoch.value
    const generation = nodeGeneration
    const identity = identityKey()
    if (inFlight?.epoch === epoch && inFlight.generation === generation && inFlight.identity === identity) {
      return inFlight.promise
    }
    const promise = revalidate(epoch, generation, identity)
    inFlight = { epoch, generation, identity, promise }
    return promise
  }

  /** After the realm assistant was set up or removed here: it is read again with the providers. */
  function centralChanged(): Promise<void> {
    centralAbsent = null
    rememberAbsent(null)
    inFlight = null
    return load()
  }

  /** Reads the realm assistant and today's usage again, as after a turn or an outage. */
  async function refreshCentral(): Promise<void> {
    if (!authenticated() || (!central.value && !centralUnavailable.value)) return
    const epoch = sessionEpoch.value
    const generation = nodeGeneration
    const identity = identityKey()
    const read = await readCentral()
    if (!currentNodeContext(epoch, generation, identity)) return
    central.value = read.setup
    centralUnavailable.value = read.unreachable
    rebuild()
  }

  /** Serves the local direct providers and refreshes node providers behind them. */
  function ensureLoaded(): void {
    if (loaded.value) {
      void load()
      return
    }
    void load()
  }

  async function create(provider: BrowserProvider, storage: ProviderStorage = 'session'): Promise<AssistantProvider> {
    const validated = validateBrowserProvider(provider)
    await place(validated, storage, null)
    return directSummary(validated)
  }

  /** Saves the edit; a different `storage` moves the provider there as well. */
  async function update(
    providerId: string,
    provider: BrowserProvider,
    storage?: ProviderStorage,
  ): Promise<AssistantProvider> {
    const previous = storageOf(providerId)
    if (!previous) throw new Error('Only browser-owned providers can be edited here.')
    const validated = validateBrowserProvider({ ...provider, id: providerId })
    await place(validated, storage ?? previous, previous)
    return directSummary(validated)
  }

  async function move(providerId: string, storage: ProviderStorage): Promise<void> {
    const current = direct(providerId)
    if (!current) return
    await update(providerId, current, storage)
  }

  /** Remembers what a model refused on the stored record, so the next turn skips it. */
  async function learnModel(providerId: string, modelId: string, patch: Partial<AssistantModel>): Promise<void> {
    const current = direct(providerId)
    if (!current) return
    const known = current.models ?? []
    const models = known.some((entry) => entry.id === modelId)
      ? known.map((entry) => (entry.id === modelId ? { ...entry, ...patch } : entry))
      : [...known, { id: modelId, ...patch }]
    await update(providerId, { ...current, models })
  }

  // The chat hears about a removal before the list changes, so a selection
  // that named the provider is dropped instead of falling back to the next.
  function announceRemoval(providerId: string) {
    const gone = providers.value.find((provider) => provider.provider_id === providerId)
    if (gone) assistantRemovedProvider.value = { id: gone.provider_id, label: gone.label }
  }

  async function remove(providerId: string): Promise<void> {
    const storage = storageOf(providerId)
    if (storage === 'session') {
      announceRemoval(providerId)
      browserStore.remove(providerId)
      rebuild()
      return
    }
    if (storage === 'node') {
      const gone = providers.value.find((provider) => provider.provider_id === providerId)
      heldRebuilds += 1
      try {
        await vault.saveProviders(vault.providers.value.filter((entry) => entry.id !== providerId))
        if (gone) assistantRemovedProvider.value = { id: gone.provider_id, label: gone.label }
      } finally {
        heldRebuilds -= 1
        rebuild()
      }
      return
    }
    const nodeProvider = nodeProviders.value.find((provider) => provider.provider_id === providerId)
    if (!nodeProvider) return
    await deleteAssistantProvider(providerId, client())
    announceRemoval(providerId)
    nodeProviders.value = nodeProviders.value.filter((provider) => provider.provider_id !== providerId)
    rebuild()
  }

  /** Tests a candidate only; no provider state is changed on success or failure. */
  async function check(provider: BrowserProvider): Promise<BrowserProviderTestResponse> {
    try {
      const validated = validateBrowserProvider(provider)
      const [{ dynamicTool, generateText, jsonSchema }, { buildBrowserModel }] = await Promise.all([
        import('ai'),
        import('@/lib/assistant/browserModels'),
      ])
      const probeToolName = 'assistant_connection_probe'
      const result = await generateText({
        model: buildBrowserModel(validated),
        prompt: `Call ${probeToolName} exactly once to verify that this provider accepts function tools.`,
        tools: {
          [probeToolName]: dynamicTool({
            description: 'A harmless connection test. It accepts no arguments and returns a fixed result.',
            inputSchema: jsonSchema({ type: 'object', properties: {}, additionalProperties: false }),
            execute: async () => ({ ok: true }),
          }),
        },
        // New Claude models refuse a forced tool, and thinking counts toward the output limit.
        toolChoice: validated.kind === 'anthropic' ? 'auto' : { type: 'tool', toolName: probeToolName },
        maxOutputTokens: validated.kind === 'anthropic' ? 2_000 : 128,
        maxRetries: 0,
        providerOptions: validated.kind === 'openai_compatible' && validated.protocol === 'responses'
          ? { openai: { store: false } }
          : undefined,
      })
      if (!result.toolCalls.some((call) => call.toolName === probeToolName)) {
        throw new Error('The provider did not accept the function-tool connection test.')
      }
      return { ok: true, message: 'The provider accepted function tools.' }
    } catch (cause) {
      return { ok: false, message: errorMessage(cause) }
    }
  }

  async function models(provider: BrowserProvider): Promise<AssistantModel[]> {
    const { fetchBrowserProviderModels } = await import('@/lib/assistant/browserModels')
    return fetchBrowserProviderModels(validateBrowserProvider(provider))
  }

  async function fetchModels(providerId: string): Promise<AssistantModel[]> {
    const local = direct(providerId)
    if (local) return models(local)
    const response = await fetchAssistantModels(providerId, client())
    return response.models
  }

  /** Lists what a configured provider offers today, once per session. */
  function listModels(providerId: string): Promise<AssistantModel[]> {
    if (!providerId) return Promise.resolve([])
    const cached = listedModels.value[providerId]
    if (cached) return Promise.resolve(cached)
    const local = direct(providerId)
    // Without the tab-held key the listing cannot run, and the stored id alone
    // would look like the only model this provider offers.
    if (local && missingBrowserKey(local)) {
      modelErrors.value = { ...modelErrors.value, [providerId]: KEY_GONE }
      return Promise.resolve([])
    }
    const running = modelLoads.get(providerId)
    if (running) return running
    const load = fetchModels(providerId)
      .then((listed) => {
        if (modelLoads.get(providerId) !== load) return []
        listedModels.value = { ...listedModels.value, [providerId]: listed }
        return listed
      })
      .catch((cause: unknown) => {
        if (modelLoads.get(providerId) !== load) return []
        const message = `The model list could not be read: ${apiErrorMessage(cause)}`
        modelErrors.value = { ...modelErrors.value, [providerId]: message }
        return []
      })
      .finally(() => { if (modelLoads.get(providerId) === load) modelLoads.delete(providerId) })
    modelLoads.set(providerId, load)
    return load
  }

  rebuild()
  return {
    providers,
    central,
    centralUnavailable,
    refreshCentral,
    centralChanged,
    loading,
    loaded,
    error,
    ready: computed(() => authenticated() ? providers.value.filter((provider) => provider.status === 'ready') : []),
    load,
    ensureLoaded,
    create,
    update,
    move,
    learnModel,
    remove,
    check,
    models,
    listedModels,
    modelErrors,
    listModels,
    direct,
    storageOf,
  }
}
