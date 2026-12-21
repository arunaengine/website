// The tool page at /__sim: seed, reset, scenario switches, the route table with counts and the 501s.
import { setScripted } from './areas/assistant'
import { PROMOTION_ANSWERS, promotions, restartNode, type PromotionAnswer } from './areas/promotion'
import type { Handler } from './context'
import { computer, SCENES, setScene, type Scene } from './desktop/computer'
import type { Router } from './router'
import type { SimState } from './state'
import type { WorldSize } from './world'

const SIZES: WorldSize[] = ['empty', 'normal', 'large']
const SLOW_MS = 1500

/** Applies one form action of the page; the page then shows the new state. */
export async function handleControl(state: SimState, router: Router<Handler>, request: Request): Promise<Response> {
  const url = new URL(request.url)
  if (url.pathname === '/__sim/state.json') return Response.json(summary(state, router))
  if (request.method === 'POST') {
    const form = new URLSearchParams(await request.text())
    const action = form.get('action')
    const value = form.get('value') ?? ''
    if (action === 'reset') state.reset()
    if (action === 'size' && SIZES.includes(value as WorldSize)) {
      state.scenario.size = value as WorldSize
      state.reset()
    }
    if (action === 'offline') state.scenario.offlineNode = state.world.nodes.some((node) => node.slug === value) ? value : null
    if (action === 'limit') state.scenario.rateLimitNext = true
    if (action === 'slow') state.scenario.slowMs = state.scenario.slowMs ? 0 : SLOW_MS
    if (action === 'assistant') setScripted(state, !state.scenario.scriptedAssistant)
    if (action === 'promotion' && PROMOTION_ANSWERS.includes(value as PromotionAnswer)) promotions(state).next = value as PromotionAnswer
    if (action === 'restart') restartNode(state, value)
    if (action === 'scene' && value in SCENES) setScene(state, value as Scene)
    if (action === 'clear') router.clearCounts()
    state.changed()
    return new Response(null, { status: 303, headers: { Location: '/__sim' } })
  }
  return html(page(state, router, url))
}

export function summary(state: SimState, router: Router<Handler>) {
  const table = router.table()
  return {
    seed: state.seed,
    scenario: state.scenario,
    simulated: table.filter((route) => route.simulated).length,
    notYet: table.filter((route) => !route.simulated).length,
    missed: router.missedCalls(),
    misdirected: state.misdirected,
    buckets: state.world.buckets.map((bucket) => ({ name: bucket.name, node: bucket.nodeSlug, group: bucket.groupId })),
    table,
  }
}

