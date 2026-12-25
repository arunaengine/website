// Realms this browser has checked, kept per realm id with the newest descriptor. A starred
// realm is saved and listed in the picker; the others only give names to known realm ids.
// A stored descriptor is identity data, not proof that the realm is reachable now.
import { computed, ref } from 'vue'
import { fetchWithTimeout } from '@/lib/fetch'
import { formatCount } from '@/lib/formatCount'
import { formatBytes } from '@/lib/utils'
import {
  DescriptorError,
  loadRealm,
  verifyDescriptor,
  type RealmDescriptor,
  type Signed,
  type VerifiedRealm,
} from './descriptor'

const STORAGE_KEY = 'aruna.federation.realms'
const REGISTRY_TIMEOUT_MS = 10_000

export interface KnownRealm extends VerifiedRealm {
  saved: boolean
}

export type RememberResult = 'stored' | 'older'

function readStore(): Record<string, KnownRealm> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, KnownRealm>) : {}
  } catch {
    return {}
  }
}

const store = ref<Record<string, KnownRealm>>(readStore())

function writeStore(next: Record<string, KnownRealm>) {
  store.value = next
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // The in-memory list still works for this tab.
  }
}

function currentStore(): Record<string, KnownRealm> {
  const merged = { ...store.value }
  for (const [id, entry] of Object.entries(readStore())) {
    if (!merged[id] || entry.issuedAt >= merged[id].issuedAt) merged[id] = entry
  }
  return merged
}

export const knownRealms = computed(() => Object.values(store.value))
export const savedRealms = computed(() =>
  knownRealms.value.filter((realm) => realm.saved).sort((a, b) => a.name.localeCompare(b.name)),
)

export function knownRealm(realmId: string): KnownRealm | undefined {
  return store.value[realmId]
}

/**
 * Keeps a checked descriptor. An older one than the stored descriptor is refused and the
 * stored one stays; `save` stars the realm, and an unstarred realm keeps its star.
 */
export function rememberRealm(realm: VerifiedRealm, options: { save?: boolean } = {}): RememberResult {
  const base = currentStore()
  const current = base[realm.realmId]
  if (current && current.issuedAt > realm.issuedAt) {
    if (options.save && !current.saved) writeStore({ ...base, [realm.realmId]: { ...current, saved: true } })
    return 'older'
  }
  const saved = Boolean(options.save || current?.saved)
  writeStore({ ...base, [realm.realmId]: { ...realm, saved } })
  return 'stored'
}

export function setRealmSaved(realmId: string, saved: boolean) {
  const base = currentStore()
  const current = base[realmId]
  if (!current || current.saved === saved) store.value = base
  else writeStore({ ...base, [realmId]: { ...current, saved } })
}

/** Reloads the store, for another tab's change or a test. */
export function reloadRealms() {
  store.value = readStore()
}

export type RealmCheck =
  | { status: 'ok'; realm: VerifiedRealm }
  | { status: 'older' | 'unreachable'; message: string }
  | { status: 'mismatch'; message: string }

/**
 * Fetches a realm's descriptor from both routes before it is opened or saved. A stored realm
 * stays stored when it cannot be reached; an older or mismatching answer is never used.
 */
export async function checkRealm(
  address: string,
  options: { realmId?: string; save?: boolean; label?: string } = {},
): Promise<RealmCheck> {
  const label = options.label ?? address
  let realm: VerifiedRealm
  try {
    realm = await loadRealm(address)
  } catch (error) {
    if (error instanceof DescriptorError && error.reason === 'unreachable') {
      return { status: 'unreachable', message: `Cannot reach ${label}.` }
    }
    return { status: 'mismatch', message: 'Realm details do not match.' }
  }
  if (options.realmId && realm.realmId !== options.realmId) {
    return { status: 'mismatch', message: 'Realm details do not match.' }
  }
  if (rememberRealm(realm, { save: options.save }) === 'older') {
    return { status: 'older', message: `${realm.name} sent older details. Your saved details were kept.` }
  }
  return { status: 'ok', realm }
}

