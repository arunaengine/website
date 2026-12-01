// The plugin routes of the simulated node, as frontends/api/src/routes/plugins.rs, plugin_installs.rs,
// install_changes.rs and plugin_runs.rs answer them: the registry for any realm token, publishing for
// realm admins, everything about installs for an admin of the install's group.
import type { Grants, InstallBody } from '../../src/lib/api/plugins'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import { requireFeatures } from '../workflows/automations'
import { installView, manifestOf, pluginWorld, summaryOf, type Install, type Manifest, type PluginWorld, type Setting } from './store'

const MAX_ARTIFACT = 64 * 1024 * 1024
const RUN_LIMIT = 4
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

export const pluginRoutes: Record<string, Handler> = {
  'GET /plugins': (context) => {
    signedIn(context)
    const world = pluginWorld(context.state)
    const name = context.url.searchParams.get('name')
    const cursor = context.url.searchParams.get('cursor') ?? ''
    const limit = Number(context.url.searchParams.get('limit') ?? 100)
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) refuse(400, 'limit must lie between 1 and 1000')
    const key = (entry: { manifest: Manifest }) => `${entry.manifest.name}@${entry.manifest.version}`
    const all = [...world.published].sort((a, b) => (key(a) < key(b) ? -1 : 1)).filter((entry) => (!name || entry.manifest.name === name) && key(entry) > cursor)
    const page = all.slice(0, limit)
    return json({ plugins: page.map((entry) => pluginView(entry)), next: all.length > limit ? key(page[page.length - 1]!) : null })
  },
  'POST /plugins': publish,
  'POST /plugins/{name}/installs': install,
  'GET /plugin-installs': (context) => {
    const person = signedIn(context)
    const groupId = context.url.searchParams.get('group') ?? ''
    if (!ULID.test(groupId)) refuse(400, `\`${groupId}\` is not an id`)
    context.state.requireGroupAdmin(person, context.state.group(groupId))
    const world = pluginWorld(context.state)
    const installs = world.installs.filter((entry) => entry.groupId === groupId).sort((a, b) => (a.id < b.id ? -1 : 1))
    return json({ installs: installs.map((entry) => installView(context.state, world, entry)), next: null })
  },
  'GET /plugin-installs/{id}': (context) => withInstall(context, (world, entry) => installView(context.state, world, entry)),
  'DELETE /plugin-installs/{id}': (context) => {
    const { world, entry } = adminCall(context)
    world.installs = world.installs.filter((other) => other.id !== entry.id)
    context.state.changed()
    return new Response(null, { status: 204 })
  },
  'PUT /plugin-installs/{id}/grants': async (context) => {
    const { world, entry } = adminCall(context, true)
    const body = await readJson<{ grants?: Grants; expected_revision?: number }>(context)
    settled(entry, body.expected_revision)
    const manifest = manifestOf(world, entry.digest)!
    entry.grants = narrow(context, manifest, entry.groupId, body.grants ?? {})
    if (entry.state === 'blocked') Object.assign(entry, { state: entry.paused ? 'paused' : 'active', requestedBy: null, requestedAtMs: null })
    return changed(context, world, entry)
  },
  'PUT /plugin-installs/{id}/version': async (context) => {
    const { world, entry } = adminCall(context, true)
    const body = await readJson<{ version?: string; settings?: Record<string, unknown>; expected_revision?: number }>(context)
    settled(entry, body.expected_revision)
    const target = world.published.find((other) => other.digest === body.version && other.manifest.name === entry.plugin) ?? refuse(404, 'no published version of this plugin matches')
    supported(target.manifest)
    const settings = checkSettings(target.manifest.settings, body.settings ?? entry.settings, 'settings')
    const secrets = bindSlots(world, entry.groupId, target.manifest, Object.fromEntries(Object.entries(entry.secrets).filter(([slot]) => target.manifest.secrets.some((declared) => declared.slot === slot))))
    const grants: Record<string, string[]> = { read: entry.grants.read ?? [`/${context.state.world.realmId}/g/${entry.groupId}/**`] }
    if (target.manifest.writes && entry.grants.write) grants.write = entry.grants.write
    const missing = target.manifest.writes && !grants.write ? ['write'] : []
    Object.assign(entry, { digest: target.digest, settings, secrets, grants })
    entry.state = missing.length ? 'blocked' : entry.paused ? 'paused' : 'active'
    // UpdateInstall: an update that waits for rights names who asked for it and when.
    Object.assign(entry, missing.length ? { requestedBy: signedIn(context).id, requestedAtMs: context.state.now() } : { requestedBy: null, requestedAtMs: null })
    const view = changed(context, world, entry, false)
    return json({ install: view, missing })
  },
  'POST /plugin-installs/{id}/pause': (context) => {
    const { world, entry } = adminCall(context, true)
    if (entry.state !== 'active') refuse(409, 'the install is not active')
    Object.assign(entry, { state: 'paused', paused: true })
    return changed(context, world, entry)
  },
  'POST /plugin-installs/{id}/resume': (context) => {
    const { world, entry } = adminCall(context, true)
    if (entry.state !== 'paused') refuse(409, 'the install is not paused')
    Object.assign(entry, { state: 'active', paused: false, activeSinceMs: context.state.now() })
    return changed(context, world, entry)
  },
  'POST /plugin-installs/{id}/runs': async (context) => {
    const { world, entry } = adminCall(context, true)
    const text = await context.request.text()
    const body = text ? (JSON.parse(text) as { input?: Record<string, unknown> }) : {}
    const manifest = manifestOf(world, entry.digest)!
    if (entry.state !== 'active') refuse(409, `the install is ${entry.state}`)
    if (!manifest.manual) refuse(409, 'the plugin has no manual trigger')
    const input = checkSettings(manifest.manual, body.input ?? {}, 'the manual form')
    if (unfinished(world, entry.id) >= RUN_LIMIT) return json({ error: 'the install has its limit of unfinished and unresolved runs', code: 'runs_queued' }, 429, { 'Retry-After': '60' })
    const now = context.state.now()
    const person = signedIn(context)
    const run = { id: context.state.nextId('plugin-run'), install: entry.id, state: 'queued', handler: 'manual', trigger: 'manual', started_by: person.id, input: JSON.stringify(input), occurrence_ms: null, event: null, delivery_id: null, revision: entry.revision, attempts: 0, due_ms: now, created_ms: now, finished_ms: null, message: null, output: null, log: [], finishAtMs: now + 1500, outcome: 'succeeded' as const }
    world.runs.push(run)
    context.state.changed()
    return json(publicRun(run), 201)
  },
  'GET /plugin-installs/{id}/runs': (context) => withInstall(context, (world, entry) => ({ runs: runsOf(context, world, entry.id).map((run) => ({ ...publicRun(run), log: [] })), next: null })),
  'GET /plugin-installs/{id}/runs/{run}': (context) => withInstall(context, (world, entry) => {
    const run = runsOf(context, world, entry.id).find((other) => other.id === context.params.run) ?? refuse(404, 'Not found')
    return { ...publicRun(run), log: logOf(run) }
  }),
  'POST /plugin-installs/{id}/runs/{run}/resolve': async (context) => {
    const { world, entry } = adminCall(context, true)
    const body = await readJson<{ done?: boolean }>(context)
    const run = runsOf(context, world, entry.id).find((other) => other.id === context.params.run) ?? refuse(404, 'Not found')
    if (run.state !== 'needs-attention') refuse(409, 'the run does not need attention')
    // The run keeps the log it had; only a retry clears it.
    Object.assign(run, { state: body.done ? 'succeeded' : 'failed', logState: run.logState ?? run.state, finished_ms: context.state.now(), message: `${signedIn(context).id} resolved it as ${body.done ? 'done' : 'not done'}` })
    if (body.done) for (const work of world.work) if (work.waits_for === run.id) work.waits_for = null
    context.state.changed()
    return json(publicRun(run))
  },
  'POST /plugin-installs/{id}/runs/{run}/retry': (context) => {
    const { world, entry } = adminCall(context, true)
    const run = runsOf(context, world, entry.id).find((other) => other.id === context.params.run) ?? refuse(404, 'Not found')
    if (run.state !== 'failed' && run.state !== 'cancelled') refuse(409, 'the run is not failed or canceled')
    if (unfinished(world, entry.id) >= RUN_LIMIT) return json({ error: 'the install has its limit of unfinished and unresolved runs', code: 'runs_queued' }, 429, { 'Retry-After': '60' })
    const now = context.state.now()
    Object.assign(run, { state: 'queued', finished_ms: null, message: null, output: null, logState: undefined, due_ms: now, attempts: 0, finishAtMs: now + 1500, outcome: 'succeeded' })
    for (const work of world.work) if (work.waits_for === run.id) work.waits_for = null
    context.state.changed()
    return json(publicRun(run))
  },
  'GET /plugin-installs/{id}/work': (context) => withInstall(context, (world, entry) => {
    const runs = new Set(world.runs.filter((run) => run.install === entry.id).map((run) => run.id))
    return { work: world.work.filter((work) => runs.has(work.run)), next: null }
  }),
  'POST /plugin-installs/{id}/jobs/{job}/drop': (context) => {
    const { world, entry } = adminCall(context, true)
    const runs = new Set(world.runs.filter((run) => run.install === entry.id).map((run) => run.id))
    const work = world.work.find((other) => runs.has(other.run) && (other.job === context.params.job || other.id === context.params.job)) ?? refuse(404, 'Not found')
    if (!work.settled_ms || !work.waits_for) refuse(409, 'The job did not finish, or its end was delivered')
    work.waits_for = null
    context.state.changed()
    return json(work)
  },
  'GET /plugin-installs/{id}/delivery': (context) => withInstall(context, (world, entry) => {
    const found = world.delivery[entry.id]
    return { waiting: found?.waiting ?? 0, oldest_age_ms: found?.oldestMs != null ? Math.max(0, context.state.now() - found.oldestMs) : null, gaps: found?.gaps ?? [], note: null }
  }),
  'GET /data/groups/{group_id}/secrets': (context) => {
    const person = signedIn(context)
    context.state.requireGroupAdmin(person, context.state.group(context.params.group_id!))
    return json({ secrets: (pluginWorld(context.state).secrets[context.params.group_id!] ?? []).map((secret) => ({ ...secret, incomplete: false })) })
  },
}

