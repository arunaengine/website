// Import a dataset from another realm into this one. This realm signs an intent, the source
// realm's popup exports and signs a grant, then this realm pulls the artifact. When it
// cannot reach the source, the source pushes; when neither server reaches the other, a
// metadata only artifact comes through the popup. The browser never carries file bytes.
import { ref, shallowRef, watch } from 'vue'
import {
  ApiError,
  apiErrorMessage,
  createImport,
  createImportIntent,
  getRealmDescriptor,
  uploadTransfer,
  type ApiClientOptions,
  type ImportIntent,
  type PushAnswer,
} from '@/lib/api'
import type { Signed, RealmDescriptor, VerifiedRealm } from '@/lib/federation/descriptor'
import { HandshakeError, type PopupChannel } from '@/lib/federation/handshake'
import { IMPORT_TIMEOUT_MS, openPopup, popupFailure, showRealm, type ExportAnswer } from '@/lib/federation/popup'
import { recheckRealm } from '@/lib/federation/realms'
import { newSecret } from '@/lib/federation/secret'
import { checkOwnerNode, importKey, OwnerNodeError } from '@/lib/federation/transfer'
import { submitImport, type SubmitImportResponse } from '@/lib/rocrateArchive'
import { assertCurrentSession, refreshContext, sessionEpoch } from './aruna/state'

export interface RealmImportForm {
  home: VerifiedRealm
  groupId: string
  groupName: string
  bucket: string
  prefix: string
  metadataPath: string
  /** The API of the node holding the target bucket; the connected node when absent. */
  apiBase?: string
}

export type ImportPhase = 'idle' | 'preparing' | 'choosing' | 'copying' | 'started' | 'failed'

const NO_COPY = 'The realms cannot copy files to each other.'

export class ImportStop extends Error {
  name = 'ImportStop'
}

export function importFailure(error: unknown, form: RealmImportForm): string {
  const popup = popupFailure(error, 'import')
  if (popup) return popup
  if (error instanceof ApiError && error.code === 'import_denied') return `You cannot import into ${form.groupName}.`
  if (error instanceof ApiError && error.code === 'federation_disabled') {
    return 'This realm does not take imports from other realms.'
  }
  if (error instanceof ApiError && error.code === 'source_refused') return `${form.home.name} refused the copy.`
  if (error instanceof ImportStop || error instanceof OwnerNodeError) return error.message
  return apiErrorMessage(error)
}

