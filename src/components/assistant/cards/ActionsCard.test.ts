import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it } from 'vitest'
import ActionsCard from './ActionsCard.vue'
import type { ActionsView } from '@/lib/assistant/types'

const page = { render: () => null }
const routes = [
  { path: '/', component: page },
  { path: '/app/notebooks/:bucketId/:key(.*)', name: 'notebook', component: page },
  { path: '/app/compute', name: 'compute', component: page },
  { path: '/app/settings', name: 'settings', component: page },
]

async function render(view: ActionsView): Promise<string> {
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push('/')
  await router.isReady()
  const app = createSSRApp({ render: () => h(ActionsCard, { view }) })
  app.use(router)
  return renderToString(app)
}

describe('ActionsCard', () => {
  it('draws each action as a link to its portal route with its params and query', async () => {
    const html = await render({
      kind: 'actions',
      title: 'Next steps',
      actions: [
        { label: 'Open the notebook', route: 'notebook', params: { bucketId: 'reads', key: 'analysis/qc.ipynb' }, hint: 'Runs on node 2' },
        { label: 'Open the Monitor', route: 'compute', query: { tab: 'monitor' } },
        { label: 'Manage secrets', route: 'settings', query: { tab: 'keys' } },
      ],
    })
    expect(html).toContain('href="/app/notebooks/reads/analysis%2Fqc.ipynb"')
    expect(html).toContain('href="/app/compute?tab=monitor"')
    expect(html).toContain('href="/app/settings?tab=keys"')
    expect(html).toContain('Runs on node 2')
  })

  it('drops a stored action that leaves the allow-list, and draws nothing when none is left', async () => {
    const unsafe = [
      { label: 'Evil', route: 'javascript:alert(1)' },
      { label: 'Away', route: 'https://example.org' },
      { label: 'Odd tab', route: 'compute', query: { tab: 'javascript:alert(1)' } },
    ]
    const html = await render({ kind: 'actions', title: 'Next steps', actions: [...unsafe, { label: 'Open the Desk', route: 'compute', query: { tab: 'desk' } }] as ActionsView['actions'] })
    expect(html.match(/data-action(?!s)/g)).toHaveLength(1)
    expect(html).not.toContain('javascript')
    expect(html).not.toContain('example.org')
    expect(await render({ kind: 'actions', title: 'Next steps', actions: unsafe as ActionsView['actions'] })).not.toContain('data-actions-card')
  })
})