function pluginView(entry: PluginWorld['published'][number]) {
  return { name: entry.manifest.name, version: entry.manifest.version, title: entry.manifest.title ?? null, digest: entry.digest, size: entry.size, published_by: entry.publishedBy, published_at_ms: entry.publishedAtMs }
}

/** The bytes of an example artifact: `\0asm`, then the manifest as JSON. */
async function publish(context: Context): Promise<Response> {
  const person = signedIn(context)
  context.state.requireRealmAdmin(person)
  requireFeatures(context, '', ['plugins'])
  const bytes = new Uint8Array(await context.request.arrayBuffer())
  if (bytes.length > MAX_ARTIFACT) refuse(413, 'the artifact exceeds 64 MiB')
  const magic = bytes.length > 4 && bytes[0] === 0 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d
  let manifest: Partial<Manifest> | null = null
  try {
    manifest = magic ? (JSON.parse(new TextDecoder().decode(bytes.slice(4))) as Partial<Manifest>) : null
  } catch {
    manifest = null
  }
  if (!manifest?.name || !manifest.version) refuse(400, 'the artifact is not a valid plugin: it has no embedded manifest')
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const digest = `sha256:${[...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
  const world = pluginWorld(context.state)
  const read: Manifest = { triggers: [], writes: false, connections: [], settings: {}, secrets: [], ...manifest, name: manifest.name, version: manifest.version }
  const same = world.published.find((entry) => entry.manifest.name === read.name && entry.manifest.version === read.version)
  if (same && same.digest !== digest) refuse(409, `version ${read.version} of ${read.name} is already published with other bytes`)
  if (same) return json(pluginView(same), 201)
  const entry = { manifest: read, digest, size: bytes.length, publishedBy: person.id, publishedAtMs: context.state.now() }
  world.published.push(entry)
  context.state.changed()
  return json(pluginView(entry), 201)
}

async function install(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<InstallBody>(context)
  if (!ULID.test(body.group ?? '')) refuse(400, `\`${body.group}\` is not an id`)
  context.state.requireGroupAdmin(person, context.state.group(body.group))
  const preview = context.url.searchParams.get('preview') === 'true'
  if (!preview) requireFeatures(context, '', ['plugins'])
  const world = pluginWorld(context.state)
  const versions = world.published.filter((entry) => entry.manifest.name === context.params.name).sort((a, b) => b.publishedAtMs - a.publishedAtMs)
  const chosen = (body.version ? versions.find((entry) => entry.digest === body.version) : versions[0]) ?? refuse(404, 'no published version of this plugin matches')
  supported(chosen.manifest)
  const settings = checkSettings(chosen.manifest.settings, body.settings ?? {}, 'settings')
  const grants = narrow(context, chosen.manifest, body.group, body.grants ?? {})
  const secrets = bindSlots(world, body.group, chosen.manifest, body.secrets ?? {})
  const existing = body.id ? world.installs.find((entry) => entry.id === body.id) : undefined
  if (existing && (existing.plugin !== context.params.name || existing.groupId !== body.group)) refuse(409, 'an install with this id exists for another request')
  const id = body.id && ULID.test(body.id) ? body.id : context.state.nextId('plugin-install')
  if (preview) return json(summaryOf(context.state, chosen.manifest, chosen.digest, { groupId: body.group, id }, grants, secrets))
  const stop = world.stopNext
  world.stopNext = false
  const receiver = (context.state.world.nodes.find((node) => node.compute) ?? context.state.world.nodes[0]!).id
  const now = context.state.now()
  const entry: Install = existing ?? { id, plugin: chosen.manifest.name, digest: chosen.digest, groupId: body.group, receiver, state: 'preparing', paused: false, settings, grants, secrets, grantedBy: person.id, revision: 1, activeSinceMs: null, failed: null }
  Object.assign(entry, { settings, grants, secrets, state: stop ? 'preparing' : 'active', failed: stop ? 'role' : null, activeSinceMs: stop ? null : now })
  if (!existing) world.installs.push(entry)
  context.state.changed()
  if (stop) refuse(409, 'the install stopped at step role: the account role could not be written')
  return json(installView(context.state, world, entry), 201)
}

