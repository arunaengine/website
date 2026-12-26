import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as PublicAccessLib from '@/lib/publicAccess'
import * as Utils from '@/lib/utils'
import { button, click, compileClientComponent, content, flush, mountApp, moduleDefault, nodes } from '@/test/clientRender'

const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })

const ROOT = '/realm-1/g/g-1/data/node-1'
const publicRole = ref<{ role_id: string; name: string; permissions: Record<string, string>; public: boolean } | null>(null)
const otherRoles = ref<Array<{ role_id: string; name: string; permissions: Record<string, string>; public: boolean }>>([])
const revokeRule = vi.fn().mockResolvedValue(undefined)

const tab = compileClientComponent(new URL('./BucketAccessTab.vue', import.meta.url), {
  '@/components/storage/SettingRow.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', [props.label, slots.hint?.(), slots.default?.(), slots.action?.()]) })),
  'vue-router': { RouterLink: defineComponent({ props: { to: Object }, setup: (props, { slots }) => () => h('a', { to: props.to }, slots.default?.()) }) },
  '@/components/groups/GroupMark.vue': moduleDefault({ render: () => null }),
  '@/components/ui/ListPager.vue': moduleDefault({ render: () => null }),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h2', props.title), slots.actions?.()]) })),
  '@/composables/usePagedList': await import('@/composables/usePagedList'),
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/data/PublicAccessDialog.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/DocsLink.vue': moduleDefault(Slotted('a')),
  '@/components/ui/Skeleton.vue': moduleDefault(Slotted('div')),
  '@/composables/usePublicAccess': {
    usePublicAccess: () => ({
      role: publicRole,
      roles: VueRuntime.computed(() => [...(publicRole.value ? [publicRole.value] : []), ...otherRoles.value]),
      detail: ref({ group_id: 'g-1', roles: [{ role_id: 'r1', assigned_users: ['u1', 'u2'] }, { role_id: 'r2', assigned_users: ['u2'] }, { role_id: 'R1', assigned_users: ['R1@realm'] }] }),
      groupName: ref('Reef survey'),
      loading: ref(false),
      error: ref(null),
      canManage: ref(true),
      root: () => ROOT,
      revokeRule,
    }),
  },
  '@/composables/aruna/groups': await import('@/composables/aruna/groups'),
  '@/lib/publicAccess': PublicAccessLib,
  '@/lib/utils': Utils,
})

async function mountTab() {
  const { root } = await mountApp(tab, { props: { bucket: 'reef-survey', groupId: 'g-1', nodeId: null } })
  await flush()
  return root
}

describe('bucket public access', () => {
  it('says nothing is public without a rule', async () => {
    publicRole.value = null
    const root = await mountTab()

    // Two people, one of them with two roles.
    expect(content(root)).toContain('Reef surveyBy role2 members')
    expect(content(root)).toContain('EveryoneNo access')
  })

  it('names a public role with another name instead of saying nobody has access', async () => {
    otherRoles.value = [{ role_id: 'r-9', name: 'readers', permissions: { [`${ROOT}/reef-survey/**`]: 'read' }, public: true }]
    try {
      const root = await mountTab()
      expect(content(root)).toContain('1 public rule, readable without signing in')
      expect(content(root)).toContain('Everyone can read the whole bucket reef-survey through the group role readers')
      expect(nodes(root).some((node) => node.tag === 'button' && content(node).trim() === 'Remove')).toBe(false)
    } finally {
      otherRoles.value = []
    }
  })

  it('lists the bucket rules and removes one', async () => {
    publicRole.value = {
      role_id: 'r-public',
      name: 'public',
      permissions: {
        [`${ROOT}/reef-survey/raw/**`]: 'read',
        [`${ROOT}/reef-survey/notes.md`]: 'read',
        [`${ROOT}/other/**`]: 'read',
      },
      public: true,
    }
    try {
      const root = await mountTab()

      expect(content(root)).toContain('Everyone can read the file notes.md')
      expect(content(root)).toContain('Everyone can read the folder raw/')
      expect(content(root)).not.toContain('other')

      const removes = nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Remove')
      expect(removes).toHaveLength(2)
      await click(removes[1]!)

      expect(revokeRule).toHaveBeenCalledWith(`${ROOT}/reef-survey/raw/**`)
      expect(button(root, 'Make bucket public')).toBeTruthy()
    } finally {
      publicRole.value = null
    }
  })
})
