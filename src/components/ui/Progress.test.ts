import * as VueRuntime from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, element, mountApp } from '@/test/clientRender'
import * as Utils from '@/lib/utils'

const Progress = compileClientComponent(new URL('./Progress.vue', import.meta.url), { vue: VueRuntime, '@/lib/utils': Utils })

async function bar(props: Record<string, number>) {
  const { root } = await mountApp(Progress, { props })
  return String(element(root, (node) => String(node.props.class ?? '').includes('transition-[width]')).props.class)
}

describe('progress bar', () => {
  it('stays in the site colors when work completes', async () => {
    expect(await bar({ value: 100 })).toContain('bg-aruna-gradient')
  })

  it('warns only where a meter names its limits', async () => {
    expect(await bar({ value: 80, warn: 75, critical: 90 })).toContain('bg-status-warn')
    expect(await bar({ value: 95, warn: 75, critical: 90 })).toContain('bg-status-failed')
  })
})
