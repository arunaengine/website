// Inputs remembered as defaults for later runs and launches, one record per API base, account
// and group in this browser. Keys name what is remembered: `run:<container path>` or
// `workflow:<id>:<field>`. A broken or missing record reads as empty.
import { apiBaseUrl, userInfo } from '@/composables/aruna/state'

const KEY = 'aruna.inputDefaults.'

/** The record's place in storage: one per API base, account and group. */
export function defaultsKey(group: string): string {
  return `${KEY}${apiBaseUrl.value}|${userInfo.value?.user.user_id ?? ''}|${group}`
}

export function readDefaults(group: string): Record<string, unknown> {
  if (!group || !userInfo.value) return {}
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(defaultsKey(group)) ?? '{}') as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Stores each value under its name; `null` forgets it. */
export function rememberDefaults(group: string, values: Record<string, unknown>) {
  if (!group || !userInfo.value) return
  const next = { ...readDefaults(group) }
  for (const [name, value] of Object.entries(values)) {
    if (value === null) delete next[name]
    else next[name] = value
  }
  try {
    globalThis.localStorage?.setItem(defaultsKey(group), JSON.stringify(next))
  } catch {
    // A full or blocked storage keeps the defaults of earlier runs.
  }
}
