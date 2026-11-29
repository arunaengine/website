import { nextTick, ref, type Ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/aruna/state', async () => {
  const { ref: makeRef } = await import('vue')
  return { nodeClientReady: async () => ({ baseUrl: 'https://node.test/api/v1' }), sessionEpoch: makeRef(1) }
})
vi.mock('@/composables/useUserDirectory', () => ({ useUserDirectory: () => ({ resolveUsers: async () => [], cachedUser: () => null }) }))

const { useLoaded } = await import('./usePlugins')
const { sessionEpoch } = (await import('@/composables/aruna/state')) as unknown as { sessionEpoch: Ref<number> }

function later<T>() {
  let settle!: (value: T) => void
  let fail!: (cause: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    settle = resolve
    fail = reject
  })
  return { promise, settle, fail }
}

const settled = async () => {
  for (let index = 0; index < 6; index++) await nextTick()
}

describe('reads of the plugin screens', () => {
  it('keeps the answer of the newest request for the group asked last', async () => {
    const group = ref('A')
    const answers = new Map<string, ReturnType<typeof later<string>>>()
    const loaded = useLoaded(() => [group.value], ([key]) => {
      const pending = later<string>()
      answers.set(key, pending)
      return pending.promise
    })
    await settled()
    group.value = 'B'
    await settled()
    answers.get('B')!.settle('installs of B')
    await settled()
    answers.get('A')!.settle('installs of A')
    await settled()
    expect(loaded.value.value).toBe('installs of B')
    expect(loaded.state.value).toBe('ready')
  })

  it('drops an answer that arrives after the session changed', async () => {
    const asked: Array<ReturnType<typeof later<string>>> = []
    const loaded = useLoaded(() => ['A'], () => {
      asked.push(later<string>())
      return asked[asked.length - 1]!.promise
    })
    await settled()
    sessionEpoch.value++
    await settled()
    asked[0]!.settle('answer for the old session')
    await settled()
    expect(loaded.value.value).toBeNull()
    asked[1]!.settle('answer for this session')
    await settled()
    expect(loaded.value.value).toBe('answer for this session')
  })

  it('leaves a failed read unknown, never empty', async () => {
    const loaded = useLoaded(() => ['A'], async () => {
      throw new TypeError('Failed to fetch')
    })
    await settled()
    expect(loaded.state.value).toBe('error')
    expect(loaded.value.value).toBeNull()
    expect(loaded.error.value).toBe('The node did not answer.')
  })
})
