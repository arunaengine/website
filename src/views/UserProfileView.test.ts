import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import * as RouterRuntime from 'vue-router'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp } from '@/test/clientRender'
import * as Secret from '@/lib/federation/secret'
import * as Utils from '@/lib/utils'
import type { GetUserResponse, ResolveUserResult } from '@/lib/api'

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const users = new Map<string, GetUserResponse>()
const directory = new Map<string, ResolveUserResult>()
const resolveUsers = vi.fn(async () => [])
const resolved = vi.fn(async (id: string) => users.get(id) ?? null)
// What the node's directory answers for the id of the page.
const entries = new Map<string, ResolveUserResult>()
const currentUser = ref<{ id: string } | null>({ id: 'me@R' })
const bootstrapped = ref(true)
const authToken = ref('')
const readDirectory = vi.fn(async (ids: string[]) => ids.flatMap((id) => entries.get(id) ?? []))

const UserProfileView = compileClientComponent(new URL('./UserProfileView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': RouterRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/dashboard/PageHeader.vue': moduleDefault(defineComponent((_, { slots }) => () => h('header', [slots.title?.(), slots.description?.()]))),
  '@/components/ui/PersonAvatar.vue': moduleDefault(Empty),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/Button.vue': moduleDefault(Passthrough),
  '@/components/ui/EmptyState.vue': moduleDefault(Passthrough),
  '@/components/ui/IconTile.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/groups/GroupMark.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/composables/usePageContext': { providePageContext: () => undefined },
  '@/composables/useAruna': {
    useAruna: () => ({ currentUser, bootstrapped, authToken, sessionEpoch: ref(1), apiGroups: ref([]), canInspectUsers: ref(false), resolveUsers: readDirectory }),
    colorFor: () => '',
  },
  '@/composables/useUserDirectory': {
    useUserDirectory: () => ({
      resolveUser: resolved,
      resolveUsers,
      cachedUser: (id: string) => directory.get(id) ?? null,
    }),
  },
  '@/lib/federation/secret': Secret,
  '@/lib/utils': Utils,
})

beforeEach(() => {
  vi.clearAllMocks()
  currentUser.value = { id: 'me@R' }
  bootstrapped.value = true
  authToken.value = ''
})

async function open(id: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/users/:id', name: 'user', component: Empty }],
  })
  await router.push(`/users/${id}`)
  await router.isReady()
  return mountApp(UserProfileView, { router })
}

describe('user profile', () => {
  it('names the account a merged account belongs to now', async () => {
    users.set('b1@R', { user_id: 'b1@R', name: 'Bob', subject_ids: [], attributes: { 'aruna-engine.org/merged-into': 'a1@R' } })
    directory.set('a1@R', { user_id: 'a1@R', name: 'Alice', attributes: {} })
    const { root, app } = await open('b1@R')
    await vi.waitFor(() => expect(content(root)).toContain('This account was merged into'))
    expect(resolveUsers).toHaveBeenCalledWith(['a1@R'])
    const link = element(root, (node) => node.tag === 'a' && content(node) === 'Alice')
    expect(link.props.href).toBe('/users/a1@R')
    app.unmount()
  })

  it('names the new account to a member who may not read the closed one in full', async () => {
    users.set('b2@R', { user_id: 'b2@R', name: 'Bob', subject_ids: [], attributes: {} })
    entries.set('b2@R', { user_id: 'b2@R', name: 'Alice', attributes: {}, merged_into: 'a1@R' })
    directory.set('a1@R', { user_id: 'a1@R', name: 'Alice', attributes: {} })
    const { root, app } = await open('b2@R')
    await vi.waitFor(() => expect(content(root)).toContain('This account was merged into'))
    expect(element(root, (node) => node.tag === 'a' && content(node) === 'Alice').props.href).toBe('/users/a1@R')
    app.unmount()
  })

  it('shows the own profile as others see it, without private fields', async () => {
    users.set('me@R', { user_id: 'me@R', name: 'Old name', subject_ids: ['s1'], attributes: { email: 'private@example.test', affiliation: 'Reef lab' } })
    entries.set('me@R', { user_id: 'me@R', name: 'Ada', attributes: { affiliation: 'Reef lab' } })
    const { root, app } = await open('me@R')
    await vi.waitFor(() => expect(content(root)).toContain('Reef lab'))
    expect(content(root)).toContain('Ada')
    expect(content(root)).not.toContain('private@example.test')
    expect(resolved).not.toHaveBeenCalled()
    app.unmount()
  })

  it('waits for the account before showing the own profile, so private fields never appear', async () => {
    users.set('me@R', { user_id: 'me@R', name: 'Ada', subject_ids: ['s1'], attributes: { email: 'private@example.test' } })
    entries.set('me@R', { user_id: 'me@R', name: 'Ada', attributes: { affiliation: 'Reef lab' } })
    bootstrapped.value = false
    currentUser.value = null
    const { root, app } = await open('me@R')
    for (let tick = 0; tick < 5; tick++) await flush()
    expect(content(root)).not.toContain('private@example.test')
    expect(resolved).not.toHaveBeenCalled()

    currentUser.value = { id: 'me@R' }
    bootstrapped.value = true
    await vi.waitFor(() => expect(content(root)).toContain('Reef lab'))
    expect(content(root)).not.toContain('private@example.test')
    expect(resolved).not.toHaveBeenCalled()
    app.unmount()
  })

  it('shows the own page without its private fields also when the account could not be read', async () => {
    users.set('me@R', { user_id: 'me@R', name: 'Ada', subject_ids: ['s1'], attributes: { email: 'private@example.test' } })
    entries.set('me@R', { user_id: 'me@R', name: 'Ada', attributes: { affiliation: 'Reef lab' } })
    currentUser.value = null
    authToken.value = `h.${btoa(JSON.stringify({ sub: 'me@R' }))}.s`
    const { root, app } = await open('me@R')
    await vi.waitFor(() => expect(content(root)).toContain('Reef lab'))
    expect(content(root)).not.toContain('private@example.test')
    app.unmount()
  })

  it('loads a profile without an account once the session has started', async () => {
    users.set('c1@R', { user_id: 'c1@R', name: 'Carol', subject_ids: [], attributes: {} })
    currentUser.value = null
    const { root, app } = await open('c1@R')
    await vi.waitFor(() => expect(content(root)).toContain('Carol'))
    app.unmount()
  })

  it('shows no note for an account of its own', async () => {
    users.set('c1@R', { user_id: 'c1@R', name: 'Carol', subject_ids: [], attributes: {} })
    const { root, app } = await open('c1@R')
    await vi.waitFor(() => expect(resolved).toHaveBeenCalledWith('c1@R', { force: false }))
    await flush()
    expect(content(root)).not.toContain('merged')
    expect(resolveUsers).not.toHaveBeenCalled()
    app.unmount()
  })
})
