// The drafts of the open applet from its host node, the builder jobs of the builds that still run,
// followed until each ended, and the changes of a draft. Answers stay bound to the session, the
// applet and the read; every change goes to the host node once and the list is read again after it.
import { onScopeDispose, ref, shallowRef } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { ApiError } from '@/lib/api/client'
import { appletRefusal, captureDraft, deleteDraft, keepDraft, listDrafts, startBuild, type AppletDraft, type AppletDrafts, type ReleaseRequest } from '@/lib/api/applets'
import { failureText, type JobStand } from '@/lib/applets/drafts'
import { refusalText } from '@/lib/applets/refusals'
import { getJob, isTerminalJobState } from '@/lib/jobs'
import { formatDateTime } from '@/lib/utils'
import type { ChangeResult } from '../hosted'
import type { Workspace } from '../workspace'

/** How often a running builder job is asked again. */
export const FOLLOW_MS = 5_000

export interface Timer {
  set: (run: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

const browserTimer: Timer = { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) }

export function useDrafts(workspace: Workspace, timer: Timer = browserTimer) {
  const drafts = shallowRef<AppletDrafts | null>(null)
  const load = ref<'loading' | 'ready' | 'failed'>('loading')
  const error = ref<string | null>(null)
  const jobs = ref<Record<string, JobStand>>({})
  /** The version the last kept draft became. */
  const kept = ref<number | null>(null)
  let generation = 0
  let waiting: unknown = null

  function stop() {
    if (waiting !== null) timer.clear(waiting)
    waiting = null
  }

  async function read() {
    const id = ++generation
    stop()
    const applet = workspace.applet.value
    const epoch = sessionEpoch.value
    if (drafts.value === null) load.value = 'loading'
    try {
      const answer = await listDrafts(applet.applet_id, await nodeClientReady(applet.host_node, epoch))
      if (id !== generation || epoch !== sessionEpoch.value) return
      drafts.value = answer
      load.value = 'ready'
      error.value = null
      await follow(id, epoch)
    } catch (cause) {
      if (id !== generation || epoch !== sessionEpoch.value) return
      const refusal = appletRefusal(cause)
      error.value = refusal ? refusalText(refusal, 'applet') : 'The node that hosts this applet did not answer.'
      if (drafts.value === null) load.value = 'failed'
    }
  }

  /** Asks the builder job of each build that runs; a job the node does not show stays not known. */
  async function follow(id: number, epoch: number) {
    if (id !== generation) return
    const building = (drafts.value?.drafts ?? []).filter((draft) => draft.state === 'building' && jobs.value[draft.job_id] !== 'ended' && jobs.value[draft.job_id] !== 'unknown')
    if (!building.length) return
    const client = await nodeClientReady(workspace.applet.value.host_node, epoch)
    const found = await Promise.all(building.map(async (draft): Promise<[string, JobStand | null]> => {
      try {
        const job = await getJob(draft.job_id, client)
        return [draft.job_id, isTerminalJobState(job.state) ? 'ended' : 'running']
      } catch (cause) {
        // A job of someone else, or one the node pruned, is not shown; without an answer it is asked again.
        return [draft.job_id, cause instanceof ApiError && (cause.status === 403 || cause.status === 404) ? 'unknown' : null]
      }
    }))
    if (id !== generation || epoch !== sessionEpoch.value) return
    const next = { ...jobs.value }
    for (const [job, stand] of found) if (stand) next[job] = stand
    jobs.value = next
    if (found.some(([, stand]) => stand !== 'ended' && stand !== 'unknown')) waiting = timer.set(() => void follow(id, epoch), FOLLOW_MS)
  }

  onScopeDispose(() => {
    generation++
    stop()
  })

  const when = (draft: AppletDraft) => formatDateTime(draft.started_at)

  async function build(request: ReleaseRequest): Promise<ChangeResult> {
    const result = await workspace.change('build', async (client, current) => {
      await startBuild(current.applet_id, request, client)
      return null
    }, () => 'A build started. Collect it here once its job ended.', 'source', 'dialog')
    if (result.ok || result.unconfirmed) void read()
    return result
  }

  async function collect(draft: AppletDraft): Promise<ChangeResult> {
    let answer: AppletDraft | null = null
    const result = await workspace.change(`collect:${draft.build_id}`, async (client, current) => {
      answer = await captureDraft(current.applet_id, draft.build_id, client)
      return null
    }, () => {
      const found = answer as AppletDraft | null
      return found?.state === 'failed' ? `The build of ${when(draft)} failed. ${failureText(found.reason)}` : `The draft of ${when(draft)} is ready.`
    }, 'draft')
    void read()
    return result
  }

  async function keep(draft: AppletDraft): Promise<ChangeResult> {
    let version: number | null = null
    const result = await workspace.change(`keep:${draft.build_id}`, async (client, current) => {
      version = (await keepDraft(current.applet_id, draft.build_id, client)).version
      return null
    }, () => `Version ${version} was made from the draft of ${when(draft)}. It stays private until it is approved.`, 'draft')
    if (result.ok) kept.value = version
    void read()
    return result
  }

  async function remove(draft: AppletDraft): Promise<ChangeResult> {
    const result = await workspace.change(`delete:${draft.build_id}`, async (client, current) => {
      await deleteDraft(current.applet_id, draft.build_id, client)
      return null
    }, () => `The draft of ${when(draft)} was deleted.`, 'draft', 'dialog')
    if (result.ok || result.unconfirmed) void read()
    return result
  }

  return { drafts, load, error, jobs, kept, read, build, collect, keep, remove }
}
