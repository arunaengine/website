// The color of each kind of thing, found by its icon, so a tile looks the same on every page: blue
// holds data, teal describes or builds, violet runs, cyan is people and notebooks, green is a node.
import type { Component } from 'vue'
import {
  Activity,
  AppWindow,
  Boxes,
  Cable,
  Database,
  File,
  FileJson2,
  Files,
  Folder,
  FolderOpen,
  FolderSync,
  GitBranch,
  HardDrive,
  Inbox,
  Key,
  KeyRound,
  Library,
  ListChecks,
  Lock,
  LogIn,
  MapPin,
  MapPinned,
  Network,
  NotebookPen,
  Package,
  Play,
  Server,
  ServerCog,
  Shapes,
  ShieldAlert,
  Table2,
  Tag,
  UserCog,
  UserRound,
  Users,
  Workflow,
  Wrench,
} from '@lucide/vue'
import type { TileTone } from '@/components/ui/IconTile.vue'

const GROUPS: Array<[TileTone, Component[]]> = [
  ['royal', [AppWindow, Boxes, Database, File, Files, Folder, FolderOpen, FolderSync, HardDrive, Package, Table2]],
  ['aqua', [FileJson2, GitBranch, Library, ListChecks, Shapes, Tag, Wrench]],
  ['indigo', [Play, Workflow]],
  ['sky', [Cable, Inbox, LogIn, NotebookPen, UserCog, UserRound, Users]],
  ['ok', [Activity, MapPin, MapPinned, Network, Server, ServerCog]],
  ['warn', [Key, KeyRound, Lock, ShieldAlert]],
]
const TONES = new Map(GROUPS.flatMap(([tone, icons]) => icons.map((icon) => [icon, tone] as const)))

export function iconTone(icon: Component | undefined): TileTone | undefined {
  return icon ? TONES.get(icon) : undefined
}
