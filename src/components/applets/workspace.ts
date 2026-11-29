// What every tab of an applet's workspace shares: the record and its host's settings, the caller's
// rights and features, and the one line above the tabs that says how the last change went.
import { computed, inject, provide, ref, type ComputedRef, type InjectionKey, type Ref } from 'vue'
import type { Applet } from '@/lib/api/applets'
import type { Access, Features } from '@/lib/applets/rights'
import type { Subject } from '@/lib/applets/refusals'
import { useAppletAccess } from './access'
import type { ChangeResult } from './hosted'
import type { AppletCall, AppletRecord } from './record'

export interface Workspace {
  record: AppletRecord
  /** Set once the record is read; tabs render only then. */
  applet: ComputedRef<Applet>
  access: ComputedRef<Access>
  features: ComputedRef<Features>
  said: Ref<ChangeResult | null>
  /** Sends one change and says how it went above the tabs; a dialog shows its own failure. */
  change: (key: string, call: AppletCall, done: (next: Applet) => string, subject?: Subject, place?: 'page' | 'dialog') => Promise<ChangeResult>
}

const KEY: InjectionKey<Workspace> = Symbol('applet workspace')

export function provideWorkspace(record: AppletRecord): Workspace {
  const { access, features } = useAppletAccess()
  const said = ref<ChangeResult | null>(null)
  const applet = computed(() => record.applet.value!)
  const workspace: Workspace = {
    record,
    applet,
    access: computed(() => (record.applet.value ? access(record.applet.value.group_id) : { read: null, write: null, admin: null })),
    features: computed(() => (record.applet.value ? features(record.applet.value.group_id, record.applet.value.host_node) : { applets: null, automations: null })),
    said,
    async change(key, call, done, subject, place = 'page') {
      said.value = null
      const result = await record.act(key, call, done, subject)
      if (result.ok || place === 'page') said.value = result
      return result
    },
  }
  provide(KEY, workspace)
  return workspace
}

export function useWorkspace(): Workspace {
  const found = inject(KEY)
  if (!found) throw new Error('An applet tab needs the applet workspace around it.')
  return found
}
