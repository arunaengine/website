// What the Desk knows about each kind of window: its name, icon, sizes and content component.
import { defineAsyncComponent, type Component } from 'vue'
import {
  AppWindow,
  ChartScatter,
  CirclePlus,
  Files,
  FileText,
  Hash,
  List,
  Play,
  Sparkles,
  Table2,
  Type,
} from '@lucide/vue'
import { asyncChunkError } from '@/lib/chunk-recovery'
import { IN_PROGRESS_WHERE } from './progress'
import type { WindowKind } from './types'

/** One kind of window as the Desk, Add to Desk and the window frame read it. */
export interface KindInfo {
  /** The name a person reads, in Add to Desk and as the title of an unnamed window. */
  name: string
  icon: Component
  /** Width, height, least width and least height, in grid steps of 24 px. */
  size: [number, number, number, number]
  /** A tool of the Workbench (Files, Start, Create, Assistant), listed apart from the elements. */
  tool: boolean
  /** The settings a new window of this kind starts with; a fresh object on every call. */
  defaults: () => Record<string, unknown>
  /** The window's content, loaded the first time a window of this kind shows. */
  component: Component
}

function lazy(loader: () => Promise<{ default: Component }>): Component {
  return defineAsyncComponent({ loader, onError: asyncChunkError })
}

/** Every window kind; each part owns the entry of its own kind. */
export const KINDS: Record<WindowKind, KindInfo> = {
  files: {
    name: 'Files',
    icon: Files,
    size: [28, 15, 14, 11],
    tool: true,
    defaults: () => ({}),
    component: lazy(() => import('./windows/FilesWindow.vue')),
  },
  start: {
    name: 'Run from catalog',
    icon: Play,
    size: [20, 15, 12, 8],
    tool: true,
    defaults: () => ({}),
    component: lazy(() => import('./windows/StartWindow.vue')),
  },
  create: {
    name: 'Create',
    icon: CirclePlus,
    size: [24, 9, 20, 8],
    tool: true,
    defaults: () => ({}),
    component: lazy(() => import('./windows/CreateWindow.vue')),
  },
  number: {
    name: 'Number',
    icon: Hash,
    size: [16, 6, 8, 5],
    tool: false,
    defaults: () => ({ expr: "count() from runs\nwhere state = 'Failed'" }),
    component: lazy(() => import('./windows/NumberWindow.vue')),
  },
  chart: {
    name: 'Chart',
    icon: ChartScatter,
    size: [24, 16, 14, 10],
    tool: false,
    defaults: () => ({ type: 'bars', expr: 'select state, count()\nfrom runs\ngroup by state' }),
    component: lazy(() => import('./windows/ChartWindow.vue')),
  },
  table: {
    name: 'Table',
    icon: Table2,
    size: [22, 14, 12, 7],
    tool: false,
    defaults: () => ({ expr: 'select name, state, ended\nfrom runs\norder by ended desc\nlimit 10' }),
    component: lazy(() => import('./windows/TableWindow.vue')),
  },
  list: {
    name: 'List',
    icon: List,
    size: [20, 12, 14, 6],
    tool: false,
    defaults: () => ({ counts: true, expr: `select *\nfrom runs\n${IN_PROGRESS_WHERE}` }),
    component: lazy(() => import('./windows/ListWindow.vue')),
  },
  note: {
    name: 'Note',
    icon: Type,
    // Room for the editor and its Save, or for the line that says why it cannot be saved.
    size: [12, 10, 8, 4],
    tool: false,
    defaults: () => ({}),
    component: lazy(() => import('./windows/NoteWindow.vue')),
  },
  file: {
    name: 'File view',
    icon: FileText,
    size: [22, 14, 12, 8],
    tool: false,
    defaults: () => ({}),
    component: lazy(() => import('./windows/FileWindow.vue')),
  },
  applet: {
    name: 'Applet',
    icon: AppWindow,
    size: [20, 16, 14, 10],
    tool: false,
    defaults: () => ({}),
    component: lazy(() => import('./windows/AppletWindow.vue')),
  },
  assistant: {
    name: 'Assistant',
    icon: Sparkles,
    size: [16, 20, 12, 12],
    tool: true,
    defaults: () => ({}),
    component: lazy(() => import('./windows/AssistantWindow.vue')),
  },
}