export function useRealmImport() {
  const phase = ref<ImportPhase>('idle')
  const failure = ref<string | null>(null)
  const submitted = shallowRef<SubmitImportResponse | null>(null)
  const jobClient = shallowRef<ApiClientOptions | null>(null)
  const files = ref<number | null>(null)
  // A failed file copy may be retried, or redone as metadata only.
  const canRetry = ref(false)
  let attempt = 0
  let channel: PopupChannel | null = null
  let pending: {
    form: RealmImportForm
    intent: Signed<ImportIntent>
    descriptor: Signed<RealmDescriptor>
    answer: ExportAnswer
    secret: string
    /** The login and API base the import started with; a retry uses the same. */
    context: ReturnType<typeof refreshContext>
  } | null = null

  function closeChannel() {
    channel?.close()
    channel = null
  }

  function current(run: number, epoch: number) {
    if (run !== attempt) throw new DOMException('A newer import started.', 'AbortError')
    assertCurrentSession(epoch)
  }

  function finish(run: number, epoch: number, result: SubmitImportResponse, client: ApiClientOptions) {
    current(run, epoch)
    submitted.value = result
    jobClient.value = client
    phase.value = 'started'
    closeChannel()
  }

  async function transfer(run: number) {
    const state = pending
    if (!state || !channel) throw new ImportStop('Start the import again.')
    const { form, intent, answer, secret, descriptor, context } = state
    current(run, context.epoch)
    phase.value = 'copying'
    try {
      const result = await createImport({ intent, grant: answer.grant, secret }, context.client)
      return await finish(run, context.epoch, result, context.client)
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'pull_unreachable')) throw error
    }
    // The same key as a pull would use, so a retry or a new consent finds the same job.
    const key = await importKey(answer.grant.payload, intent.payload.destination)
    current(run, context.epoch)
    const target = { bucket: form.bucket, prefix: form.prefix }
    const metadata = { group_id: form.groupId, path: form.metadataPath, public: false }
    let pushed: PushAnswer | null = null
    try {
      pushed = await channel.ask<PushAnswer>({ kind: 'push' })
    } catch (error) {
      // Only an unreachable destination leaves the metadata to come through this window.
      if (!(error instanceof HandshakeError && error.code === 'push_unreachable')) throw error
      if (answer.files > 0) {
        canRetry.value = true
        throw new ImportStop(NO_COPY)
      }
    }
    current(run, context.epoch)
    if (pushed) {
      // Checked against this realm's own node list before any bearer goes there.
      const owner = await checkOwnerNode(
        pushed.owner_node_url,
        descriptor.payload.api_url,
        context.client.token ?? '',
        intent.payload.destination.node_id,
      )
      current(run, context.epoch)
      const client = { baseUrl: owner, token: context.client.token }
      const source = { kind: 'upload' as const, upload_id: pushed.upload_id }
      const result = await submitImport({ source, target, metadata, idempotency_key: key }, client)
      return finish(run, context.epoch, result, client)
    }
    const bytes = await channel.ask<ArrayBuffer>({ kind: 'artifact' })
    current(run, context.epoch)
    const upload = await uploadTransfer(bytes, { intent, grant: answer.grant }, context.client)
    current(run, context.epoch)
    const source = { kind: 'upload' as const, upload_id: upload.upload_id }
    const result = await submitImport({ source, target, metadata, idempotency_key: key }, context.client)
    return finish(run, context.epoch, result, context.client)
  }

  async function guarded(run: number, form: RealmImportForm, task: () => Promise<void>) {
    try {
      await task()
    } catch (error) {
      if (run !== attempt || (error instanceof DOMException && error.name === 'AbortError')) return
      phase.value = 'failed'
      failure.value = importFailure(error, form)
      if (!canRetry.value) closeChannel()
    }
  }

  /**
   * Signs the intent here, then opens the source realm to choose and send the dataset. Call it
   * in the click handler: the popup opens before the first await.
   */
  async function start(form: RealmImportForm) {
    const run = ++attempt
    closeChannel()
    pending = null
    failure.value = null
    submitted.value = null
    canRetry.value = false
    files.value = null
    phase.value = 'preparing'
    await guarded(run, form, async () => {
      const fresh = refreshContext()
      // Every step runs on the node holding the target bucket, as the import writes there.
      const context = form.apiBase ? { ...fresh, client: { ...fresh.client, baseUrl: form.apiBase } } : fresh
      const popup = openPopup(window, IMPORT_TIMEOUT_MS)
      channel = popup
      const { secret, nonce } = await newSecret()
      current(run, context.epoch)
      const destination = { group_id: form.groupId, bucket: form.bucket, prefix: form.prefix, metadata_path: form.metadataPath }
      const [intent, descriptor, source] = await Promise.all([
        createImportIntent({ ...destination, nonce }, context.client),
        getRealmDescriptor(context.client),
        recheckRealm(form.home),
      ])
      current(run, context.epoch)
      phase.value = 'choosing'
      showRealm(popup, source)
      const answer = await popup.ask<ExportAnswer>({ kind: 'export', descriptor, intent })
      current(run, context.epoch)
      files.value = answer.files
      pending = { form, intent, descriptor, answer, secret, context }
      await transfer(run)
    })
  }

  /** Tries the file copy again while the source window is still open. */
  async function retry() {
    const state = pending
    if (!state) return
    const run = ++attempt
    failure.value = null
    canRetry.value = false
    await guarded(run, state.form, () => transfer(run))
  }

  function reset() {
    attempt++
    closeChannel()
    pending = null
    phase.value = 'idle'
    failure.value = null
    submitted.value = null
    jobClient.value = null
    files.value = null
    canRetry.value = false
  }

  // Another login or API base drops the import, its source window and its job view.
  watch(sessionEpoch, reset)

  return { phase, failure, submitted, jobClient, files, canRetry, start, retry, reset }
}
