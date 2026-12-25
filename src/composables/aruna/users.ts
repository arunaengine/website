import {
  type CreateS3CredentialsRequest,
  type CreateS3CredentialsResponse,
  type GetUserResponse,
  type ListUsersResponse,
  type ResolveUserResult,
  type UserInfoResponse,
  type UserSearchHit,
  type UserSearchResponse,
} from '@/lib/api'
import { loadAuthenticated } from './identity'
import { assertCurrentSession, request, saving, sessionEpoch, userInfo } from './state'

// Favourites live in the user attribute ui.favourite_metadata_ids as a
// comma-separated id list (see backend user_preferences_from_attributes).
async function setFavourite(documentId: string, add: boolean, epoch: number): Promise<void> {
  const fresh = await request<UserInfoResponse>('/access/users/me')
  assertCurrentSession(epoch)
  const current = fresh.preferences?.favourite_metadata_ids ?? []
  const next = add
    ? (current.includes(documentId) ? current : [...current, documentId])
    : current.filter((id) => id !== documentId)
  const body = next.length
    ? { set_attributes: { 'ui.favourite_metadata_ids': next.join(',') } }
    : { remove_attributes: ['ui.favourite_metadata_ids'] }
  const updated = await request<UserInfoResponse>('/access/users/me', {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
  assertCurrentSession(epoch)
  userInfo.value = updated // PATCH returns the full GetUserInfoResponse
}

// Serialize toggles: every call PATCHes the whole comma-joined attribute from
// the id list at run time, so concurrent toggles across documents would race
// (last write wins, silently reverting the other). Chaining forces each toggle
// to observe the prior one's committed userInfo. Per-call errors still
// propagate to the caller; the queue absorbs them so one failure can't wedge
// the chain. A toggle queued before the session changed ends with an AbortError.
let favouriteQueue: Promise<unknown> = Promise.resolve()
export async function toggleFavourite(documentId: string): Promise<void> {
  const epoch = sessionEpoch.value
  // What the click means is fixed by the star it was made on, not by what the queue brings.
  const add = !(userInfo.value?.preferences.favourite_metadata_ids ?? []).includes(documentId)
  const run = favouriteQueue.then(() => {
    assertCurrentSession(epoch)
    return setFavourite(documentId, add, epoch)
  })
  favouriteQueue = run.catch(() => undefined)
  return run
}

export async function updateUserProfile(input: {
  name?: string
  set_attributes?: Record<string, string>
  remove_attributes?: string[]
}) {
  saving.value = true
  try {
    await request<UserInfoResponse>('/access/users/me', {
      method: 'PATCH',
      body: JSON.stringify(input),
    })
    await loadAuthenticated()
  } finally {
    saving.value = false
  }
}

export async function createS3Credentials(input: CreateS3CredentialsRequest): Promise<CreateS3CredentialsResponse> {
  saving.value = true
  try {
    const created = await request<CreateS3CredentialsResponse>('/access/credentials', {
      method: 'POST',
      body: JSON.stringify(input),
    })
    await loadAuthenticated().catch(() => undefined)
    return created
  } finally {
    saving.value = false
  }
}

export async function revokeS3Credential(accessKeyId: string): Promise<void> {
  saving.value = true
  try {
    await request<void>(`/access/credentials/${encodeURIComponent(accessKeyId)}`, { method: 'DELETE' })
    await loadAuthenticated().catch(() => undefined)
  } finally {
    saving.value = false
  }
}

export async function searchUsers(q: string, limit = 20, startAfter?: string): Promise<UserSearchResponse> {
  return request<UserSearchResponse>('/access/users/search', { query: { q, limit, start_after: startAfter } })
}

/** Every page of a user search; a cursor the node answers twice ends it with an error. */
export async function searchAllUsers(q: string, current: () => boolean = () => true): Promise<UserSearchHit[]> {
  const found = new Map<string, UserSearchHit>()
  let after: string | undefined
  do {
    const page = await searchUsers(q, 50, after)
    if (!current()) return [...found.values()]
    for (const hit of page.users) found.set(hit.user_id, hit)
    const next = page.next_start_after ?? undefined
    if (next && next === after) throw new Error('The node answered the same page of people twice.')
    after = next
  } while (after)
  return [...found.values()]
}

export async function getUser(userId: string): Promise<GetUserResponse> {
  return request<GetUserResponse>(`/access/users/${encodeURIComponent(userId)}`)
}

/** `query` keeps users whose name, id or any attribute value contains it, private ones included. */
export async function listUsers(opts: { limit?: number; startAfter?: string; query?: string } = {}): Promise<ListUsersResponse> {
  return request<ListUsersResponse>('/access/users', {
    query: { limit: opts.limit, start_after: opts.startAfter, q: opts.query },
  })
}

export async function resolveUsers(userIds: string[]): Promise<ResolveUserResult[]> {
  return request<ResolveUserResult[]>('/access/users/resolve', {
    method: 'POST',
    body: JSON.stringify({ user_ids: userIds }),
  })
}
