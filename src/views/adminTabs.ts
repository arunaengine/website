import type { Component } from 'vue'
import { FileJson2, Gauge, Globe, HardDrive, Key, ListTodo, Plug, ShieldAlert, SlidersHorizontal, Sparkles, Users, Workflow } from '@lucide/vue'

// The realm administration tabs. A tab a feature gate turns off is neither
// offered nor reachable by URL. Record placement and Data placement are two
// different machines, so neither is called just "Placement".
export interface AdminTab {
  id: string
  label: string
  icon: Component
}

const tab = (id: string, label: string, icon: Component): AdminTab => ({ id, label, icon })

export function adminTabs(features: { placement: boolean; policies: boolean; jobs?: boolean; plugins?: boolean }): AdminTab[] {
  return [
    tab('realm', 'Quota and usage', Gauge),
    tab('groups', 'Groups', Users),
    tab('compute', 'Compute', Workflow),
    tab('assistant', 'Assistant', Sparkles),
    ...(features.jobs ? [tab('jobs', 'System jobs', ListTodo)] : []),
    ...(features.placement
      ? [
          tab('placement', 'Record placement', FileJson2),
          tab('data-placement', 'Data placement', HardDrive),
        ]
      : []),
    ...(features.policies ? [tab('policies', 'Request policies', ShieldAlert)] : []),
    tab('secrets', 'Secrets', Key),
    tab('federation', 'Federation', Globe),
    tab('portal-features', 'Features', SlidersHorizontal),
    ...(features.plugins ? [tab('plugins', 'Plugins', Plug)] : []),
  ]
}