function page(state: SimState, router: Router<Handler>, url: URL): string {
  const data = summary(state, router)
  const { scenario } = state
  const button = (action: string, label: string, value = '') =>
    `<form method="post"><input type="hidden" name="action" value="${action}"><input type="hidden" name="value" value="${escape(value)}"><button>${escape(label)}</button></form>`
  const promoted = promotions(state)
  const answers: Record<PromotionAnswer, string> = { normal: 'Normal', waiting: 'Not ready to restart', lost: 'Answer lost', refused: 'Node refuses the key', deletion: 'Group deletion pending' }
  const promotion = PROMOTION_ANSWERS.map((answer) => button('promotion', promoted.next === answer ? `Next promotion: ${answers[answer]}` : answers[answer], answer)).join('')
  const restarts = state.world.nodes.filter((node) => promoted.reached.has(node.slug)).map((node) => button('restart', `Restart ${node.name} on its server`, node.slug)).join('')
  const nodes = state.world.nodes.map((node) => button('offline', scenario.offlineNode === node.slug ? `${node.name} is offline` : `Take ${node.name} offline`, scenario.offlineNode === node.slug ? '' : node.slug)).join('')
  const port = url.port ? `:${url.port}` : ''
  // Reading the scene would set the computer up, so it stays unread until the desktop was opened once.
  const scene = state.hasArea('desktop') ? computer(state).scene : 'ready'
  const scenes = (Object.keys(SCENES) as Scene[]).map((key) => button('scene', key === scene ? `Now: ${SCENES[key]}` : SCENES[key], key)).join('')
  const missed = data.missed.length
    ? `<table><tr><th>Method and path</th><th>Route</th><th>Count</th></tr>${data.missed.map((entry) => `<tr><td><code>${escape(entry.method)} ${escape(entry.path)}</code></td><td>${entry.key ? `<code>${escape(entry.key)}</code>` : 'Not in the route table'}</td><td>${entry.count}</td></tr>`).join('')}</table>`
    : '<p>No 501 answers so far.</p>'
  const misdirected = data.misdirected.length
    ? `<table><tr><th>Path</th><th>Asked node</th><th>Holding node</th></tr>${data.misdirected.map((entry) => `<tr><td><code>${escape(entry.path)}</code></td><td>${entry.node}</td><td>${entry.owner}</td></tr>`).join('')}</table>`
    : '<p>No call went to a node that does not hold the data.</p>'
  const rows = data.table.map((route) => `<tr><td><code>${escape(route.key)}</code></td><td>${route.area}</td><td>${route.simulated ? 'Simulated' : 'Not yet'}</td><td>${route.calls}</td><td>${route.unanswered}</td></tr>`).join('')
  return `<h1>Simulated node</h1>
<p>Seed ${data.seed}. Example realm with ${state.world.groups.length} groups, ${state.world.buckets.length} buckets and ${state.world.people.length} people.</p>
<div class="row"><a class="open" href="http://127.0.0.1${port}/">Open the web portal</a><a class="open" href="http://desktop.localhost${port}/">Open Aruna Desktop</a></div>
<div class="row">${button('reset', 'Reset example data')}${button('clear', 'Clear the counts')}</div>
<h2>Scenarios</h2>
<div class="row">${SIZES.map((size) => button('size', size === scenario.size ? `Realm size: ${size}` : `Use the ${size} realm`, size)).join('')}</div>
<div class="row">${nodes}</div>
<div class="row">${button('limit', scenario.rateLimitNext ? 'The next request answers 429' : 'Answer the next request with 429')}${button('slow', scenario.slowMs ? `Answers wait ${scenario.slowMs} ms` : 'Make answers slow')}</div>
<div class="row"><span>The next promotion answers:</span>${promotion}${restarts}</div>
<div class="row">${button('assistant', scenario.scriptedAssistant ? 'Turn the example assistant off' : 'Turn the example assistant on')}<span>${scenario.scriptedAssistant ? 'The scripted example assistant is on.' : 'No assistant is set up.'}</span></div>
<h2>Aruna Desktop</h2>
<p>An open desktop window starts over when you choose another state.</p>
<div class="row">${scenes}</div>
<h2>501 answers so far</h2>${missed}
<h2>Calls to the wrong node</h2>${misdirected}
<h2>Route table</h2>
<p>${data.simulated} routes simulated, ${data.notYet} not yet.</p>
<table><tr><th>Route</th><th>Area</th><th>State</th><th>Calls</th><th>501 answers</th></tr>${rows}</table>`
}

export function html(body: string, status = 200): Response {
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Simulated node</title><style>
body{font:15px/1.5 system-ui,sans-serif;margin:0 auto;max-width:960px;padding:24px 16px;color:#1f2937;background:#fff}
h1{font-size:22px}h2{font-size:17px;margin-top:28px}ul{list-style:none;padding:0}li{margin:8px 0}
button{font:inherit;cursor:pointer;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;padding:10px 14px}
li button{display:flex;flex-direction:column;align-items:flex-start;width:100%;text-align:left}li button span{color:#64748b;font-size:13px}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid #e2e8f0;padding:4px 6px;text-align:left;vertical-align:top}
.open{border:1px solid #2563eb;border-radius:8px;padding:10px 14px;color:#fff;background:#2563eb;text-decoration:none}.open+.open{margin-left:0}h2+.row,.row+.row{margin-top:8px}code{font-size:12px}.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
@media (prefers-color-scheme: dark){body{background:#0f172a;color:#e2e8f0}button{background:#1e293b;color:#e2e8f0;border-color:#334155}td,th{border-color:#334155}}
</style></head><body>${body}</body></html>`
  return new Response(page, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}

export function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
