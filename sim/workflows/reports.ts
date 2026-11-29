// What the node tells about a run afterwards: why a task ran, where the time went, what changed since,
// two runs compared, the run crate and the report file. Answers come from the run's own records.
import type { PinnedInput } from '../../src/lib/api/workflows'
import { isoTime, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import { deliver } from './events'
import { heldRun } from './follow'
import { cacheKey, endMs, isActive, runningAt, runState, tasksAt, type RunEntry } from './runs'
import { workflowArea } from './store'

export const reportRoutes: Record<string, Handler> = {
  'GET /compute/workflow-runs/{run_id}/tasks/{task_id}/why': whyReport,
  'GET /compute/workflow-runs/compare': compareRuns,
  'GET /compute/workflow-runs/{run_id}/time': runTime,
  'GET /compute/workflow-runs/{run_id}/changes': runChanges,
  'GET /compute/workflow-runs/{run_id}/crate': runCrate,
  'GET /compute/workflow-runs/{run_id}/report': runReport,
}

/** The run of the lineage this one is compared with: the one it resumes or repeats, or the newest before it. */
function earlierRun(context: Context, run: RunEntry): RunEntry | null {
  const runs = workflowArea(context.state).runs
  const named = run.resumes ?? run.repeats
  if (named) return runs.find((entry) => entry.id === named) ?? null
  return runs.filter((entry) => entry.lineage === run.lineage && entry.id < run.id).sort((left, right) => (left.id < right.id ? 1 : -1))[0] ?? null
}

/** Every JSON pointer whose value differs, as `added`, `removed` or `changed`. */
export function pointerDiff(first: unknown, second: unknown): Array<{ path: string; first: unknown; second: unknown; kind: string }> {
  const flat = (value: unknown, pointer: string, into: Map<string, unknown>) => {
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length) {
      for (const [key, child] of Object.entries(value)) flat(child, `${pointer}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`, into)
    } else if (value !== undefined) into.set(pointer, value)
  }
  const left = new Map<string, unknown>()
  const right = new Map<string, unknown>()
  flat(first ?? {}, '', left)
  flat(second ?? {}, '', right)
  const paths = [...new Set([...left.keys(), ...right.keys()])].sort()
  return paths.flatMap((path) => {
    if (!left.has(path)) return [{ path, first: null, second: right.get(path), kind: 'added' }]
    if (!right.has(path)) return [{ path, first: left.get(path), second: null, kind: 'removed' }]
    return JSON.stringify(left.get(path)) === JSON.stringify(right.get(path)) ? [] : [{ path, first: left.get(path), second: right.get(path), kind: 'changed' }]
  })
}

function whyReport(context: Context): Response {
  const { run } = heldRun(context)
  const now = context.state.now()
  const task = tasksAt(run, now).find((entry) => entry.taskId === context.params.task_id) ?? refuse(404, 'Not found')
  const earlier = earlierRun(context, run)
  const before = earlier ? tasksAt(earlier, now).find((entry) => entry.step === task.step && entry.index === task.index) : undefined
  const changes = earlier ? pointerDiff(earlier.values, run.values).map((change) => ({ field: `the value ${change.path} ${change.kind}`, before: change.first, after: change.second })) : []
  if (run.repeats) changes.push({ field: 'the run repeats another one with a cache of its own', before: null, after: null })
  const verdict = task.cached ? 'cached' : before ? 'reran' : 'ran'
  const summary = task.cached
    ? 'The task reused the result of the same task in the run it resumes.'
    : before
      ? `The task ran again: ${changes.length ? changes.map((change) => change.field).join('; ') : 'nothing it reads changed, and its result was not kept'}`
      : 'The task ran for the first time; no earlier run of its lineage did this work.'
  return json({
    run_id: run.id,
    task_id: task.taskId,
    verdict,
    summary,
    cache_key: cacheKey(run, task),
    // Only a composed step that runs without network is known to be deterministic.
    deterministic: stepCache(context, run, task.step),
    changes,
    earlier: earlier && before ? { run_id: earlier.id, task_id: Number(before.taskId) } : null,
    source: earlier ? 'uwe' : 'record',
  })
}

function stepCache(context: Context, run: RunEntry, step: string): boolean | null {
  const version = workflowArea(context.state).workflows.find((entry) => entry.id === run.workflowId)?.versions.find((entry) => entry.number === run.version)
  const cache = version?.inspection.graph.nodes.find((node) => node.id === step)?.cache
  return cache === 'deterministic' ? true : cache === 'none' ? false : null
}

function compareRuns(context: Context): Response {
  const first = context.url.searchParams.get('first') ?? refuse(400, 'name the first run')
  const second = context.url.searchParams.get('second') ?? refuse(400, 'name the second run')
  const left = heldRun(context, first).run
  const right = heldRun(context, second).run
  const now = context.state.now()
  const stepsOf = (run: RunEntry) => tasksAt(run, now).map((task) => ({ step: task.step, index: task.index, state: task.state, cache_key: cacheKey(run, task) }))
  const ended = !isActive(runState(left, now)) && !isActive(runState(right, now))
  return json({
    first: { run_id: left.id, state: runState(left, now) },
    second: { run_id: right.id, state: runState(right, now) },
    same_workflow: left.workflowId === right.workflowId,
    same_version: left.workflowId === right.workflowId && left.version === right.version,
    values: pointerDiff(left.values, right.values),
    inputs: pointerDiff(pinsOf(left.inputs), pinsOf(right.inputs)),
    comparison: ended ? { tasks: stepsOf(left).map((task) => {
      const other = stepsOf(right).find((entry) => entry.step === task.step && entry.index === task.index)
      return { step: task.step, index: task.index, first: task.state, second: other?.state ?? null, same: other ? other.cache_key === task.cache_key : false }
    }) } : null,
  })
}

