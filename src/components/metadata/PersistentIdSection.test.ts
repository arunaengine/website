import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import * as Api from '@/lib/api'
import * as GraphIri from '@/lib/graphIri'
import * as Repository from '@/lib/repository'
import * as Pid from '@/lib/pid'
import * as Refresh from '@/composables/useRefresh'
import * as Utils from '@/lib/utils'

const PID = 'https://w3id.org/aruna/01ARZ3NDEKTSV4RRFFQ69G5FAV'
const listPersistentIds = vi.fn(async () => [view('requested')])

function view(state: Pid.PersistentIdState): Pid.PersistentIdView {
  return {
    kind: 'pid',
    provider: 'w3id',
    value: PID,
    state,
    document_id: 'dataset-1',
    job_id: null,
    failure: null,
    requested_at_ms: null,
    minted_at_ms: null,
    withdrawn_at_ms: null,
  }
}

const EmptyStub = defineComponent(() => () => null)
const BadgeStub = defineComponent((_, { attrs, slots }) => () => h('span', attrs, slots.default?.()))

const PersistentIdSection = compileClientComponent(
  new URL('./PersistentIdSection.vue', import.meta.url),
  {
    vue: VueRuntime,
    '@lucide/vue': new Proxy({}, { get: () => EmptyStub }),
    '@/components/ui/Badge.vue': moduleDefault(BadgeStub),
    '@/components/ui/CopyButton.vue': moduleDefault(EmptyStub),
    '@/components/ui/ExternalLink.vue': moduleDefault(defineComponent({
      props: { label: String },
      setup: (props) => () => h('a', props.label),
    })),
    '@/components/ui/RefreshButton.vue': moduleDefault(EmptyStub),
    '@/components/ui/Skeleton.vue': moduleDefault(EmptyStub),
    '@/composables/useAruna': {
      useAruna: () => ({
        apiBaseUrl: ref('https://api.example.test'),
        authToken: ref('token'),
        currentUser: ref({ id: 'user-1' }),
      }),
    },
    '@/composables/useRefresh': Refresh,
    '@/lib/api': Api,
    '@/lib/graphIri': GraphIri,
    '@/lib/repository': Repository,
    '@/lib/pid': { ...Pid, listPersistentIds },
    '@/lib/utils': Utils,
  },
)

function mount(links: Api.RepositoryLink[] | null = null) {
  return mountApp(PersistentIdSection, { props: { documentId: 'dataset-1', isPublic: true, links } })
}

async function tick(ms: number) {
  await vi.advanceTimersByTimeAsync(ms)
  await flush()
}

beforeEach(() => {
  vi.useFakeTimers()
  listPersistentIds.mockReset().mockResolvedValue([view('requested')])
})

afterEach(() => vi.useRealTimers())

describe('PersistentIdSection polling', () => {
  it('re-checks a registering identifier and stops once it is active', async () => {
    listPersistentIds.mockResolvedValueOnce([view('requested')]).mockResolvedValue([view('active')])
    const mounted = await mount()

    expect(listPersistentIds).toHaveBeenCalledTimes(1)
    await tick(2999)
    expect(listPersistentIds).toHaveBeenCalledTimes(1)
    await tick(1)
    expect(listPersistentIds).toHaveBeenCalledTimes(2)
    // A working ID stands in the About section, so nothing is left to say here.
    expect(content(mounted.root)).toBe('')

    await tick(60000)
    expect(listPersistentIds).toHaveBeenCalledTimes(2)
    mounted.app.unmount()
  })

  it('keeps status while polling', async () => {
    const mounted = await mount()
    expect(content(mounted.root)).toContain('Registration runs automatically')

    listPersistentIds.mockReturnValue(new Promise(() => undefined))
    await tick(3000)
    expect(listPersistentIds).toHaveBeenCalledTimes(2)
    expect(content(mounted.root)).toContain('Registration runs automatically')
    mounted.app.unmount()
  })

  it('doubles the delay between two pending answers', async () => {
    const mounted = await mount()

    await tick(3000)
    expect(listPersistentIds).toHaveBeenCalledTimes(2)
    await tick(5999)
    expect(listPersistentIds).toHaveBeenCalledTimes(2)
    await tick(1)
    expect(listPersistentIds).toHaveBeenCalledTimes(3)
    mounted.app.unmount()
  })

  it('stops on unmount', async () => {
    const mounted = await mount()
    mounted.app.unmount()

    await tick(30000)
    expect(listPersistentIds).toHaveBeenCalledTimes(1)
  })

  it('retries a failed read once at the cap', async () => {
    listPersistentIds.mockRejectedValue(new Error('gateway down'))
    const mounted = await mount()

    await tick(3000)
    expect(listPersistentIds).toHaveBeenCalledTimes(1)
    await tick(12000)
    expect(listPersistentIds).toHaveBeenCalledTimes(2)
    await tick(60000)
    expect(listPersistentIds).toHaveBeenCalledTimes(2)
    mounted.app.unmount()
  })
})

describe('PersistentIdSection DOIs', () => {
  it('lists the DOIs repositories registered for the dataset', async () => {
    listPersistentIds.mockResolvedValue([{
      ...view('active'),
      secondary_identifiers: [
        { kind: 'doi', value: '10.5281/zenodo.42', origin: 'published' },
        { kind: 'doi', value: '10.5281/zenodo.7', origin: 'imported' },
        { kind: 'invenio_record', value: '42' },
      ],
    }])
    const mounted = await mount()
    const text = content(mounted.root)

    expect(text).toContain('DOI10.5281/zenodo.42Published from here')
    expect(text).toContain('Imported')
    mounted.app.unmount()
  })

  it('shows no DOI row for a dataset without one', async () => {
    listPersistentIds.mockResolvedValue([view('active')])
    const mounted = await mount()

    expect(content(mounted.root)).not.toContain('DOI')
    mounted.app.unmount()
  })

  it('names the repository and the version scope of published DOIs', async () => {
    listPersistentIds.mockResolvedValue([{
      ...view('active'),
      secondary_identifiers: [{ kind: 'doi', value: '10.5281/zenodo.42', origin: 'published' }],
    }])
    const published = {
      link_id: 'l1',
      direction: 'push',
      identifier_kind: 'doi',
      endpoint: 'https://zenodo.org/api/',
      remote: { published: true, identifier: '10.5281/zenodo.42', concept_identifier: '10.5281/zenodo.41' },
    } as Api.RepositoryLink
    const mounted = await mount([published])
    const text = content(mounted.root)

    expect(text).toContain('DOI10.5281/zenodo.42Zenodo, version')
    expect(text).toContain('DOI10.5281/zenodo.41Zenodo, all versions')
    mounted.app.unmount()
  })
})