function supported(manifest: Manifest) {
  if (manifest.jobs) refuse(400, 'plugins that request `jobs.run` cannot be installed yet')
}

/** check_fields: unknown names, missing values without a default and wrong types are refused. */
function checkSettings(fields: Record<string, Setting>, values: Record<string, unknown>, what: string): Record<string, unknown> {
  const unknown = Object.keys(values).find((name) => !(name in fields))
  if (unknown) refuse(400, `${what}: \`${unknown}\` is not a field of this plugin`)
  const out: Record<string, unknown> = {}
  for (const [name, field] of Object.entries(fields)) {
    const value = name in values ? values[name] : field.default
    if (value === undefined || value === null) refuse(400, `${what}: \`${name}\` needs a value`)
    const valid = field.kind === 'string' ? typeof value === 'string' : field.kind === 'integer' ? Number.isInteger(value) : field.kind === 'boolean' ? typeof value === 'boolean' : typeof value === 'string' && /^https:\/\/[^\s/]+\.[^\s]+$/.test(value)
    if (!valid) refuse(400, `${what}: \`${name}\` has the wrong type or an invalid value`)
    out[name] = value
  }
  return out
}

/** narrow_grants and resource_grants: `read` and `write` below the group's meta or data tree. */
function narrow(context: Context, manifest: Manifest, groupId: string, choices: Grants): Record<string, string[]> {
  const group = `/${context.state.world.realmId}/g/${groupId}`
  const grants: Record<string, string[]> = { read: [`${group}/**`] }
  if (manifest.writes) grants.write = [`${group}/**`]
  for (const [name, patterns] of Object.entries(choices)) {
    if (name !== 'read' && name !== 'write') refuse(400, `\`${name}\` is not a grant an installer chooses; choose \`read\` or \`write\``)
    if (name === 'write' && !manifest.writes) refuse(400, 'write is not requested by this plugin version')
    const outside = patterns.find((pattern) => pattern !== `${group}/**` && !['meta', 'data'].some((tree) => within(pattern, `${group}/${tree}`)))
    if (outside !== undefined) refuse(400, `\`${outside}\` is not a ${name} resource of this group`)
    if (!patterns.length) refuse(400, `${name} is required by this plugin version`)
    grants[name] = patterns
  }
  return grants
}

