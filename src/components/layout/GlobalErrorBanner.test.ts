import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, moduleDefault, mountApp } from '@/test/clientRender'

const error = ref<string | null>(null)
const authError = ref<string | null>(null)
const errors = ref<Array<{ id: string; message: string }>>([])
const refresh = vi.fn()
const requestSignIn = vi.fn()
const dismissGlobalError = vi.fn()

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})

const GlobalErrorBanner = compileClientComponent(new URL('./GlobalErrorBanner.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRoute: () => ({ fullPath: '/app' }) },
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/composables/useAruna': { useAruna: () => ({ error, authError, refresh }) },
  '@/composables/useAuth': { useAuth: () => ({ requestSignIn }) },
  '@/composables/useGlobalErrors': { useGlobalErrors: () => ({ errors, dismissGlobalError }) },
})

beforeEach(() => {
  error.value = null
  authError.value = null
  errors.value = []
  refresh.mockClear()
  requestSignIn.mockClear()
})

describe('GlobalErrorBanner', () => {
  it('offers Retry instead of claiming the session is invalid when the account read failed', async () => {
    authError.value = 'Request timed out.'
    const mounted = await mountApp(GlobalErrorBanner)
    const text = content(mounted.root)

    expect(text).not.toContain('no longer valid')
    expect(text).toContain('Your account could not be read: Request timed out.')
    await click(button(mounted.root, 'Retry'))
    expect(refresh).toHaveBeenCalledOnce()
    expect(requestSignIn).not.toHaveBeenCalled()
    mounted.app.unmount()
  })
})
