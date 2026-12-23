// How the portal draws a thing the assistant names: the icon of its kind, as on its own pages, and
// what several of them are called.
import type { Component } from 'vue'
import { AppWindow, File, FileJson2, Folder, GitBranch, ListChecks, ListTodo, NotebookPen, Package, Server, User, Users, Workflow, Wrench } from '@lucide/vue'
import type { ThingKind } from './thingLinks'

export const THING_ICONS: Readonly<Record<ThingKind, Component>> = {
  dataset: FileJson2, file: File, folder: Folder, bucket: Package, run: Wrench, job: ListTodo, workflow: GitBranch, workflow_run: Workflow,
  notebook: NotebookPen, applet: AppWindow, group: Users, person: User, node: Server, profile: ListChecks,
}

const NAMES: Readonly<Record<ThingKind, string>> = {
  dataset: 'dataset', file: 'file', folder: 'folder', bucket: 'bucket', run: 'run', job: 'system job', workflow: 'workflow', workflow_run: 'workflow run',
  notebook: 'notebook', applet: 'applet', group: 'group', person: 'person', node: 'node', profile: 'profile',
}

/** The one kind all of them are, or null for a mixed list. */
export function sharedKind(kinds: readonly ThingKind[]): ThingKind | null {
  return kinds.length && kinds.every((kind) => kind === kinds[0]) ? kinds[0]! : null
}

/** "7 runs", "1 dataset", or "5 entries" for things of several kinds. */
export function countOf(kinds: readonly ThingKind[]): string {
  const shared = sharedKind(kinds)
  const name = shared ? NAMES[shared] : 'entry'
  const many = name === 'person' ? 'people' : name === 'entry' ? 'entries' : `${name}s`
  return `${kinds.length} ${kinds.length === 1 ? name : many}`
}
