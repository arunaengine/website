// The one navigation definition. The portal sidebar, the desktop shell and the
// mobile bar all render this list, in this order.
import {
  Activity,
  BookOpen,
  Boxes,
  FileJson2,
  Laptop,
  LayoutDashboard,
  ListChecks,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  UserSearch,
  Workflow,
} from '@lucide/vue'
import type { TileTone } from '@/components/ui/IconTile.vue'
import { featureEnabled } from '@/lib/config'
import type { PortalFeature } from '@/lib/features'

export interface NavItem {
  to: string
  icon: unknown
  label: string
  exact?: boolean
  match?: string[]
  /** Rides the mobile bottom bar; everything else lands in its More sheet. */
  primary?: boolean
}

/** A break between blocks of destinations, drawn as a rule and never labelled. */
export interface NavSeparator {
  separator: true
}

export type NavEntry = NavItem | NavSeparator

export const navSeparator: NavSeparator = { separator: true }

export interface NavOptions {
  /** The desktop shell adds one entry for the node it embeds. */
  desktop: boolean
  isRealmAdmin: boolean
  canInspectUsers: boolean
  /** At least one AI provider is ready, the same gate as the top-bar launcher. */
  assistant?: boolean
  /** The user's feature switches; without it every feature is shown. */
  shown?: (feature: PortalFeature) => boolean
  /** Signed out on the web: only the sections that work without a session. */
  visitor?: boolean
}

/** One Compute entry as soon as either compute plane answers; the view degrades per flag. */
function computeEnabled(): boolean {
  return featureEnabled('tes') || featureEnabled('jobs')
}

// Onboarding and quarantine stay out of the sidebar; the Admin view's own side
// nav is the one place that reaches them.
function adminItems(options: NavOptions): NavItem[] {
  return [
    ...(options.isRealmAdmin ? [{ to: '/app/admin', icon: ShieldCheck, label: 'Admin', exact: true, match: ['/app/admin/onboarding', '/app/admin/quarantine'] }] : []),
    ...(options.canInspectUsers ? [{ to: '/app/admin/users', icon: UserSearch, label: 'Users' }] : []),
  ]
}

export function navEntries(options: NavOptions): NavEntry[] {
  const admin = adminItems(options)
  const shown = options.shown ?? (() => true)
  if (options.visitor) return visitorEntries(shown)
  return [
    {
      to: '/app',
      icon: LayoutDashboard,
      label: options.desktop ? 'Home' : 'Dashboard',
      exact: true,
      primary: true,
    },
    { to: '/app/buckets', icon: Boxes, label: 'Data', primary: true },
    { to: '/app/datasets', icon: FileJson2, label: 'Datasets', match: ['/app/datasets'], primary: true },
    ...(shown('profiles') ? [{ to: '/app/profiles', icon: ListChecks, label: 'Profiles' }] : []),
    // Notebooks and workflows live in the Workbench, so any of their switches keeps the one entry.
    ...((computeEnabled() && shown('compute')) || (featureEnabled('tes') && shown('notebooks'))
      || (featureEnabled('workflows') && shown('workflows'))
      ? [{ to: '/app/compute', icon: Workflow, label: 'Workbench', match: ['/app/compute', '/app/notebooks'], primary: true }]
      : []),
    ...(options.assistant && shown('assistant') ? [{ to: '/app/assistant', icon: Sparkles, label: 'Assistant' }] : []),
    navSeparator,
    // A folder page belongs to This computer, where its folder is listed.
    ...(options.desktop
      ? [{ to: '/app/device', icon: Laptop, label: 'This computer', match: ['/app/device', '/app/folders'] }]
      : []),
    { to: '/app/groups', icon: Users, label: 'Groups', primary: true },
    { to: '/app/status', icon: Activity, label: 'Status' },
    { to: '/app/settings', icon: Settings, label: 'Settings' },
    { to: '/app/docs/v1', icon: BookOpen, label: 'Docs', match: ['/app/docs'] },
    ...(admin.length ? [navSeparator, ...admin] : []),
  ]
}

// Public data, datasets, profiles and the docs; everything else needs a session.
function visitorEntries(shown: (feature: PortalFeature) => boolean): NavEntry[] {
  return [
    { to: '/app', icon: LayoutDashboard, label: 'Dashboard', exact: true, primary: true },
    { to: '/app/buckets', icon: Boxes, label: 'Data', primary: true },
    { to: '/app/datasets', icon: FileJson2, label: 'Datasets', match: ['/app/datasets'], primary: true },
    ...(shown('profiles') ? [{ to: '/app/profiles', icon: ListChecks, label: 'Profiles', primary: true }] : []),
    navSeparator,
    { to: '/app/docs/v1', icon: BookOpen, label: 'Docs', match: ['/app/docs'] },
  ]
}

/** Tour anchors the settings tabs bind, keyed by tab id. */
export const SETTINGS_TAB_ANCHORS: Record<string, string> = {
  access: 'settings-access',
  assistant: 'settings-assistant',
  keys: 'settings-keys',
}

/** Stable in-app tour anchor for a sidebar entry, derived from its label. */
export function navAnchor(label: string): string {
  return `nav-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
}

/** True while the route sits on the entry's own destination or below it. */
export function navItemActive(item: NavItem, path: string, notebooks = false): boolean {
  // The notebooks flavour of the data view belongs to Compute, not to Data.
  if (notebooks) return item.to === '/app/compute'
  const under = (prefix: string) => path === prefix || path.startsWith(`${prefix}/`)
  // An exact entry is still active on the paths it also matches.
  if (item.exact) return path === item.to || (item.match ?? []).some(under)
  return (item.match ?? [item.to]).some(under)
}

// One tone per kind of thing, the same in the sidebar, on the page headers and in lists.
const TONES: Record<string, TileTone> = {
  '/app/datasets': 'aqua',
  '/app/profiles': 'aqua',
  '/app/compute': 'indigo',
  '/app/assistant': 'sky',
  '/app/groups': 'sky',
  '/app/status': 'ok',
  '/app/admin': 'indigo',
  '/app/admin/users': 'sky',
}

/** The tone of an entry's icon tile. */
export function navTone(item: NavItem): TileTone {
  return TONES[item.to] ?? 'royal'
}

/** The icon of the open page wears the color of that page. */
export const NAV_ICON: Partial<Record<TileTone, string>> = {
  royal: '[&>svg]:text-primary',
  aqua: '[&>svg]:text-cyan-700 dark:[&>svg]:text-aruna-aqua',
  indigo: '[&>svg]:text-aruna-indigo dark:[&>svg]:text-indigo-300',
  sky: '[&>svg]:text-sky-700 dark:[&>svg]:text-aruna-sky',
  ok: '[&>svg]:text-status-ok',
}

/** The one row shape every sidebar entry wears, destinations and actions alike. */
export function navRowClass(collapsed: boolean): string {
  return [
    'flex w-full items-center gap-2.5 rounded-lg py-2 text-[13px] font-medium transition-colors',
    collapsed ? 'justify-center px-0' : 'px-2.5',
  ].join(' ')
}
