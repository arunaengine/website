// The computer Aruna Desktop runs on: its node, its settings and the scene it is in.
// Times come from the simulated clock, so a start and a join take a few seconds here too.
import type { ComputeSettings, NodeSettings, NodeStatus } from '../../src/lib/desktopBridge'
import { accessArea } from '../access/store'
import { adminStore } from '../admin/store'
import { API_VERSION } from '../areas/realm'
import { nodeAddress } from '../context'
import { makeKeyText, makePeerId } from '../random'
import type { SimState } from '../state'
import type { Person } from '../world'

export const DEVICE_SLUG = 'd1'
export const SCENES = {
  ready: 'Set up and running',
  first: 'First start, no realm yet',
  unjoined: 'Realm known, computer not set up',
  stopped: 'Stopped by its owner',
  failed: 'Node stopped with an error',
  update: 'Realm runs a newer version',
  recreated: 'Realm was created again',
  unreachable: 'Realm does not answer',
} as const
export type Scene = keyof typeof SCENES

const REALM_URL = 'https://aruna.example.org'
const START_MS = 2_000
const JOIN_MS = 5_000
const OLD_VERSION = '3.0.0-alpha.208'

export interface Computer {
  scene: Scene
  /** Counts scene changes, so an open window starts over in the new one. */
  turn: number
  realmUrl: string | null
  enrolled: boolean
  /** The enrollment in progress and when it is done. */
  joining: { enrollmentId: string | null; label: string; doneMs: number } | null
  /** When the node was last started; null while it is stopped. */
  startedMs: number | null
  owner: Person
  label: string
  settings: NodeSettings
  update: { local: string; realm: string } | null
  revision: number
  place: string
}

export function computer(state: SimState): Computer {
  const machine = state.area('desktop', () => makeComputer(state, 'ready', 0))
  settle(state, machine)
  return machine
}

/** Starts the computer over in the chosen scene, with its folders as they were seeded. */
export function setScene(state: SimState, scene: Scene) {
  const machine = computer(state)
  forget(state, machine.owner)
  Object.assign(machine, makeComputer(state, scene, machine.turn + 1))
  state.dropArea('desktop-folders')
  settle(state, machine)
  state.changed()
}

function makeComputer(state: SimState, scene: Scene, turn: number): Computer {
  const owner = state.world.people[2]!
  const joined = scene !== 'first' && scene !== 'unjoined'
  const stopped = ['first', 'stopped', 'failed', 'update', 'recreated'].includes(scene)
  return {
    scene, turn, owner,
    realmUrl: scene === 'first' ? null : REALM_URL,
    enrolled: joined,
    joining: null,
    startedMs: stopped ? null : state.now() - 7_260_000,
    label: joined ? `${firstName(owner)}-laptop` : '',
    settings: { storagePath: `/home/${firstName(owner)}/.local/share/aruna/node/storage`, paused: scene === 'stopped', s3Enabled: true, compute: firstCompute() },
    update: scene === 'update' ? { local: OLD_VERSION, realm: API_VERSION } : null,
    revision: 0,
    place: '',
  }
}

function firstCompute(): ComputeSettings {
  return { backend: 'docker', maxCpuCores: 4, maxRamBytes: 8 * 1024 ** 3, maxDiskBytes: 50 * 1024 ** 3, maxConcurrent: 2, keepFailed: false }
}

export function firstName(person: Person): string {
  return person.name.split(' ')[0]!.toLowerCase()
}

export function deviceId(state: SimState): string {
  return makePeerId(state.seed, 'device', state.world.people[2]!.id)
}

/** The one computer belongs to whoever signs in on it, so every example person can use it. */
export function adopt(state: SimState, person: Person) {
  const machine = computer(state)
  if (machine.owner.id === person.id) return
  forget(state, machine.owner)
  machine.owner = person
  machine.label = `${firstName(person)}-laptop`
  machine.settings.storagePath = `/home/${firstName(person)}/.local/share/aruna/node/storage`
  settle(state, machine)
}

function forget(state: SimState, person: Person) {
  const { devices } = accessArea(state)
  devices.set(person.id, (devices.get(person.id) ?? []).filter((device) => device.node_id !== deviceId(state)))
}

