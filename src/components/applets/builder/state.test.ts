import { nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const session = vi.hoisted(() => ({ apiBaseUrl: { value: 'https://a.test/api/v1' }, user: { value: 'lena' } }))
vi.mock('@/composables/aruna/state', async () => {
  const { ref: vueRef, computed } = await import('vue')
  const apiBaseUrl = vueRef(session.apiBaseUrl.value)
  const user = vueRef(session.user.value)
  session.apiBaseUrl = apiBaseUrl
  session.user = user
  return { apiBaseUrl, sessionEpoch: vueRef(1), userInfo: computed(() => ({ user: { user_id: user.value } })) }
})
vi.mock('@/composables/useS3', () => ({ useS3: () => ({}) }))

const { draftKey, useBuilder } = await import('./state')

const storage = new Map<string, string>()

beforeEach(() => {
  storage.clear()
  session.apiBaseUrl.value = 'https://a.test/api/v1'
  session.user.value = 'lena'
  vi.stubGlobal('window', {
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    },
  })
})

const named = (key: string) => JSON.parse(storage.get(key) ?? '{}').name

describe('the applet draft of a group', () => {
  it('keeps each group draft under its own key when the group changes right after an edit', async () => {
    storage.set(draftKey('g2'), JSON.stringify({ name: 'Second' }))
    const group = ref('g1')
    const builder = useBuilder(group)

    builder.draft.name = 'First'
    group.value = 'g2'
    await nextTick()

    expect(builder.draft.name).toBe('Second')
    expect(named(draftKey('g1'))).toBe('First')
    expect(named(draftKey('g2'))).toBe('Second')
  })

  it('names the API base and the account in the key, so another account starts blank', async () => {
    const group = ref('g1')
    const builder = useBuilder(group)
    builder.draft.name = 'Lena draft'
    await nextTick()

    session.user.value = 'jonas'
    await nextTick()
    expect(builder.draft.name).toBe('')
    session.apiBaseUrl.value = 'https://b.test/api/v1'
    await nextTick()
    expect(builder.draft.name).toBe('')
    expect(draftKey('g1')).toBe('aruna.appletBuilder.https://b.test/api/v1|jonas|g1')
    session.apiBaseUrl.value = 'https://a.test/api/v1'
    session.user.value = 'lena'
    await nextTick()
    expect(builder.draft.name).toBe('Lena draft')
  })

  it('writes a make that started in another group to that group and discards only that draft', async () => {
    const group = ref('g1')
    const builder = useBuilder(group)
    builder.draft.name = 'Made in g1'
    const owner = builder.ownerKey()
    group.value = 'g2'
    builder.draft.name = 'Open in g2'
    await nextTick()

    builder.updateFor(owner, (value) => (value.made = { ...value.made, dataset: 'doc-1' }))
    expect(JSON.parse(storage.get(owner)!).made.dataset).toBe('doc-1')
    expect(builder.draft.made.dataset).not.toBe('doc-1')

    builder.discard(owner)
    expect(storage.has(owner)).toBe(false)
    expect(builder.draft.name).toBe('Open in g2')
  })

  it('keeps the latest files on reload when undo history fills sessionStorage', async () => {
    const limit = 2_000
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (value.length > limit) throw new Error('QuotaExceededError')
          storage.set(key, value)
        },
        removeItem: (key: string) => void storage.delete(key),
      },
    })
    const group = ref('g1')
    const builder = useBuilder(group)

    for (const mark of ['a', 'b', 'c', 'd', 'e', 'f']) {
      builder.apply({ files: { 'index.html': mark.repeat(400) } }, 'assistant')
      await nextTick()
    }

    expect(useBuilder(group).draft.files?.['index.html']).toBe('f'.repeat(400))

    // Without room for the draft alone the last stored one stays.
    builder.apply({ files: { 'index.html': 'g'.repeat(4_000) } }, 'assistant')
    await nextTick()
    expect(useBuilder(group).draft.files?.['index.html']).toBe('f'.repeat(400))
  })
})
