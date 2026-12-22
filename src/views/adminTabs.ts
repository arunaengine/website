import type { Component } from 'vue'
import { Cpu, FileJson2, Gauge, HardDrive, Key, ListTodo, Network, Plug, ShieldCheck, SlidersHorizontal, Sparkles, Users } from '@lucide/vue'
import type { TileTone } from '@/components/ui/IconTile.vue'

// The realm administration tabs. A tab a feature gate turns off is neither
// offered nor reachable by URL. Record placement and Data placement are two
// different machines, so neither is called just "Placement".
export interface AdminTab {
  id: string
  label: string
  icon: Component
  tone: TileTone
}

const tab = (id: string, label: string, icon: Component, tone: TileTone): AdminTab => ({ id, label, icon, tone })

export function adminTabs(features: { placement: boolean; policies: boolean; jobs?: boolean; plugins?: boolean }): AdminTab[] {
  return [
    tab('realm', 'Quota & usage', Gauge, 'royal'),
    tab('groups', 'Groups', Users, 'sky'),
    tab('compute', 'Compute', Cpu, 'indigo'),
    tab('assistant', 'Assistant', Sparkles, 'sky'),
    ...(features.jobs ? [tab('jobs', 'Jobs', ListTodo, 'indigo')] : []),
    ...(features.placement
      ? [
          tab('placement', 'Record placement', FileJson2, 'aqua'),
          tab('data-placement', 'Data placement', HardDrive, 'royal'),
        ]
      : []),
    ...(features.policies ? [tab('policies', 'Policies', ShieldCheck, 'indigo')] : []),
    tab('secrets', 'Secrets', Key, 'warn'),
    tab('federation', 'Federation', Network, 'ok'),
    tab('portal-features', 'Features', SlidersHorizontal, 'indigo'),
    ...(features.plugins ? [tab('plugins', 'Plugins', Plug, 'indigo')] : []),
  ]
}
