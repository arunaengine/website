// What the admin area keeps: realm secrets, the email profile, sign-in providers, onboarding and audit.
// The seed gives a secret in use and one never used, onboarding in every state and a long audit trail.
import { createRandom, makeSecret, makeUlid } from '../random'
import type { SimState } from '../state'

export interface RealmSecret {
  name: string
  kind: string
  description: string
  settings: Record<string, string>
  fields: string[]
  uses: unknown[]
  revision: string
  valueId: string
  createdBy: string
  createdAtMs: number
  updatedBy: string
  updatedAtMs: number
}

export interface EmailProfile {
  host: string
  port: number | null
  tls: 'starttls' | 'tls' | 'plain'
  username: string | null
  from: string
  hasPassword: boolean
  revision: string
  changedBy: string
  changedAtMs: number
}

export interface SignInProvider {
  id: string
  /** Null for the example identity provider, whose URLs follow the serving origin. */
  issuer: string | null
  audience: string
  discoveryUrl: string | null
}

export interface Enrollment {
  id: string
  mode: 'Management' | 'Server' | 'User'
  owner: string | null
  /** Unix seconds; the initial admin claim never expires. */
  expiresAt: number
  claimedBy: string | null
  /** The one-time secret, kept so the simulated desktop can spend it. */
  secret?: string
}

export interface AuditRow {
  audit_id: string
  action: string
  actor: string
  target: string
  group_id?: string
  secret?: { scope: string; owner?: string; name: string; write_id?: string }
  secret_use?: { delivery: string; run_id?: string; refused?: string }
  plugin?: { plugin: string; version: string; install_id: string }
  result: 'succeeded'
  recorded_at_ms: number
}

export interface AdminStore {
  secrets: RealmSecret[]
  email: EmailProfile | null
  providers: SignInProvider[]
  enrollments: Enrollment[]
  /** Rows of the management node, oldest first; other nodes recorded nothing. */
  audit: AuditRow[]
}

export const NEVER_EXPIRES = 18_446_744_073_709_551_615
const DAY_MS = 86_400_000

export function adminStore(state: SimState): AdminStore {
  return state.area('admin', () => seed(state))
}

function seed(state: SimState): AdminStore {
  const { world, seed: worldSeed } = state
  const [maria, jonas, lena] = world.people
  const at = (days: number) => world.epochMs + days * DAY_MS
  const id = (atMs: number, ...parts: Array<string | number>) => makeUlid(atMs, worldSeed, ...parts)
  const secret = (name: string, kind: string, description: string, fields: string[], uses: unknown[], days: number): RealmSecret => ({
    name, kind, description, settings: {}, fields, uses, revision: id(at(days), 'secret', name), valueId: id(at(days), 'value', name), createdBy: maria!.id, createdAtMs: at(days), updatedBy: maria!.id, updatedAtMs: at(days),
  })
  const plant = world.groups.find((group) => group.name === 'Plant genomics')
  const catalogUse = { consumer: { plugin: { plugin_id: 'dataset-announcer', install_id: id(at(-31), 'install') } }, delivery: 'inject', origins: ['https://catalog.example.org'], paths: [], methods: [], response: 'status', groups: plant ? [plant.id] : [] }
  const secrets = [
    secret('catalog-key', 'bearer', 'Token of the dataset catalog', ['token'], [catalogUse], -30),
    secret('mail-relay', 'basic', 'Login of the outgoing mail relay', ['password', 'username'], [], -29),
  ]
  const seconds = (days: number) => Math.floor(at(days) / 1000)
  const [, n2, n3] = world.nodes
  const enrollments: Enrollment[] = [
    { id: id(at(-60), 'enroll', 'initial'), mode: 'Management', owner: null, expiresAt: NEVER_EXPIRES, claimedBy: maria!.id },
    { id: id(at(-40), 'enroll', 'n2'), mode: 'Server', owner: null, expiresAt: seconds(-39), claimedBy: n2!.id },
    { id: id(at(-30), 'enroll', 'n3'), mode: 'Server', owner: null, expiresAt: seconds(-29), claimedBy: n3!.id },
    { id: id(at(-3), 'enroll', 'stale'), mode: 'Server', owner: null, expiresAt: seconds(-2), claimedBy: null },
    { id: id(at(0), 'enroll', 'spare'), mode: 'Server', owner: null, expiresAt: seconds(45), claimedBy: null },
    { id: id(at(1), 'enroll', 'laptop'), mode: 'User', owner: lena!.id, expiresAt: seconds(40), claimedBy: null },
  ]
  return {
    secrets,
    email: null,
    providers: [{ id: 'main', issuer: null, audience: 'aruna-portal', discoveryUrl: null }],
    enrollments,
    audit: seedAudit(state, secrets, [maria!.id, jonas!.id], at),
  }
}

