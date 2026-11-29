import type { RouteLocationNormalized } from 'vue-router'

// Query keys that open a dialog over the page they are on: a run (`run`) or system job (`job`)
// shown in place, a task of a workflow run (`task`), a file's details (`object`) and an item of
// the Approvals page (`open`).
const DIALOG_KEYS = ['run', 'job', 'task', 'object', 'open']

/** True when only a dialog key of the same page's query changed, so the page keeps its place. */
export function dialogOnly(to: RouteLocationNormalized, from: RouteLocationNormalized): boolean {
  if (to.path !== from.path || to.hash !== from.hash) return false
  const keys = new Set([...Object.keys(to.query), ...Object.keys(from.query)])
  const changed = [...keys].filter((key) => String(to.query[key] ?? '') !== String(from.query[key] ?? ''))
  return changed.length > 0 && changed.every((key) => DIALOG_KEYS.includes(key))
}
