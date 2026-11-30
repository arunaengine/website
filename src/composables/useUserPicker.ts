// People for an access picker: a user search paged by the node's cursor. People the picker
// cannot add are left out of each page, and the next page stays reachable while the node names one.
import { useDebounceFn } from '@vueuse/core'
import { useRemotePicker } from '@/composables/usePicker'
import type { UserSearchHit, UserSearchResponse } from '@/lib/api'

type Search = (query: string, limit?: number, startAfter?: string) => Promise<UserSearchResponse>

/** `search` is the shared user search of the session, such as `useAruna().searchUsers`. */
export function useUserPicker(search: Search, excluded: () => ReadonlySet<string>, scope?: () => unknown) {
  const picker = useRemotePicker<UserSearchHit>({
    fetchPage: async (query, cursor) => {
      const answer = await search(query, 20, cursor ?? undefined)
      return { items: answer.users, next: answer.next_start_after ?? null }
    },
    key: (hit) => hit.user_id,
    exclude: (hit) => excluded().has(hit.user_id),
    minLength: 2,
    scope,
  })
  const debounced = useDebounceFn((text: string) => picker.search(text), 250)
  return {
    ...picker,
    /** Searches after a short pause; a query of fewer than two characters clears at once. */
    search: (text: string) => {
      if (text.trim().length < 2) return void picker.search(text)
      picker.query.value = text
      picker.state.value = 'loading'
      void debounced(text)
    },
  }
}
