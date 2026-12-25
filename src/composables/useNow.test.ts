import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { content, mountApp } from '@/test/clientRender'
import { useNow } from './useNow'

const Reader = defineComponent({
  props: { intervalMs: { type: Number, default: 1_000 } },
  setup(props) {
    const now = useNow(props.intervalMs)
    return () => h('span', String(now.value))
  },
})

describe('useNow', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('ticks while a reader is mounted and stops after', async () => {
    const mounted = await mountApp(Reader)
    const first = Number(content(mounted.root))
    await vi.advanceTimersByTimeAsync(2_500)
    expect(Number(content(mounted.root))).toBeGreaterThan(first)
    mounted.app.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('speeds up the clock when a faster reader mounts alongside a slower one', async () => {
    const slow = await mountApp(Reader, { props: { intervalMs: 60_000 } })
    const fast = await mountApp(Reader, { props: { intervalMs: 1_000 } })
    const first = Number(content(fast.root))
    await vi.advanceTimersByTimeAsync(2_500)
    expect(Number(content(fast.root))).toBeGreaterThan(first)
    fast.app.unmount()
    slow.app.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