// Finishes a join whose time has come and keeps the realm's records of this computer in step.
function settle(state: SimState, machine: Computer) {
  const { joining } = machine
  if (joining && state.now() >= joining.doneMs) {
    const enrollment = adminStore(state).enrollments.find((entry) => entry.id === joining.enrollmentId)
    if (enrollment) enrollment.claimedBy = deviceId(state)
    machine.joining = null
    machine.enrolled = true
    machine.label = joining.label || `${firstName(machine.owner)}-laptop`
  }
  if (!machine.enrolled) {
    state.world.device = null
    forget(state, machine.owner)
    return
  }
  const { devices } = accessArea(state)
  const own = devices.get(machine.owner.id) ?? []
  if (!own.some((device) => device.node_id === deviceId(state))) {
    devices.set(machine.owner.id, [...own, { id: deviceId(state), node_id: deviceId(state), enrollment_id: null, status: 'enrolled', expires_at: null }])
  }
  state.world.device = {
    id: deviceId(state), slug: DEVICE_SLUG, name: machine.label, kind: 'user', owner: machine.owner.id,
    compute: machine.settings.compute.backend !== 'off', place: '', coordinates: { lat: 50.58, lon: 8.68 },
  }
}

export function nodeState(state: SimState, machine: Computer): NodeStatus['state'] {
  if (machine.scene === 'failed' && machine.startedMs === null) return 'error'
  if (machine.startedMs === null) return 'stopped'
  return state.now() - machine.startedMs < START_MS ? 'starting' : 'running'
}

/** True once the node answers its owner, as the shell probes it. */
export function nodeReady(state: SimState): boolean {
  const machine = computer(state)
  return machine.scene !== 'unreachable' && nodeState(state, machine) === 'running'
}

export function startNode(state: SimState) {
  const machine = computer(state)
  if (machine.update || machine.scene === 'recreated') return
  machine.scene = machine.scene === 'failed' ? 'ready' : machine.scene
  machine.startedMs = state.now()
  state.changed()
}

export function stopNode(state: SimState) {
  computer(state).startedMs = null
  state.changed()
}

/** Arms the join with the secret the portal minted; the node restarts and then joins. */
export function enroll(state: SimState, secret: string, label: string) {
  const machine = computer(state)
  const enrollment = adminStore(state).enrollments.find((entry) => entry.secret === secret)
  if (enrollment && enrollment.expiresAt * 1000 < state.now()) throw new Error('The enrollment code has expired.')
  const owner = state.world.people.find((person) => person.id === enrollment?.owner)
  if (owner) machine.owner = owner
  machine.joining = { enrollmentId: enrollment?.id ?? null, label, doneMs: state.now() + JOIN_MS }
  machine.settings.paused = false
  machine.realmUrl ??= REALM_URL
  startNode(state)
}

export function nodeStatus(state: SimState, origin: string): NodeStatus {
  const machine = computer(state)
  const now = nodeState(state, machine)
  const running = now === 'running'
  const failure = now === 'error' ? 'The node stopped: another program already uses its storage folder.' : null
  const mismatch = machine.scene === 'recreated' ? { expected: makeKeyText(state.seed, 'earlier realm'), actual: state.world.realmId, realmUrl: machine.realmUrl! } : null
  return {
    state: now,
    ready: running,
    nodeId: null,
    realm: machine.enrolled ? state.world.realmId : null,
    enrolled: machine.enrolled,
    enrolling: machine.joining !== null,
    apiBaseUrl: running ? nodeAddress(origin, DEVICE_SLUG).api : null,
    version: running ? API_VERSION : null,
    uptimeSeconds: running ? Math.floor((state.now() - machine.startedMs!) / 1000) : null,
    message: failure ?? (machine.settings.paused ? 'the node is paused' : null),
    detail: failure,
    realmMismatch: mismatch,
    updateRequired: machine.update,
  }
}

/** What the portal must talk to: this computer's node once it joined and answers, else the realm. */
export function shellContext(state: SimState, origin: string) {
  const machine = computer(state)
  const local = machine.realmUrl === null || (machine.enrolled && nodeState(state, machine) === 'running')
  const place = `${local} ${machine.realmUrl}`
  if (machine.place && machine.place !== place) machine.revision++
  machine.place = place
  return {
    revision: machine.revision,
    apiBaseUrl: nodeAddress(origin, local ? DEVICE_SLUG : 'n1').api,
    authCallbackOrigin: origin,
    ...(machine.realmUrl ? { realmUrl: machine.realmUrl } : {}),
    features: { desktop: true, systemBrowserAuth: false, embeddedAuth: true },
  }
}
