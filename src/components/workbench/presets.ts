// The ready-made elements of Add to Desk. Each one reads a named source of the group in the top bar,
// so it works in every group; elements over files start from an element kind with a chosen source.
import { IN_PROGRESS_WHERE } from './progress'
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
    description: 'A Number: how many runs have not ended yet',
    kind: 'number',
    title: 'Runs in progress',
    settings: { expr: `count() from runs\n${IN_PROGRESS_WHERE}`, caption: true },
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
  {
    name: 'Runs by state',
    description: 'A Chart: bars of how many runs are in each state',
    kind: 'chart',
    title: 'Runs by state',
    settings: { type: 'bars', expr: 'select state, count()\nfrom runs\ngroup by state\norder by count() desc' },
  },
  {
    name: 'Duration of runs',
    description: 'A Chart: points of how long each run took, by its start time',
    kind: 'chart',
    title: 'Duration of runs',
    settings: { type: 'points', expr: "select started, minutes, state = 'Failed'\nfrom runs" },
  },
  {
    name: 'Runs with their states',
    description: 'A List of your runs and the workflow runs of the group, with the counts of their states',
    kind: 'list',
    title: 'Runs',
    settings: { counts: true, steps: true, expr: 'select *\nfrom runs\norder by started desc' },
  },
  {
    name: 'Workflows',
    description: 'A List of the workflows of the group, each with Run',
    kind: 'list',
    title: 'Workflows',
    settings: { expr: 'select *\nfrom workflows\norder by name' },
  },
  {
    name: 'Applets',
    description: 'A List of the applets of the group, each with Open',
    kind: 'list',
    title: 'Applets',
    settings: { expr: 'select *\nfrom applets\norder by name' },
  },
]
