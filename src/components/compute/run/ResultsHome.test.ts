import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { folderName, resultFolders } from '@/lib/deviceApi'
import { button, click, compileClientComponent, moduleDefault, mountApp } from '@/test/clientRender'

const rememberResults = vi.fn()
const folder = { folder_id: 'f1', root: '/home/me/results', group_id: 'g1', mode: 'two_way', state: 'active', remote: { node_id: 'node-1', bucket: 'results', prefix: 'runs/' } }

const ResultsHome = compileClientComponent(new URL('./ResultsHome.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/composables/useCustomRun': { injectCustomRun: () => ({ groupId: ref('g1'), runTarget: { local: ref(false) }, rememberResults }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'node-1' }) },
  '@/composables/useSyncedFolders': { useSyncedFolders: () => ({ folders: ref([folder]), ensureLoaded: async () => {} }) },
  '@/lib/deviceApi': { folderName, resultFolders },
  '@/lib/desktop': { isDesktop: () => true },
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
})

it('sends the results to the node of the linked folder, whichever node was chosen before', async () => {
  const chosen = vi.fn()
  const { root, app } = await mountApp(ResultsHome, { props: { onChoose: chosen } })
  await click(button(root, 'results'))

  expect(rememberResults).toHaveBeenCalledWith({ bucket: 'results', nodeId: 'node-1', groupId: 'g1' })
  expect(chosen).toHaveBeenCalledWith('results', 'runs/')
  app.unmount()
})
