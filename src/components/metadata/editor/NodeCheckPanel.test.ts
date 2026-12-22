import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  moduleDefault,
  mountApp,
} from '@/test/clientRender'
import * as Issues from '@/lib/crate/issues'
import * as Editor from '@/lib/crate/editor'
import type { ProfileValidationPreviewResponse } from '@/lib/api'

const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const EmptyStub = defineComponent(() => () => null)

const NodeCheckPanel = compileClientComponent(new URL('./NodeCheckPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Spinner.vue': moduleDefault(EmptyStub),
  '@/lib/crate/issues': Issues,
  '@/lib/crate/editor': Editor,
})

function draft() {
  const base = Editor.newDraft()
  return Editor.updateValue(base, './', 'name', 0, 'Example dataset')
}

function verdict(overrides: Partial<ProfileValidationPreviewResponse> = {}): ProfileValidationPreviewResponse {
  return {
    accepted: true,
    state: 'valid',
    evaluator: 'craqle',
    findings: [],
    completeness: 'complete',
    structural_violations: [],
    ...overrides,
  }
}

function mount(props: Record<string, unknown>) {
  return mountApp(NodeCheckPanel, {
    props: { draft: draft(), rocrate: { '@graph': [] }, ...props },
  })
}

describe('NodeCheckPanel', () => {
  it('says the verdict in a word in the bar, without a button', async () => {
    const word = async (props: Record<string, unknown>) => {
      const mounted = await mount({ brief: true, ...props })
      expect(() => button(mounted.root, 'Recheck')).toThrow()
      const text = content(mounted.root).trim()
      mounted.app.unmount()
      return text
    }
    expect(await word({})).toBe('Not checked')
    expect(await word({ blocked: true })).toBe('')
    expect(await word({ previewResult: verdict({ profile_iri: 'https://example.test/profile' }), profileName: 'Genomics profile' })).toBe('Valid for Genomics profile')
    expect(await word({ previewError: 'Validator unavailable.' })).toContain('Not validated')
    expect(await word({ previewResult: verdict({ accepted: false, state: 'invalid' }) })).toContain('1 problem')
    expect(await word({ profileName: 'Process Run Crate', previewResult: verdict({ state: 'not_profiled' }) })).toContain('Structure only')
  })

  it('waits for an explicit run before it says anything', async () => {
    const mounted = await mount({})

    expect(content(mounted.root)).toContain('Not checked')
    expect(button(mounted.root, 'Validate')).toBeDefined()
    mounted.app.unmount()
  })

  it('reports an accepted draft without a profile', async () => {
    const mounted = await mount({ previewResult: verdict() })

    expect(content(mounted.root)).toContain('Structure valid')
    expect(content(mounted.root)).not.toContain('would reject')
    mounted.app.unmount()
  })

  it('names the profile a draft validated against', async () => {
    const mounted = await mount({
      previewResult: verdict({ profile_iri: 'https://example.test/profile' }),
      profileName: 'Genomics profile',
    })

    expect(content(mounted.root)).toContain('Valid for Genomics profile')
    mounted.app.unmount()
  })

  it('says a profile the node does not know was not evaluated', async () => {
    // Until the node learns the bundled profiles, only the structure was checked.
    const mounted = await mount({
      previewResult: verdict({ state: 'not_profiled' }),
      profileName: 'Process Run Crate',
    })
    const text = content(mounted.root)

    expect(text).toContain('Structure checked only. Process Run Crate unchecked.')
    expect(text).not.toContain('Valid for')
    mounted.app.unmount()
  })

  it('counts what the node would reject, without its advice', async () => {
    const violation = (message: string) => ({ code: 'missing', message, entity_id: './', pointer: null })
    const advice = { code: 'advice', severity: 'warning' as const, rule: 'sh:minCount', message: 'An affiliation is recommended.', focus_node: './', completeness: 'complete' as const }
    const mounted = await mount({
      previewResult: verdict({ accepted: false, state: 'invalid', structural_violations: [violation('A required value is missing.'), violation('A license is missing.')], findings: [advice] }),
    })
    expect(content(mounted.root)).toContain('The node would reject this dataset: 2 problems')
    mounted.app.unmount()

    // A refusal without a finding of its own is still a problem.
    const bare = await mount({ previewResult: verdict({ accepted: false, state: 'invalid' }) })
    expect(content(bare.root)).toContain('1 problem')
    bare.app.unmount()
  })

  it('explains a run that could not happen', async () => {
    const mounted = await mount({ previewUnavailable: true })

    expect(content(mounted.root)).toContain('Could not validate: Draft validation unavailable here')
    expect(() => button(mounted.root, 'Validate')).toThrow()
    mounted.app.unmount()
  })

  it('says it is waiting for the node while a check is retried', async () => {
    const mounted = await mount({ previewRunning: true, previewWaiting: true })

    expect(content(mounted.root)).toContain('Awaiting validation')
    expect(content(mounted.root)).not.toContain('Validating…')
    expect(content(mounted.root)).not.toContain('Could not validate')
    expect(button(mounted.root, 'Recheck').props.disabled).toBe(false)
    mounted.app.unmount()
  })

  it('offers a retry once the check has failed', async () => {
    const retry = vi.fn()
    const mounted = await mount({ previewError: 'Validator unavailable.', onPreview: retry })

    expect(content(mounted.root)).toContain('Could not validate: Validator unavailable.')
    await click(button(mounted.root, 'Recheck'))
    expect(retry).toHaveBeenCalledTimes(1)
    mounted.app.unmount()
  })

  it('shows only the run in progress while validating', async () => {
    const mounted = await mount({ previewRunning: true, previewResult: verdict({ accepted: false, state: 'invalid' }) })

    expect(content(mounted.root)).toContain('Validating')
    expect(content(mounted.root)).not.toContain('would reject')
    mounted.app.unmount()
  })

  it('says the profile rules are still being fetched', async () => {
    const mounted = await mount({ profileLoading: true })

    expect(content(mounted.root)).toContain('Loading rules')
    mounted.app.unmount()
  })

  it('offers a retry when the profile rules failed to load', async () => {
    const retry = vi.fn()
    const mounted = await mount({ profileError: 'Profile rules unavailable', onRetryProfile: retry })

    expect(content(mounted.root)).toContain('Profile rules unavailable')
    await click(button(mounted.root, 'Try again'))

    expect(retry).toHaveBeenCalledTimes(1)
    mounted.app.unmount()
  })
})