function within(pattern: string, root: string): boolean {
  if (!pattern.startsWith(`${root}/`)) return false
  const segments = pattern.slice(root.length + 1).split('/')
  return segments.every((segment, index) => (segment === '**' ? index === segments.length - 1 : segment !== '' && segment !== '.' && segment !== '..' && !/[*?[\]{}\\]/.test(segment)))
}

/** bound.rs BindSlots: the named secret, else the group secret of the slot's name, of the slot's kind. */
function bindSlots(world: PluginWorld, groupId: string, manifest: Manifest, asked: Record<string, string>): Record<string, string> {
  const unknown = Object.keys(asked).find((slot) => !manifest.secrets.some((declared) => declared.slot === slot))
  if (unknown) refuse(400, `the manifest has no secret slot \`${unknown}\``)
  const bound: Record<string, string> = {}
  for (const slot of manifest.secrets) {
    const text = asked[slot.slot] ?? `group:${slot.slot.replace(/_/g, '-')}`
    if (!/^(group|realm|node):[a-z0-9-]+$/.test(text)) refuse(400, `\`${text}\` is not a secret of slot \`${slot.slot}\``)
    const [scope, name] = text.split(':')
    const found = scope === 'group' && (world.secrets[groupId] ?? []).some((secret) => secret.name === name && secret.kind === slot.kind)
    if (!found) refuse(400, `no ${slot.kind} secret \`${text}\` for \`${slot.slot}\``)
    bound[slot.slot] = text
  }
  return bound
}

