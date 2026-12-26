import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import * as Encryption from '@/lib/bucketEncryption'
import * as PublicAccess from '@/lib/publicAccess'
import { compileClientComponent, content, mountApp, moduleDefault } from '@/test/clientRender'

const ROOT = '/r/g/g-1/data/n1'
const role = ref<unknown>(null)
const roles = ref<unknown[]>([])
const detail = ref<unknown>({})
const roleError = ref<string | null>(null)
const state = ref('ready')
const status = ref<unknown>(null)

const cells = compileClientComponent(new URL('./BucketSafetyCells.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRoute: () => ({ query: {} }) },
  '@/components/dashboard/OverviewCell.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('p', [props.label, ' ', slots.value?.(), ' ', slots.default?.()]) })),
  '@/components/ui/Skeleton.vue': moduleDefault({ render: () => 'loading' }),
  '@/composables/useBucketEncryption': { useBucketEncryption: () => ({ state, status, compression: ref(null) }) },
  '@/composables/usePublicAccess': {
    usePublicAccess: () => ({ role, roles, detail, error: roleError, root: () => ROOT, isPublic: () => Boolean((role.value as { permissions?: object } | null)?.permissions && `${ROOT}/raw/**` in (role.value as { permissions: object }).permissions) }),
  },
  '@/lib/bucketEncryption': Encryption,
  '@/lib/publicAccess': PublicAccess,
})

async function text() {
  const { root } = await mountApp(cells, { props: { bucket: 'raw', nodeId: null, groupId: 'g-1' } })
  return content(root)
}

describe('bucket access and encryption tiles', () => {
  it('names the encryption the node reports and calls everything else unknown', async () => {
    status.value = { mode: 'off', generations: [], unlock: null }
    expect(await text()).toContain('Encryption Not encrypted')
    status.value = { mode: 'vault', generations: [], unlock: { state: 'locked', lock_reason: null, deadline_ms: null } }
    expect(await text()).toContain('Encryption Locked')
    status.value = { mode: 'vault', generations: [], unlock: { state: 'unlocked', lock_reason: null, deadline_ms: null } }
    expect(await text()).toContain('Encryption Encrypted Unlocked')
    for (const value of ['missing', 'failed', 'stale', 'unresolved', 'refused']) {
      state.value = value
      expect(await text()).toContain('Encryption Unknown')
    }
    state.value = 'loading'
    expect(await text()).toContain('Encryption loading')
    state.value = 'ready'
  })

  it('says who reads the bucket beyond its group, and unknown when the roles cannot be read', async () => {
    role.value = null
    expect(await text()).toContain('Access Group only')
    role.value = { permissions: { [`${ROOT}/raw/open/**`]: 'read' } }
    expect(await text()).toContain('Access Group only 1 public rule')
    roles.value = [{ name: 'readers', public: true, permissions: { '/r/g/g-1/data/*/raw/shared/**': 'read' } }]
    expect(await text()).toContain('Access Group only 2 public rules')
    roles.value = []
    role.value = { permissions: { [`${ROOT}/raw/**`]: 'read' } }
    expect(await text()).toContain('Access Public Everyone can read')
    roleError.value = 'refused'
    expect(await text()).toContain('Access Unknown')
    roleError.value = null
  })
})
