// Request policies of the realm and of each group, with their effective list, validation and dry run.
import { readJson, signedIn, type Context, type Handler } from '../context'
import { createRandom, makeUlid } from '../random'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import { writersOf, type Group, type Person } from '../world'
import { compile, run, type Value } from './cel'

export const policyRoutes: Record<string, Handler> = {
  'GET /access/policies/realm': (context) => json(response(readRealm(context))),
  'PUT /access/policies/realm': writeRealm,
  'GET /access/policies/group/{group_id}': (context) => json(response(readGroup(context, context.params.group_id!))),
  'PUT /access/policies/group/{group_id}': writeGroup,
  'GET /access/policies/effective': effective,
  'POST /access/policies/validate': validate,
  'POST /access/policies/dryrun': dryRun,
}

const VARIABLES = ['path', 'permission', 'user', 'anonymous', 'operation', 'params', 'headers', 'body', 'request']
const FUNCTIONS = ['contains', 'size', 'max', 'min', 'startsWith', 'endsWith', 'string', 'bytes', 'double', 'int', 'uint', 'matches', 'has', 'all', 'exists', 'exists_one', 'map', 'filter', 'type', 'dyn', 'duration', 'timestamp']
const PER_SCOPE = 64
const MAX_BYTES = 4 * 1024
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

export interface Policy {
  policy_id: string
  name: string
  kind: 'deny' | 'require'
  when: string | null
  expression: string
  enabled: boolean
}

interface PolicyStore {
  realm: Policy[]
  groups: Map<string, Policy[]>
}

// The realm keeps writes to its archive buckets out; Plant genomics lets only signed-in people read.
function seeded(state: SimState): PolicyStore {
  const at = state.world.epochMs
  const id = (name: string) => makeUlid(at - 20 * 86_400_000, state.seed, 'policy', name)
  const realm: Policy[] = [
    { policy_id: id('archive'), name: 'Keep archives read-only', kind: 'deny', when: 'permission == "write"', expression: 'path.contains("-archive/")', enabled: true },
    { policy_id: id('night'), name: 'Pause uploads at night', kind: 'deny', when: null, expression: 'operation == "upload" && params.hour in ["0", "1", "2"]', enabled: false },
  ]
  const groups = new Map<string, Policy[]>()
  const plant = state.world.groups.find((group) => group.name === 'Plant genomics')
  if (plant) {
    groups.set(plant.id, [
      { policy_id: id('plant-sign-in'), name: 'Signed-in readers only', kind: 'require', when: null, expression: '!anonymous', enabled: true },
      { policy_id: id('plant-raw'), name: 'Raw reads stay unchanged', kind: 'deny', when: 'permission == "write"', expression: 'path.contains("/plant-genomics-raw/")', enabled: true },
    ])
  }
  return { realm, groups }
}

function store(state: SimState): PolicyStore {
  return state.area('policies', () => seeded(state))
}

/** A content address of the set: any change to a field gives a new hash. */
function setHash(policies: Policy[]): string {
  const text = JSON.stringify(policies.map((policy) => [policy.policy_id, policy.name, policy.kind, policy.when, policy.expression, policy.enabled]))
  const random = createRandom('policy-set', text)
  return Array.from({ length: 64 }, () => random.int(16).toString(16)).join('')
}

function response(policies: Policy[]) {
  return { policies, set_hash: setHash(policies) }
}

function groupOf(context: Context, groupId: string): Group | null {
  if (!ULID.test(groupId)) refuse(400, 'Bad request')
  return context.state.world.groups.find((group) => group.id === groupId) ?? null
}

/** Realm admins hold every grant; a group's admin config is readable by its admins and users. */
function canRead(person: Person, group: Group | null): boolean {
  return person.realmAdmin || Boolean(group && writersOf(group).includes(person.id))
}

function canWrite(person: Person, group: Group | null): boolean {
  return person.realmAdmin || Boolean(group?.admins.includes(person.id))
}

function readRealm(context: Context): Policy[] {
  context.state.requireRealmAdmin(signedIn(context))
  return store(context.state).realm
}

function readGroup(context: Context, groupId: string): Policy[] {
  const person = signedIn(context)
  const group = groupOf(context, groupId)
  if (!canRead(person, group)) refuse(403, 'Forbidden')
  return group ? (store(context.state).groups.get(group.id) ?? []) : []
}

interface PolicyInput {
  policy_id?: string | null
  name?: string
  kind?: string
  when?: string | null
  expression?: string
  enabled?: boolean
}

