import type { Component } from 'vue'
import { FileJson2, Gauge, Gavel, Globe, HardDrive, Key, ListTodo, Plug, SlidersHorizontal, Sparkles, Users, Workflow } from '@lucide/vue'

// The realm administration tabs. A tab a feature gate turns off is neither
// offered nor reachable by URL. Record placement and Data placement are two
// different machines, so neither is called just "Placement".
export interface AdminTab {
  id: string
  label: string
  icon: Component
  /** The part of the list the tab stands in; a line parts them. */
  part: 'use' | 'placement' | 'offer'
}

const tab = (part: AdminTab['part'], id: string, label: string, icon: Component): AdminTab => ({ id, label, icon, part })

export function adminTabs(features: { placement: boolean; policies: boolean; jobs?: boolean; plugins?: boolean }): AdminTab[] {
  return [
    tab('use', 'realm', 'Quota and usage', Gauge),
    tab('use', 'groups', 'Groups', Users),
    tab('use', 'compute', 'Compute', Workflow),
    ...(features.jobs ? [tab('use', 'jobs', 'System jobs', ListTodo)] : []),
    ...(features.placement
      ? [
          tab('placement', 'placement', 'Record placement', FileJson2),
          tab('placement', 'data-placement', 'Data placement', HardDrive),
        ]
      : []),
    ...(features.policies ? [tab('placement', 'policies', 'Request policies', Gavel)] : []),
    tab('offer', 'assistant', 'Assistant', Sparkles),
    tab('offer', 'secrets', 'Secrets', Key),
    tab('offer', 'federation', 'Federation', Globe),
    tab('offer', 'portal-features', 'Features', SlidersHorizontal),
    ...(features.plugins ? [tab('offer', 'plugins', 'Plugins', Plug)] : []),
  ]
}
