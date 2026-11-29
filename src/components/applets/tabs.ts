// The tabs of an applet's workspace, in their order. A further tab is one entry here: its value in
// `?tab=`, its label and icon, its component (which reads the workspace) and when it applies.
import type { Component } from 'vue'
import { FileCode, GitCommitHorizontal, Globe, Hammer, LayoutDashboard, Settings } from '@lucide/vue'
import AppletDomains from './AppletDomains.vue'
import AppletOverview from './AppletOverview.vue'
import AppletSettings from './AppletSettings.vue'
import AppletDrafts from './drafts/AppletDrafts.vue'
import AppletSource from './source/AppletSource.vue'
import AppletVersions from './versions/AppletVersions.vue'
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
  { value: 'source', label: 'Source', icon: FileCode, component: AppletSource },
  // The node lists drafts only to a caller who may change the group's data.
  { value: 'drafts', label: 'Drafts', icon: Hammer, component: AppletDrafts, shown: (workspace) => workspace.applet.value.repository !== null && workspace.access.value.write === true },
  { value: 'versions', label: 'Versions', icon: GitCommitHorizontal, component: AppletVersions },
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