function toPolicy(context: Context, input: PolicyInput): Policy {
  if (typeof input.name !== 'string' || typeof input.expression !== 'string') refuse(400, 'Bad request')
  const kind = input.kind ?? 'deny'
  if (kind !== 'deny' && kind !== 'require') refuse(400, `unknown policy kind \`${kind}\``, 'Bad request')
  if (input.policy_id && !ULID.test(input.policy_id.toUpperCase())) refuse(400, 'Bad request')
  return { policy_id: input.policy_id?.toUpperCase() || context.state.nextId('policy'), name: input.name, kind, when: input.when || null, expression: input.expression, enabled: input.enabled ?? true }
}

/** The checks a stored set must pass: size, count and a compiling expression and guard. */
function checked(policies: Policy[]): Policy[] {
  if (policies.length > PER_SCOPE) refuse(400, `more than ${PER_SCOPE} policies in one scope`, 'Bad request')
  for (const policy of policies) {
    for (const [source, part] of [[policy.expression, ''], [policy.when, ' guard']] as const) {
      if (source === null) continue
      if (new TextEncoder().encode(source).length > MAX_BYTES) refuse(400, `policy \`${policy.name}\`${part}: expression exceeds ${MAX_BYTES} bytes`, 'Bad request')
      try {
        compile(source)
      } catch (error) {
        refuse(400, `policy \`${policy.name}\`: ${(error as Error).message}`, 'Bad request')
      }
    }
  }
  return policies
}

async function writeSet(context: Context, current: Policy[], conflict: string): Promise<Policy[]> {
  const body = await readJson<{ policies?: PolicyInput[]; expected_hash?: string }>(context)
  if (!Array.isArray(body.policies)) refuse(400, 'Bad request')
  const policies = checked(body.policies.map((input) => toPolicy(context, input)))
  if (body.expected_hash !== undefined) {
    if (!/^[0-9a-f]{64}$/i.test(body.expected_hash)) refuse(400, 'Bad request')
    if (body.expected_hash.toLowerCase() !== setHash(current)) refuse(409, conflict, 'Conflict')
  }
  context.state.changed()
  return policies
}

async function writeRealm(context: Context): Promise<Response> {
  context.state.requireRealmAdmin(signedIn(context))
  const own = store(context.state)
  own.realm = await writeSet(context, own.realm, 'stored realm policy set changed')
  return json(response(own.realm))
}

async function writeGroup(context: Context): Promise<Response> {
  const person = signedIn(context)
  const group = groupOf(context, context.params.group_id!)
  if (!canWrite(person, group)) refuse(403, 'Forbidden')
  if (!group) refuse(404, 'Not found')
  const own = store(context.state)
  const policies = await writeSet(context, own.groups.get(group.id) ?? [], 'stored group policy set changed')
  own.groups.set(group.id, policies)
  return json(response(policies))
}

function effective(context: Context): Response {
  const policies = readRealm(context).map((policy) => ({ scope: 'realm', ...policy }))
  const groupId = context.url.searchParams.get('group_id')
  if (groupId) policies.push(...readGroup(context, groupId).map((policy) => ({ scope: `group(${groupId})`, ...policy })))
  return json({ policies })
}

async function validate(context: Context): Promise<Response> {
  context.state.requireRealmAdmin(signedIn(context))
  const body = await readJson<{ kind?: string; when?: string | null; expression?: string }>(context)
  if (typeof body.expression !== 'string') refuse(400, 'Bad request')
  const kind = body.kind ?? 'deny'
  if (kind !== 'deny' && kind !== 'require') refuse(400, `unknown policy kind \`${kind}\``, 'Bad request')
  const errors: string[] = []
  const variables = new Set<string>()
  const unknownFunctions = new Set<string>()
  for (const [label, source] of [['guard', body.when], ['expression', body.expression]] as const) {
    if (!source) continue
    if (new TextEncoder().encode(source).length > MAX_BYTES) {
      errors.push(`${label} exceeds ${MAX_BYTES} bytes`)
      continue
    }
    try {
      const compiled = compile(source)
      compiled.variables.forEach((name) => variables.add(name))
      compiled.functions.filter((name) => !FUNCTIONS.includes(name)).forEach((name) => unknownFunctions.add(name))
    } catch (error) {
      errors.push(`${label}: ${(error as Error).message}`)
    }
  }
  const referenced = [...variables].sort()
  return json({ valid: errors.length === 0, errors, referenced_variables: referenced, unknown_variables: referenced.filter((name) => !VARIABLES.includes(name)), unknown_functions: [...unknownFunctions].sort() })
}

