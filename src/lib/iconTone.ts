// The color of each kind of thing, found by its icon, so a tile looks the same on every page: royal
// is data, aqua describes data, indigo computes, and every other icon is navy (people, nodes, keys,
// dates, settings). Green, amber and red are states and never belong to a kind of thing.
import type { Component } from 'vue'
import {
  AppWindow,
  ArrowLeftRight,
  Blocks,
  Boxes,
  Cable,
  Database,
  File,
  FileCode,
  FileCode2,
  FileInput,
  FileJson2,
  FileOutput,
  FileText,
  Files,
  Folder,
  FolderInput,
  FolderOpen,
  FolderOutput,
  FolderPlus,
  FolderSync,
  FolderTree,
  Gauge,
  GitBranch,
  Hammer,
  HardDrive,
  Info,
  Layers,
  LayoutDashboard,
  Library,
  List,
  ListChecks,
  ListOrdered,
  ListTodo,
  NotebookPen,
  Package,
  Play,
  Scale,
  Shapes,
  ShoppingBasket,
  Sparkles,
  SquareTerminal,
  Stamp,
  Star,
  Table2,
  Tag,
  Terminal,
  TriangleAlert,
  Upload,
  Workflow,
  Wrench,
  Zap,
} from '@lucide/vue'
import type { TileTone } from '@/components/ui/IconTile.vue'

const GROUPS: Array<[TileTone, Component[]]> = [
  ['royal', [ArrowLeftRight, Boxes, Cable, Database, File, FileInput, FileOutput, FileText, Files, Folder, FolderInput, FolderOpen, FolderOutput, FolderPlus, FolderSync, FolderTree, Gauge, HardDrive, Info, Layers, LayoutDashboard, List, ListOrdered, Package, ShoppingBasket, Sparkles, Star, Table2, Upload]],
  ['aqua', [FileJson2, ListChecks, Scale, Shapes, Stamp, Tag]],
  ['indigo', [AppWindow, Blocks, FileCode, FileCode2, GitBranch, Hammer, Library, ListTodo, NotebookPen, Play, SquareTerminal, Terminal, Workflow, Wrench, Zap]],
  ['warn', [TriangleAlert]],
]
const TONES = new Map(GROUPS.flatMap(([tone, icons]) => icons.map((icon) => [icon, tone] as const)))

export function iconTone(icon: Component | undefined): TileTone | undefined {
  return icon ? TONES.get(icon) : undefined
}