function settled(entry: Install, expected?: number) {
  if (entry.state === 'preparing' || entry.state === 'removing') refuse(409, `the install is ${entry.state}`)
  if (expected !== undefined && expected !== entry.revision) refuse(409, `the install changed meanwhile: revision ${entry.revision}, not ${expected}`)
}

function find(context: Context): { world: PluginWorld; entry: Install } {
  if (!ULID.test(context.params.id ?? '')) refuse(400, `\`${context.params.id}\` is not an id`)
  const world = pluginWorld(context.state)
  const entry = world.installs.find((other) => other.id === context.params.id) ?? refuse(404, 'Not found')
  return { world, entry }
}

/** The caller proved admin of the install's group; writes also pass the realm's feature gate. */
function adminCall(context: Context, write = false): { world: PluginWorld; entry: Install } {
  const person = signedIn(context)
  const found = find(context)
  context.state.requireGroupAdmin(person, context.state.group(found.entry.groupId))
  if (write && context.request.method !== 'DELETE') requireFeatures(context, '', ['plugins'])
  return found
}

function withInstall(context: Context, answer: (world: PluginWorld, entry: Install) => unknown): Response {
  const found = adminCall(context)
  return json(answer(found.world, found.entry))
}

function changed(context: Context, world: PluginWorld, entry: Install, answer = true) {
  entry.revision += 1
  context.state.changed()
  const view = installView(context.state, world, entry)
  return (answer ? json(view) : view) as never
}

function unfinished(world: PluginWorld, installId: string): number {
  return world.runs.filter((run) => run.install === installId && ['queued', 'running', 'needs-attention'].includes(run.state)).length
}

/** Runs of an install, with queued ones that reached their time settled first. */
function runsOf(context: Context, world: PluginWorld, installId: string) {
  const now = context.state.now()
  for (const run of world.runs) {
    if (run.install !== installId || !run.finishAtMs || run.finishAtMs > now) continue
    Object.assign(run, { state: run.outcome ?? 'succeeded', attempts: Math.max(1, run.attempts), finished_ms: run.finishAtMs, output: '{"announced":true}', finishAtMs: undefined })
  }
  return world.runs.filter((run) => run.install === installId)
}

function publicRun(run: PluginWorld['runs'][number]) {
  const { finishAtMs: _finish, outcome: _outcome, logState: _log, ...rest } = run
  return rest
}

function logOf(run: PluginWorld['runs'][number]) {
  const lines: Record<string, string[][]> = {
    succeeded: [['info', 'read the dataset'], ['info', 'posted the dataset to the catalog']],
    failed: [['info', 'read the dataset'], ['warn', 'the catalog answered 502, retrying'], ['error', 'the catalog answered 502 three times']],
    'needs-attention': [['info', 'read the dataset'], ['warn', 'the catalog call timed out after sending']],
  }
  return (lines[run.logState ?? run.state] ?? []).map(([level, message], index) => ({ at_ms: run.created_ms + index * 20_000, level: level!, message: message! }))
}