interface DryRunInput {
  path?: string
  permission?: string
  user?: string
  operation?: string
  params?: Record<string, string>
  headers?: Record<string, string>
  body?: Value
  session?: { sid: string; kind: string; label?: string }
  candidate_policies?: PolicyInput[]
  scope?: string
  group_id?: string
}

async function dryRun(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<DryRunInput>(context)
  if (body.group_id) {
    if (!canWrite(person, groupOf(context, body.group_id))) refuse(403, 'Forbidden')
  } else context.state.requireRealmAdmin(person)
  if (typeof body.path !== 'string' || typeof body.permission !== 'string') refuse(400, 'Bad request')
  const scopes: Array<[string, Policy[]]> = []
  if (body.candidate_policies) scopes.push(['candidate', checked(body.candidate_policies.map((input) => toPolicy(context, input)))])
  else {
    const scope = body.scope ?? 'realm'
    const groupScope = (): [string, Policy[]] => [`group(${body.group_id})`, readGroup(context, body.group_id ?? refuse(400, 'Bad request'))]
    if (scope === 'realm') scopes.push(['realm', readRealm(context)])
    else if (scope === 'group') scopes.push(groupScope())
    else if (scope === 'effective') {
      scopes.push(['realm', readRealm(context)])
      if (body.group_id) scopes.push(groupScope())
    } else refuse(400, `unknown scope \`${scope}\``, 'Bad request')
  }
  const user = body.user ?? ''
  const variables: Record<string, Value> = {
    path: body.path,
    permission: body.permission,
    user,
    anonymous: user === '',
    operation: body.operation ?? 'rest',
    params: body.params ?? {},
    headers: body.headers ?? {},
    body: body.body ?? null,
    request: body.session ? { session: { sid: body.session.sid, kind: body.session.kind, label: body.session.label ?? '' } } : {},
  }
  const trace: Array<Record<string, unknown>> = []
  for (const [scope, policies] of scopes) {
    const denial = evaluate(policies, variables, (entry) => trace.push({ scope, ...entry }))
    if (denial) return json({ denied: true, matched_scope: scope, policy_name: denial.name, reason: denial.reason, trace })
  }
  return json({ denied: false, trace })
}

type Trace = { policy_id: string; name: string; kind: 'Deny' | 'Require'; applicable: boolean; result: string; detail?: string }

/** The node's order: skip disabled, test the guard, then the expression; the first denial ends it. */
function evaluate(policies: Policy[], variables: Record<string, Value>, record: (entry: Trace) => void): { name: string; reason: string } | null {
  for (const policy of policies) {
    const entry = (applicable: boolean, result: string, detail?: string) => record({ policy_id: policy.policy_id, name: policy.name, kind: policy.kind === 'deny' ? 'Deny' : 'Require', applicable, result, ...(detail ? { detail } : {}) })
    if (!policy.enabled) {
      entry(false, 'skipped_disabled')
      continue
    }
    if (policy.when) {
      const guard = attempt(policy.when, variables)
      if (typeof guard === 'string') {
        entry(true, 'error', `guard evaluation error: ${guard}`)
        return { name: policy.name, reason: `guard evaluation error: ${guard}` }
      }
      if (guard.value !== true) {
        if (guard.value === false) {
          entry(false, 'passed')
          continue
        }
        const reason = `guard returned ${typeLabel(guard.value)} instead of a boolean`
        entry(true, 'error', reason)
        return { name: policy.name, reason }
      }
    }
    const outcome = attempt(policy.expression, variables)
    const reason = typeof outcome === 'string' ? `evaluation error: ${outcome}` : typeof outcome.value === 'boolean' ? null : `expression returned ${typeLabel(outcome.value)} instead of a boolean`
    if (reason) {
      entry(true, 'error', reason)
      return { name: policy.name, reason }
    }
    const matched = (outcome as { value: boolean }).value
    if (policy.kind === 'deny' ? matched : !matched) {
      const why = policy.kind === 'deny' ? 'policy matched' : 'required condition not met'
      entry(true, 'denied', why)
      return { name: policy.name, reason: why }
    }
    entry(true, 'passed')
  }
  return null
}

function attempt(source: string, variables: Record<string, Value>): { value: Value } | string {
  try {
    return { value: run(compile(source).root, variables) }
  } catch (error) {
    return (error as Error).message
  }
}

function typeLabel(value: Value): string {
  if (value === null) return 'Null'
  if (Array.isArray(value)) return 'List'
  if (typeof value === 'object') return 'Map'
  return typeof value === 'number' ? 'Int' : 'String'
}
