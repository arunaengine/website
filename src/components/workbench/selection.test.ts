import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileRef } from './types'

const sessionEpoch = ref(1)
const activeGroupId = ref('plant')
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch }) }))
vi.mock('@/composables/useGroupSelection', () => ({ activeGroupId }))

const { useDeskSelection } = await import('./selection')

const reads: FileRef = { nodeId: 'node-2', bucket: 'reads', key: 'run-1/' }
const sheet: FileRef = { nodeId: 'node-2', bucket: 'reads', key: 'samples.tsv' }

beforeEach(() => {
  sessionEpoch.value = 1
  activeGroupId.value = 'plant'
  useDeskSelection().clear()
})

describe('desk selection', () => {
  it('shares one selection between windows', () => {
    useDeskSelection().set([reads, sheet])

    expect(useDeskSelection().files.value).toEqual([reads, sheet])
  })

  it('keeps a copy of the list it was given', () => {
    const picked = [reads]
    useDeskSelection().set(picked)
    picked.push(sheet)

    expect(useDeskSelection().files.value).toEqual([reads])
  })

  it('drops the selection after a session change', () => {
    const selection = useDeskSelection()
    selection.set([reads])
    sessionEpoch.value = 2

    expect(selection.files.value).toEqual([])
  })

  it('drops the selection when the top bar switches group', () => {
    const selection = useDeskSelection()
    selection.set([reads])
    activeGroupId.value = 'soil'

    expect(selection.files.value).toEqual([])
    activeGroupId.value = 'plant'
    expect(selection.files.value).toEqual([])
  })
})
