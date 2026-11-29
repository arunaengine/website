// The ready-made elements of Add to Desk. Each one reads a named source of the group in the top bar,
// so it works in every group; elements over files start from "Number" or "Table" with a chosen source.
import type { ReadyEntry } from './ready'

export const READY: ReadyEntry[] = [
  {
    name: 'Failed runs',
    description: 'A Number: how many of your runs and the workflow runs of the group failed',
    kind: 'number',
    title: 'Failed runs',
    settings: { expr: "count() from runs\nwhere state = 'Failed'", caption: true },
  },
  {
    name: 'Runs in progress',
    description: 'A Number: how many runs are queued or running',
    kind: 'number',
    title: 'Runs in progress',
    settings: { expr: "count() from runs\nwhere state in ('Queued', 'Running')", caption: true },
  },
  {
    name: 'Live applets',
    description: 'A Number: how many applets of the group are live',
    kind: 'number',
    title: 'Live applets',
    settings: { expr: "count() from applets\nwhere state = 'Live'", caption: true },
  },
  {
    name: 'Latest runs',
    description: 'A Table of the ten runs that ended last',
    kind: 'table',
    title: 'Latest runs',
    settings: { expr: 'select name, state, ended\nfrom runs\nwhere ended is not empty\norder by ended desc\nlimit 10' },
  },
]
