import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useComputeDataView } from './useComputeDataView'

describe('blocked browser storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('keeps useTheme working in dark mode when localStorage throws', async () => {
    vi.resetModules()
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      get localStorage() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })

    const { useTheme } = await import('./useTheme')
    const theme = useTheme()
    expect(theme.mode.value).toBe('dark')
    theme.setTheme('light')
    await nextTick()
    expect(theme.mode.value).toBe('light')
  })

  it('keeps useComputeDataView working in memory when localStorage throws', async () => {
    vi.stubGlobal('localStorage', {
      getItem() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
      setItem() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })

    const view = useComputeDataView()
    expect(view.value).toBe('tree')
    view.value = 'table'
    await nextTick()
    expect(view.value).toBe('table')
  })
})