// About a hundred rows over four weeks, so the trail pages and mixes every kind the node writes.
function seedAudit(state: SimState, secrets: RealmSecret[], actors: string[], at: (days: number) => number): AuditRow[] {
  const random = createRandom(state.seed, 'audit')
  const groups = state.world.groups
  const bulk = state.world.people.filter((person) => !person.example)
  const rows: AuditRow[] = []
  const push = (atMs: number, row: Omit<AuditRow, 'audit_id' | 'recorded_at_ms' | 'result'>) => {
    const auditId = makeUlid(atMs, state.seed, 'audit', rows.length)
    rows.push({ audit_id: auditId, result: 'succeeded', recorded_at_ms: atMs, ...row })
  }
  for (const entry of secrets) push(entry.createdAtMs, { action: 'secret_created', actor: actors[0]!, target: entry.name, secret: { scope: 'realm', name: entry.name, write_id: entry.revision } })
  for (let day = -28; day < 0; day++) {
    const base = at(day) + random.int(8) * 3_600_000
    const group = groups[random.int(groups.length)]
    for (const turn of [0, 1]) {
      const atMs = base + turn * 5 * 3_600_000
      if (group) push(atMs, { action: 'secret_released', actor: actors[0]!, target: 'catalog-key', group_id: group.id, secret: { scope: 'realm', name: 'catalog-key' }, secret_use: { delivery: 'inject', run_id: makeUlid(atMs, state.seed, 'plugin-run', day, turn) } })
    }
    if (day % 2 === 0) push(base + 1_800_000, { action: 'secret_read', actor: actors[0]!, target: 'mail-relay', secret: { scope: 'realm', name: 'mail-relay' } })
    if (day % 3 === 0 && group) push(base + 600_000, { action: 'restricted_token_issued', actor: group.admins[0] ?? actors[0]!, target: makeUlid(base, state.seed, 'token', day), group_id: group.id })
    if (day % 4 === 0 && group) push(base + 1_200_000, { action: 'service_credential_issued', actor: group.admins[0] ?? actors[0]!, target: makeUlid(base, state.seed, 'credential', day), group_id: group.id })
  }
  const someone = bulk[random.int(Math.max(1, bulk.length))]
  if (someone) {
    push(at(-9), { action: 'account_deactivated', actor: actors[0]!, target: someone.id })
    push(at(-8), { action: 'account_reactivated', actor: actors[0]!, target: someone.id })
  }
  const plant = groups.find((group) => group.name === 'Plant genomics')
  if (plant) push(at(-20), { action: 'service_account_created', actor: actors[1]!, target: `${makeUlid(at(-20), state.seed, 'service')}@${state.world.realmId}`, group_id: plant.id })
  push(at(-31), { action: 'plugin_installed', actor: actors[0]!, target: 'dataset-announcer', plugin: { plugin: 'dataset-announcer', version: '1.4.0', install_id: makeUlid(at(-31), state.seed, 'install') } })
  push(at(-3), { action: 'secret_refused', actor: actors[0]!, target: 'catalog-key', secret: { scope: 'realm', name: 'catalog-key' }, secret_use: { delivery: 'inject', refused: 'origin' } })
  return rows.sort((left, right) => (left.audit_id < right.audit_id ? -1 : 1))
}

/** A made-up onboarding secret; only the create answer carries it. */
export function onboardingText(state: SimState, enrollmentId: string): string {
  return `aruna-onboard-${makeSecret(48, state.seed, 'onboarding', enrollmentId, state.now())}`
}
