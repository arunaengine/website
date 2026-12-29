import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import * as QuickRuntimes from '@/lib/quickRuntimes'
import * as SavedRuns from '@/lib/savedRuns'
import type { TesTask } from '@/lib/tes'
import { button, click, compileClientComponent, content, moduleDefault, mountApp } from '@/test/clientRender'

const save = vi.fn((_run: SavedRuns.SavedRun) => true)
const Plain = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const SaveRunDialog = compileClientComponent(new URL('./SaveRunDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Plain }),
  ...Object.fromEntries(['Dialog', 'DialogContent', 'DialogDescription', 'DialogFooter', 'DialogHeader', 'DialogTitle', 'Input'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Plain)])),
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/composables/useSavedRuns': { useSavedRuns: () => ({ save, failure: ref(null) }) },
  '@/lib/quickRuntimes': QuickRuntimes,
  '@/lib/savedRuns': SavedRuns,
})

it('asks each time for data only, not for the script, and keeps the nodes', async () => {
  const task: TesTask = {
    name: 'Count',
    executors: [{ image: 'deno', command: ['deno', 'run', '-A', '--config=/work/deno.json', '/work/script.ts'] }],
    inputs: ['script.ts', 'deno.json', 'reads.fq'].map((name) => ({ name, path: `/work/${name}`, url: `s3://lab/${name}` })),
  }
  const nodes = new Map([['/work/reads.fq', 'node-b']])
  const { root, app } = await mountApp(SaveRunDialog, { props: { open: true, task, nodes } })

  expect(content(root)).toContain('/work/reads.fq')
  expect(content(root)).not.toContain('script.ts')
  expect(content(root)).not.toContain('deno.json')
  await click(button(root, 'Save'))
  expect(save.mock.calls[0]![0]).toMatchObject({ name: 'Count', nodes: { '/work/reads.fq': 'node-b' } })
  app.unmount()
})
