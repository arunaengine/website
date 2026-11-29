// What the account and group administration keeps: S3 keys, extra sessions, devices,
// account status, join requests, custom roles and service accounts. A reset drops it.
import type { JoinRequest, S3CredentialSummary, UserDevice, UserSession } from '../../src/lib/api'
import { makePeerId, makeUlid } from '../random'
import type { SimState } from '../state'

export interface SimCredential extends S3CredentialSummary {
  userId: string
  nodeSlug: string
  createdMs: number
}

export interface SimSession extends UserSession {
  userId: string
  nodeSlug: string
}

export interface ServiceAccount {
  id: string
  name: string
  active: boolean
  groupId: string
}

export interface AccessArea {
  credentials: SimCredential[]
  sessions: SimSession[]
  devices: Map<string, UserDevice[]>
  deactivated: Set<string>
  /** A merged account and the account it now belongs to. */
  mergedInto: Map<string, string>
  joinRequests: JoinRequest[]
  /** Custom roles per group: name, permissions and assigned users. */
  roles: Map<string, Array<{ role_id: string; name: string; permissions: Record<string, string>; assigned: string[]; public: boolean }>>
  serviceAccounts: ServiceAccount[]
  /** Where each group's new datasets store their files. */
  locations: Map<string, { bucket: string; prefix: string } | null>
}

const DAY_MS = 86_400_000

export function accessArea(state: SimState): AccessArea {
  return state.area('access', () => seedAccess(state))
}

// One enrolled laptop for the first member and a pending join request to the imaging group.
function seedAccess(state: SimState): AccessArea {
  const { world, seed } = state
  const area: AccessArea = { credentials: [], sessions: [], devices: new Map(), deactivated: new Set(), mergedInto: new Map(), joinRequests: [], roles: new Map(), serviceAccounts: [], locations: new Map() }
  const lena = world.people[2]
  const tom = world.people[3]
  const imaging = world.groups[2]
  if (lena) {
    const enrolled: UserDevice = { id: makePeerId(seed, 'device', lena.id), node_id: makePeerId(seed, 'device', lena.id), enrollment_id: null, status: 'enrolled', expires_at: null }
    area.devices.set(lena.id, [enrolled])
  }
  if (tom && imaging) {
    const at = world.epochMs + 24 * DAY_MS
    area.joinRequests.push({ request_id: makeUlid(at, seed, 'join', tom.id), group_id: imaging.id, group_display_name: imaging.name, user_id: tom.id, user_name: tom.name, message: 'I would like to segment the root images of the soil trial.', status: 'pending', decided_by: null, decision_reason: null, created_at: new Date(at).toISOString(), decided_at: null })
  }
  return area
}
