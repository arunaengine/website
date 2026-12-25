import * as VueRuntime from 'vue'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import JobCard from './JobCard.vue'
import * as JobLive from '@/lib/assistant/jobLive'
import { clearLiveJobs, noteJob, setWatchedJobs } from '@/lib/assistant/jobLive'
import type { JobView } from '@/lib/assistant/types'
import * as StateBadge from '@/lib/stateBadge'
import * as Terms from '@/lib/terms'
import * as Utils from '@/lib/utils'
import * as UseNow from '@/composables/useNow'
import { compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'

const jobs = vi.hoisted(() => ({ getJob: vi.fn() }))
vi.mock('@/lib/jobs', () => jobs)

const Stub = { render: () => null }

async function render(view: JobView): Promise<string> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/app/buckets/:bucketId', name: 'bucket', component: Stub },
      { path: '/app/jobs/:jobId', name: 'job', component: Stub },
      { path: '/app/compute/:taskId', name: 'task', component: Stub },
      { path: '/app/status', name: 'status', component: Stub },
      { path: '/:rest(.*)', component: Stub },
    ],
  })
  const app = createSSRApp({ render: () => h(JobCard, { view }) })
  app.use(router)
  await router.push('/')
  await router.isReady()
  return renderToString(app)
}

const NODE = 'b59346e577468dc9710076a7c483fccc1c2fea2ac41dc484baa5012c21c740a2'

const succeeded: JobView = {
  kind: 'job',
  title: 'gc analysis',
  jobId: '01M1NXNBTN00030969DSD3D870',
  state: 'succeeded',
  jobKind: 'execution',
  submittedAt: new Date(Date.now() - 120_000).toISOString(),
  finishedAt: new Date(Date.now() - 60_000).toISOString(),
  nodeId: NODE,
  attempts: 1,
  outputs: [{ bucket: 'lorem', key: 'results/gc_analysis_rerun.json', size: 82 }],
}

afterEach(() => {
  clearLiveJobs()
  jobs.getJob.mockReset()
})

// The card mounted in the client renderer, so its mount hook runs.
const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const LinkStub = defineComponent({ setup: (_, { slots }) => () => h('a', {}, slots.default?.()) })
const NodeStub = defineComponent({ props: { nodeId: { type: String, default: '' } }, setup: (props) => () => h('span', {}, props.nodeId) })
// The frame's own look and its dialog are tested with the frame; here it only holds what the card gives it.
const FrameStub = defineComponent({ inheritAttrs: false, setup: (_, { slots }) => () => h('section', [slots.title?.(), slots.actions?.(), slots.default?.(), slots.footer?.()]) })
const ClientCard = compileClientComponent(new URL('./JobCard.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: LinkStub },
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => h('i')) }),
  '@/components/assistant/cards/CardFrame.vue': moduleDefault(FrameStub),
  '@/components/assistant/cards/CardFact.vue': moduleDefault(Passthrough),
  '@/components/assistant/ThingLink.vue': moduleDefault(LinkStub),
  '@/components/ui/Button.vue': moduleDefault(Passthrough),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: { type: String, default: '' } }, setup: (props) => () => h('span', {}, props.state) })),
  '@/components/ui/CopyButton.vue': moduleDefault(Passthrough),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/NodeLabel.vue': moduleDefault(NodeStub),
  '@/components/assistant/ObjectLink.vue': moduleDefault(LinkStub),
  '@/composables/aruna/state': { apiBaseUrl: ref('https://node.test'), authToken: ref('token') },
  '@/composables/useNow': UseNow,
  '@/lib/assistant/jobLive': JobLive,
  '@/lib/jobs': jobs,
  '@/lib/stateBadge': StateBadge,
  '@/lib/terms': Terms,
  '@/lib/utils': Utils,
})

async function mount(view: JobView, client?: { baseUrl: string; token: string }): Promise<string> {
  const { root } = await mountApp(ClientCard, { props: { view, client } })
  await flush()
  return content(root)
}