function pinsOf(inputs: Record<string, PinnedInput | PinnedInput[]> | null): Record<string, unknown> {
  return Object.fromEntries(Object.entries(inputs ?? {}).map(([name, pin]) => [name, (Array.isArray(pin) ? pin : [pin]).map((entry) => `s3://${entry.bucket}/${entry.key}@${entry.version_id}`)]))
}

function runTime(context: Context): Response {
  const { run } = heldRun(context)
  const now = context.state.now()
  const tasks = tasksAt(run, now)
  const ran = tasks.filter((task) => task.startedAtMs !== null)
  const spent = (task: (typeof tasks)[number]) => (task.finishedAtMs ?? now) - (task.startedAtMs ?? now)
  const steps = run.steps.map((step) => {
    const own = ran.filter((task) => task.step === step.step)
    // A wait is the time a task was ready and had not started; simulated tasks start when ready.
    return { step: step.step, tasks: step.taskMs.length, ran: own.reduce((sum, task) => sum + spent(task), 0), waited: 0 }
  })
  const path = run.steps.map((step) => ran.filter((task) => task.step === step.step).sort((left, right) => spent(right) - spent(left))[0]).filter(Boolean)
  const started = run.createdAtMs
  const ended = isActive(runState(run, now)) ? now : endMs(run)
  return json({
    run_id: run.id,
    started,
    ended,
    tasks: tasks.length,
    reused: tasks.filter((task) => task.cached).length,
    ran: ran.reduce((sum, task) => sum + spent(task), 0),
    waited: steps.reduce((sum, step) => sum + step.waited, 0),
    busy: path.reduce((sum, task) => sum + spent(task!), 0),
    before: runningAt(run) - started,
    after: 0,
    critical_path: path.map((task) => ({ task: Number(task!.taskId), name: `${task!.step}-${task!.index + 1}`, step: task!.step, gap: 0, waited: 0, ran: spent(task!), attempts: 1, reused: null })),
    steps,
    source: 'record',
  })
}

function runChanges(context: Context): Response {
  const { run } = heldRun(context)
  const workflow = workflowArea(context.state).workflows.find((entry) => entry.id === run.workflowId)
  const changes: Array<Record<string, unknown>> = []
  const latest = workflow?.versions[workflow.versions.length - 1]?.number
  if (!workflow) changes.push({ field: 'workflow', before: run.workflowId, after: null, summary: 'the workflow was deleted' })
  else if (latest && latest > run.version) changes.push({ field: 'workflow.version', before: String(run.version), after: String(latest), summary: 'the workflow has a newer version' })
  for (const [name, pins] of Object.entries(run.inputs ?? {})) {
    for (const pin of Array.isArray(pins) ? pins : [pins]) {
      const bucket = context.state.world.buckets.find((entry) => entry.name === pin.bucket)
      if (!bucket || bucket.nodeSlug !== context.node.slug) continue
      const head = context.state.store.head(bucket, pin.key)
      if (!head || head.deleteMarker) changes.push({ field: `inputs.${name}`, before: `s3://${pin.bucket}/${pin.key}@${pin.version_id}`, after: null, summary: 'the input was deleted' })
      else if (head.versionId !== pin.version_id) changes.push({ field: `inputs.${name}`, before: `s3://${pin.bucket}/${pin.key}@${pin.version_id}`, after: `s3://${pin.bucket}/${pin.key}@${head.versionId}`, summary: 'the input has a newer version' })
    }
  }
  return json({ run_id: run.id, changed: changes.length > 0, changes, recorded: { images: [] } })
}

function runCrate(context: Context): Response {
  const { run } = heldRun(context)
  const now = context.state.now()
  if (isActive(runState(run, now))) refuse(409, 'the run has not ended')
  deliver(context.state, run, now)
  const action = `#workflow-run-${run.id}`
  const results = (run.delivered ?? []).filter((file) => file.bucket && file.key).map((file) => ({ '@id': `s3://${file.bucket}/${file.key}?versionId=${file.version_id}`, '@type': 'File', name: file.name }))
  return json({
    '@context': ['https://w3id.org/ro/crate/1.2/context', 'https://w3id.org/ro/terms/workflow-run/context'],
    '@graph': [
      { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.2' } },
      { '@id': './', '@type': 'Dataset', name: `Run of ${run.workflowName}`, mentions: { '@id': action }, conformsTo: ['process', 'workflow', 'provenance'].map((profile) => ({ '@id': `https://w3id.org/ro/wfrun/${profile}/0.5` })) },
      { '@id': action, '@type': 'CreateAction', name: `Run of ${run.workflowName}`, url: `/compute/workflow-runs/${run.id}`, startTime: isoTime(runningAt(run)), endTime: isoTime(endMs(run)), actionStatus: runState(run, now) === 'succeeded' ? 'http://schema.org/CompletedActionStatus' : 'http://schema.org/FailedActionStatus', result: results.map((file) => ({ '@id': file['@id'] })) },
      ...results,
    ],
  })
}

function runReport(context: Context): Response {
  signedIn(context)
  const { run } = heldRun(context)
  const now = context.state.now()
  const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
  const rows = tasksAt(run, now).map((task) => `<tr><td>${task.taskId}</td><td>${escape(task.step)}</td><td>${task.state}</td></tr>`).join('')
  const html = `<!doctype html><meta charset="utf-8"><title>Run ${run.id}</title><h1>${escape(run.workflowName)}</h1><p>State: ${runState(run, now)}. Made up by the simulated node from the run's records.</p><table>${rows}</table>`
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': `attachment; filename="run-${run.id}-report.html"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'sandbox',
    },
  })
}
