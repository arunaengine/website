// The tabs of an applet's workspace, in their order. A further tab is one entry here: its value in
// `?tab=`, its label and icon, its component (which reads the workspace) and when it applies.
import type { Component } from 'vue'
import { Globe, LayoutDashboard, Settings } from '@lucide/vue'
import AppletDomains from './AppletDomains.vue'
import AppletOverview from './AppletOverview.vue'
import AppletSettings from './AppletSettings.vue'
import type { Workspace } from './workspace'

export interface WorkspaceTab {
  value: string
  label: string
  icon: Component
  component: Component
  /** Whether the tab applies to this applet; absent means always. */
  shown?: (workspace: Workspace) => boolean
}

export const WORKSPACE_TABS: readonly WorkspaceTab[] = [
  { value: 'overview', label: 'Overview', icon: LayoutDashboard, component: AppletOverview },
  { value: 'settings', label: 'Settings', icon: Settings, component: AppletSettings },
  {
    value: 'domains',
    label: 'Domains',
    icon: Globe,
    component: AppletDomains,
    // A domain that exists stays listed, also on a node that no longer serves custom domains.
    shown: (workspace) => workspace.applet.value.domains.length > 0 || workspace.record.settings.value?.hosting?.custom_domains === true,
  },
]
