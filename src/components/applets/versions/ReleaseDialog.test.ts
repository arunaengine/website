import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import { fakeWorkspace } from '../testing'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const InputStub = defineComponent({ inheritAttrs: false, props: { modelValue: String }, setup: (props, { attrs }) => () => h('input', { ...attrs, value: props.modelValue }) })

const CLIENT = { baseUrl: 'https://node-1.example.org/api/v1', token: 't' }
const getSource = vi.fn()
const releaseVersion = vi.fn()
const nodeClientReady = vi.fn(async () => CLIENT)
let workspace = fakeWorkspace()

const Dialog = compileClientComponent(new URL('./ReleaseDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Dialog.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogClose.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/aruna/state': { nodeClientReady, sessionEpoch: ref(1) },
  '@/lib/api/client': { ApiError },
  '@/lib/api/applets': { getSource, releaseVersion },
  '@/lib/applets/source': await import('@/lib/applets/source'),
  '../workspace': { useWorkspace: () => workspace },
})

const tree = (...paths: string[]) => ({ files: paths.map((path) => ({ path })) })
const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const typeInto = async (root: HostNode, key: string, value: string) => {
  ;(marked(root, key).props['onUpdate:modelValue'] as (text: string) => void)(value)
  await flush()
}
const release = async (root: HostNode) => {
  await (marked(root, 'data-release-send').props.onClick as () => Promise<void>)()
  await flush()
}

async function shown() {
  const state = reactive({ open: false })
  const closed: boolean[] = []
  const host = defineComponent(() => () => h(Dialog, { open: state.open, 'onUpdate:open': (value: boolean) => closed.push(value) }))
  const mounted = await mountApp(host)
  state.open = true
  for (let index = 0; index < 3; index++) await flush()
  return { ...mounted, closed }
}

beforeEach(() => {
  workspace = fakeWorkspace()
  getSource.mockReset()
  releaseVersion.mockReset().mockResolvedValue({ version: 2 })
})

describe('the release of static files', () => {
  it('proposes the applet folder of main and releases it from the host node', async () => {
    getSource.mockResolvedValue(tree('applet/index.html', 'applet/app.js', 'ro-crate-metadata.json'))
    const { root, app, closed } = await shown()
    expect(marked(root, 'data-release-revision').props.value).toBe('main')
    expect(marked(root, 'data-release-folder').props.value).toBe('applet')
    expect(nodeClientReady).toHaveBeenCalledWith('node-1', 1)

    getSource.mockResolvedValue(tree('index.html', 'app.js'))
    await typeInto(root, 'data-release-revision', ' v1.2 ')
    await release(root)
    expect(getSource).toHaveBeenLastCalledWith('01KAPPLET0000000000000001', { revision: 'v1.2', root: 'applet' }, CLIENT)
    // The release goes through the workspace change, with the client of the record it holds.
    expect(releaseVersion).toHaveBeenCalledWith('01KAPPLET0000000000000001', { revision: 'v1.2', root: 'applet' }, { baseUrl: 'https://node.example.org/api/v1', token: 't' })
    expect(workspace.calls).toEqual(['release'])
    expect(closed).toEqual([false])
    app.unmount()
  })

  it('refuses a folder that would serve the dataset metadata and names the folder to use', async () => {
    getSource.mockResolvedValue(tree('applet/index.html', 'ro-crate-metadata.json'))
    const { root, app, closed } = await shown()
    await typeInto(root, 'data-release-folder', '/')
    await release(root)
    expect(content(marked(root, 'data-release-error'))).toBe("A version made from this folder would serve the Dataset's metadata files, so it is not released. Choose the folder applet instead.")
    expect(releaseVersion).not.toHaveBeenCalled()
    expect(closed).toEqual([])
    app.unmount()
  })

  it('says a folder or revision that is not in the source and releases nothing', async () => {
    getSource.mockResolvedValueOnce(tree('index.html')).mockRejectedValueOnce(new ApiError(404, 'no such revision'))
    const { root, app } = await shown()
    expect(marked(root, 'data-release-folder').props.value).toBe('')
    await typeInto(root, 'data-release-revision', 'gone')
    await release(root)
    expect(content(marked(root, 'data-release-error'))).toBe('That folder or revision is not in the source.')
    expect(releaseVersion).not.toHaveBeenCalled()
    app.unmount()
  })

  it('releases nothing while the files cannot be read', async () => {
    getSource.mockRejectedValue(new Error('offline'))
    const { root, app } = await shown()
    await release(root)
    expect(content(marked(root, 'data-release-error'))).toBe('The files of this folder could not be read, so nothing was released. Try again in a moment.')
    expect(releaseVersion).not.toHaveBeenCalled()
    app.unmount()
  })

  it('keeps the dialog open with the reason when the node refuses the release', async () => {
    getSource.mockResolvedValue(tree('index.html'))
    workspace.failNext.value = 'Only a group member who writes may release.'
    const { root, app, closed } = await shown()
    await release(root)
    expect(content(marked(root, 'data-release-error'))).toBe('Only a group member who writes may release.')
    expect(closed).toEqual([])
    expect(nodes(root).some((node) => node.props['data-release-error'] !== undefined)).toBe(true)
    app.unmount()
  })
})
