// The server half of the simulated Aruna Desktop shell: the commands that change the computer.
// `shell.js` is the other half; it runs in the window and answers what only a window can.
import type { ComputeProbe, NodeSettings } from '../../src/lib/desktopBridge'
import { API_VERSION } from '../areas/realm'
import { json } from '../router'
import type { SimState } from '../state'
import { computer, deviceId, enroll, firstName, nodeState, nodeStatus, SCENES, setScene, shellContext, startNode, stopNode, type Scene } from './computer'
import shell from './shell.js?raw'

const PATH = /^\/__sim\/desktop\/([a-z_]+)$/
const WIPE_PHRASE = 'wipe'

type Arguments = Record<string, unknown>

/** The desktop answers under its own host name, so its sign-in and storage stay apart from the web portal's. */
export function isDesktopHost(url: URL): boolean {
  return url.hostname.startsWith('desktop.')
}

/** Answers `/__sim/desktop.js`, `/__sim/desktop/state` and one path per shell command. */
export async function handleDesktop(state: SimState, request: Request, url: URL): Promise<Response> {
  if (url.pathname === '/__sim/desktop.js') {
    const source = isDesktopHost(url) ? shell.replace('__START__', () => JSON.stringify(view(state, url.origin))) : '// The web portal has no desktop shell.'
    return new Response(source, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' } })
  }
  const command = PATH.exec(url.pathname)?.[1]
  if (command === 'state') return json(view(state, url.origin))
  const answer = command ? COMMANDS[command] : undefined
  if (!answer || request.method !== 'POST') return json({ error: `unknown command: ${command}` }, 404)
  try {
    const args = ((await request.json().catch(() => ({}))) ?? {}) as Arguments
    return json({ answer: (await answer(state, args, url.origin)) ?? null })
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : String(error) }, 400)
  }
}

function view(state: SimState, origin: string) {
  const { turn } = computer(state)
  return { turn, context: shellContext(state, origin), status: nodeStatus(state, origin) }
}

const COMMANDS: Record<string, (state: SimState, args: Arguments, origin: string) => unknown> = {
  shell_context: (state, _args, origin) => shellContext(state, origin),
  node_status: (state, _args, origin) => nodeStatus(state, origin),
  node_logs_tail: (state, args) => logLines(state).slice(-(Number(args.lines) || 200)),
  node_settings_get: (state) => computer(state).settings,
  node_settings_set: (state, args) => changeSettings(state, (args.settings ?? {}) as Partial<NodeSettings>),
  compute_probe: (): ComputeProbe => ({ docker: { available: true, version: '28.5.1', socket: '/var/run/docker.sock' }, apptainer: { available: true, version: '1.4.3', cgroupOk: true } }),
  enroll_apply: (state, args) => {
    enroll(state, String(args.secret ?? ''), String(args.label ?? '').trim())
    return { nodeId: null, realm: state.world.realmId }
  },
  enroll_invite_last: () => null,
  validate_realm: (state, args) => rememberRealm(state, String(args.input ?? '')),
  wipe_device: (state, args) => {
    if (String(args.confirm).trim().toLowerCase() !== WIPE_PHRASE) throw new Error(`type ${WIPE_PHRASE} to confirm the wipe`)
    const { realmUrl } = computer(state)
    setScene(state, 'unjoined')
    computer(state).realmUrl = realmUrl
  },
  pick_directory: (state) => nextFolder(state),
  update_check: (state) => (computer(state).update ? { version: API_VERSION } : null),
  finish_update: (state) => {
    if (computer(state).update) setScene(state, 'ready')
  },
  set_scene: (state, args) => {
    if (!(String(args.scene) in SCENES)) throw new Error('That scene does not exist.')
    setScene(state, args.scene as Scene)
  },
}

function changeSettings(state: SimState, patch: Partial<NodeSettings>): NodeSettings {
  const machine = computer(state)
  const before = JSON.stringify([machine.settings.storagePath, machine.settings.compute, machine.settings.s3Enabled])
  Object.assign(machine.settings, patch)
  const moved = JSON.stringify([machine.settings.storagePath, machine.settings.compute, machine.settings.s3Enabled]) !== before
  const live = nodeState(state, machine) === 'running' || nodeState(state, machine) === 'starting'
  // As in the shell: a pause stops the node, a resume starts it, any other change restarts a live one.
  if (patch.paused === true) stopNode(state)
  else if ((moved && live) || (patch.paused === false && !live)) startNode(state)
  return machine.settings
}

/** Any address is taken for the example realm; one that is no address is refused, as the shell does. */
function rememberRealm(state: SimState, input: string) {
  const machine = computer(state)
  if (machine.enrolled) throw new Error('wipe this device before joining another realm')
  const typed = input.trim()
  let origin: string
  try {
    origin = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`).origin
  } catch {
    throw new Error(`${typed || 'That'} is not a realm address.`)
  }
  machine.realmUrl = origin
  state.changed()
  return { origin, realm: state.world.realmId, apiVersion: API_VERSION, portal: true, redirectedFrom: null }
}

const FOLDERS = ['Documents/field-notes', 'Pictures/microscope', 'Projects/thesis', 'Data/plate-reader']

// A browser has no folder dialog that names a path, so each request picks the next example folder.
function nextFolder(state: SimState): string {
  const turn = state.area('desktop-picks', () => ({ next: 0 }))
  return `/home/${firstName(computer(state).owner)}/${FOLDERS[turn.next++ % FOLDERS.length]}`
}

function logLines(state: SimState): string[] {
  const machine = computer(state)
  const started = machine.startedMs ?? state.now() - 60_000
  const line = (afterMs: number, level: string, text: string) => `${new Date(started + afterMs).toISOString()} ${level.padStart(5)} ${text}`
  const head = [
    line(0, 'INFO', `aruna: starting node version=${API_VERSION} kind=user`),
    line(140, 'INFO', `aruna_storage: opened store path=${machine.settings.storagePath}`),
    line(420, 'INFO', `aruna_net: listening peer=${deviceId(state)}`),
  ]
  const now = nodeState(state, machine)
  if (now === 'error') return [...head.slice(0, 1), line(150, 'ERROR', `aruna_storage: the store is locked by another process path=${machine.settings.storagePath}`), line(160, 'ERROR', 'aruna: node stopped with code 1')]
  if (now === 'stopped') return [...head, line(9_000, 'INFO', 'aruna: shutting down on request')]
  if (now === 'starting') return head
  return [
    ...head,
    line(900, 'INFO', `aruna_net: connected realm=${state.world.realmId}`),
    line(1_300, 'INFO', `aruna_compute: executor ready kind=${machine.settings.compute.backend}`),
    line(1_600, 'INFO', 'aruna_api: rest and s3 listeners ready'),
    line(2_100, 'INFO', 'aruna_sync: folder watch started folders=4'),
    line(61_000, 'WARN', 'aruna_sync: upload will be retried attempt=2'),
    line(62_500, 'INFO', 'aruna_sync: reconcile finished'),
  ]
}