/**
 * Checks `realm` again right before a window of it opens: the same realm id, and details
 * no older than the ones the caller holds. Throws a `DescriptorError` otherwise.
 */
export async function recheckRealm(realm: VerifiedRealm): Promise<VerifiedRealm> {
  const result = await checkRealm(realm.portalUrl, { realmId: realm.realmId, label: realm.name })
  if (result.status === 'ok' && result.realm.issuedAt >= realm.issuedAt) return result.realm
  if (result.status === 'unreachable') throw new DescriptorError('unreachable', result.message)
  throw new DescriptorError('mismatch', result.status === 'ok' ? `${realm.name} sent older details.` : result.message)
}

export interface RealmKpis {
  live_datasets: number | null
  groups: number | null
  nodes_configured: number | null
}

/** Self-reported realm-wide totals; data counts stored and referenced bytes together. */
export interface RealmTotals {
  data_bytes: number
  objects: number
  datasets: number
  observed_at: number
}

interface RegistryEntry {
  realm_id: string
  registration: {
    payload: { descriptor: Signed<RealmDescriptor>; kpis: RealmKpis; observed_at: number }
  }
  received_at: number
  verified: boolean
  stale: boolean
  totals?: RealmTotals | null
}

export interface RegistryRealm {
  realm: VerifiedRealm
  kpis: RealmKpis
  observedAt: number
  verified: boolean
  stale: boolean
  totals: RealmTotals | null
}

/**
 * The registry's realms whose descriptors verify here. The registry signature over the
 * counts is not checked: counts are self-reported and only shown.
 */
export async function listRegistry(registryUrl: string, signal?: AbortSignal): Promise<RegistryRealm[]> {
  const base = registryUrl.endsWith('/') ? registryUrl : `${registryUrl}/`
  // The registry pages its list; the `x-next-cursor` header names the next page, absent on the last.
  const entries: RegistryEntry[] = []
  let cursor: string | null = null
  do {
    const url = new URL('v1/realms', base)
    if (cursor) url.searchParams.set('cursor', cursor)
    const response = await fetchWithTimeout(url, { headers: { Accept: 'application/json' }, signal }, REGISTRY_TIMEOUT_MS)
    if (!response.ok) throw new Error(`The registry answered ${response.status}.`)
    const page = (await response.json()) as RegistryEntry[]
    if (!Array.isArray(page)) throw new Error('The registry answer is malformed.')
    entries.push(...page)
    const next = response.headers.get('x-next-cursor')
    if (next && next === cursor) throw new Error('The registry answered the same page twice.')
    cursor = next
  } while (cursor)
  const listed = await Promise.all(
    entries.map(async (entry): Promise<RegistryRealm | null> => {
      try {
        const payload = entry.registration.payload
        const realm = await verifyDescriptor(payload.descriptor)
        if (realm.realmId !== entry.realm_id) return null
        return {
          realm,
          kpis: payload.kpis,
          observedAt: payload.observed_at,
          verified: entry.verified === true,
          stale: entry.stale === true,
          totals: entry.totals ?? null,
        }
      } catch {
        return null
      }
    }),
  )
  return listed.filter((entry): entry is RegistryRealm => entry !== null)
}

/** "12.3 TiB data · 1,234 objects · 42 datasets", or empty when the realm sent no totals. */
export function totalsLine(totals: RealmTotals | null): string {
  if (!totals) return ''
  return [
    `${formatBytes(totals.data_bytes)} data`,
    `${formatCount(totals.objects)} ${totals.objects === 1 ? 'object' : 'objects'}`,
    `${formatCount(totals.datasets)} ${totals.datasets === 1 ? 'dataset' : 'datasets'}`,
  ].join(' · ')
}

/** Realms whose name, description or id contains the query, without case. */
export function matchesQuery(realm: VerifiedRealm, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [realm.name, realm.description, realm.realmId, realm.portalUrl].some((value) =>
    value.toLowerCase().includes(needle),
  )
}