describe('JobCard', () => {
  it('shows the state and links every output into the data browser', async () => {
    const markup = await render(succeeded)

    expect(markup).toContain('gc analysis')
    expect(markup).toContain('Completed')
    expect(markup.match(/data-step="done"/g)).toHaveLength(3)
    expect(markup).toContain('href="/app/buckets/lorem?prefix=results&amp;object=results%2Fgc_analysis_rerun.json"')
    expect(markup).toContain('1\u00a0file, 82\u00a0B')
  })

  it('names where it ran and links the run page without printing the job id', async () => {
    const markup = await render(succeeded)

    expect(markup).toContain('Ran on')
    expect(markup).toContain(`href="/app/status?node=${NODE}"`)
    expect(markup).toContain(`title="${NODE}"`)
    expect(markup).toContain('href="/app/compute/01M1NXNBTN00030969DSD3D870"')
    expect(markup).not.toContain('>01M1NXNB')
    expect(markup).not.toContain('Execution')
  })

  it('says how long a settled job took', async () => {
    const startedAt = new Date(Date.now() - 90_000).toISOString()
    const markup = await render({ ...succeeded, startedAt, finishedAt: new Date(Date.now() - 30_000).toISOString() })

    expect(markup).toContain('Took')
    expect(markup).toContain('1m 00s')
  })

  it('links a system job to the jobs page', async () => {
    const markup = await render({ ...succeeded, jobKind: 'import_rocrate' })

    expect(markup).toContain('href="/app/jobs/01M1NXNBTN00030969DSD3D870"')
  })

  it('says it follows a watched job', async () => {
    // A card drawn at submission must show the state the watcher last polled.
    setWatchedJobs([succeeded.jobId])
    noteJob(succeeded.jobId, { state: 'running', kind: 'execution', attempts: 2 })
    const markup = await render({ ...succeeded, state: 'queued' })

    expect(markup).toContain('Running')
    expect(markup).toContain('>Live<')
    expect(markup).toContain('Runs on')
    expect(markup).toMatch(/Attempts<.*>2</)
    expect([...markup.matchAll(/data-step="(\w+)"/g)].map((match) => match[1])).toEqual(['done', 'active', 'pending'])
  })

  it('stops following once the watched job settles', async () => {
    setWatchedJobs([succeeded.jobId])
    noteJob(succeeded.jobId, { state: 'failed', kind: 'execution', error: 'exit code 2' })
    const markup = await render({ ...succeeded, state: 'running' })

    expect(markup).toContain('Failed')
    expect(markup).toContain('exit code 2')
    expect(markup).not.toContain('>Live<')
  })

  it('keeps the polled facts after the watch ended', async () => {
    // The watch is gone once the job settled; what it last read must stay.
    noteJob(succeeded.jobId, { state: 'succeeded', kind: 'execution' })
    setWatchedJobs([])
    const markup = await render({ ...succeeded, state: 'running' })

    expect(markup).toContain('Completed')
    expect(markup).not.toContain('>Live<')
  })

  it('reads the job once when a stale card mounts', async () => {
    jobs.getJob.mockResolvedValue({ state: 'succeeded', kind: 'execution', attempts: 1 })

    const text = await mount({ ...succeeded, state: 'running' })

    expect(jobs.getJob).toHaveBeenCalledTimes(1)
    expect(jobs.getJob).toHaveBeenCalledWith(succeeded.jobId, { baseUrl: 'https://node.test', token: 'token' })
    clearLiveJobs()
    const other = { baseUrl: 'https://other.test', token: 'token' }
    await mount({ ...succeeded, state: 'queued' }, other)
    expect(jobs.getJob).toHaveBeenLastCalledWith(succeeded.jobId, other)
    expect(text).toContain('Completed')
  })

  it('leaves a settled or already polled card alone', async () => {
    await mount(succeeded)
    noteJob('job-live', { state: 'running' })
    await mount({ ...succeeded, jobId: 'job-live', state: 'queued' })

    expect(jobs.getJob).not.toHaveBeenCalled()
  })

  it('keeps the stored facts when the read fails', async () => {
    jobs.getJob.mockRejectedValue(new Error('offline'))

    const text = await mount({ ...succeeded, state: 'running' })

    expect(text).toContain('Running')
  })

  it('names repeated attempts and stays quiet about the first', async () => {
    expect(await render(succeeded)).not.toContain('Attempts')
    expect(await render({ ...succeeded, attempts: 3 })).toMatch(/Attempts<.*>3</)
  })

  it('shows a failed job with its error and no output list', async () => {
    const markup = await render({
      kind: 'job',
      title: 'Job job-9',
      jobId: 'job-9',
      state: 'failed',
      error: 'exit code 1',
      outputs: [],
    })

    expect(markup).toContain('Failed')
    expect(markup).toContain('exit code 1')
    expect(markup).not.toContain('Results')
    expect([...markup.matchAll(/data-step="(\w+)"/g)].map((match) => match[1])).toEqual(['done', 'pending', 'failed'])
  })
})
