// Public surface of the portal S3 layer. The implementation lives in ./s3:
// session (minting, refresh, restrictions), client (signed client factory),
// endpoints (node endpoint selection), objects and buckets.
import { getCurrentInstance, inject, type InjectionKey } from 'vue'
import { allowPublicReadCors, createBucket, deleteBucket, headBucket, listBuckets } from './s3/buckets'
import { connectedEndpoint, endpointForNode, resolveObjectUrl } from './s3/endpoints'
import {
  copyObject,
  copyObjectVersion,
  createFolder,
  deleteObject,
  deleteObjectVersion,
  deletePrefix,
  discardUpload,
  downloadUrl,
  fetchUrlText,
  getObjectBlob,
  getObjectText,
  headObject,
  listDeletedObjects,
  listFolderVersions,
  listObjects,
  listObjectsRecursive,
  listObjectVersions,
  probeObjectAccess,
  putTextObject,
  resumeUpload,
  uploadObject,
} from './s3/objects'
import {
  activateContext,
  activations,
  activeContext,
  activeKey,
  activeSession,
  canAccess,
  canDeletePrefix,
  canWriteGroup,
  canWritePrefix,
  clearSessions,
  contextMismatch,
  endpoint,
  ensureSession,
  hasActiveKey,
  normalizeNodeId,
  referenceForContext,
  referenceForNode,
  replaceSession,
  sessionRevision,
  sessions,
  sessionState,
} from './s3/session'

export {
  S3ContextMismatchError,
  S3SessionUnavailableError,
  PURGE_IN_PROGRESS_MESSAGE,
  isS3AuthError,
  isS3BucketLockedError,
  isS3BucketMissingError,
  isS3BucketNotEmptyError,
  isS3NetworkError,
  isS3PurgeInProgressError,
  isS3QuotaError,
  isS3SessionRejected,
  s3ErrorMessage,
  s3ErrorReport,
  type S3ErrorReport,
} from './s3/errors'
export {
  S3_SESSION_REFRESH_WINDOW_MS,
  SESSION_REFUSED_MESSAGE,
  purgeLegacyS3KeyStorage,
  s3RestrictionsAllowPath,
  s3SessionRefreshJitterMs,
  type PortalS3Session,
  type S3ActiveContext,
  type S3Key,
  type S3SessionReference,
  type S3SessionState,
} from './s3/session'
export { fetchUrlText } from './s3/objects'
export type {
  DeletedObjectList,
  DeletePrefixResult,
  FolderEntry,
  ObjectEntry,
  ObjectHead,
  ObjectPage,
  ObjectVersionList,
  UploadHandle,
} from './s3/objects'
export type { DeletedObjectEntry, ObjectVersionEntry } from '@/lib/objectVersions'
export type { BucketEntry } from './s3/buckets'
export type { VersionCursor } from './s3/objects'

/**
 * Storage a subtree browses instead of the signed-in node's. Provided by the
 * tutorials so the real pickers and previews run against their fixtures; with
 * no provider every consumer keeps the node's own storage.
 */
export const S3_SOURCE: InjectionKey<ReturnType<typeof nodeS3>> = Symbol('aruna.s3Source')

export function useS3(): ReturnType<typeof nodeS3> {
  const provided = getCurrentInstance() ? inject(S3_SOURCE, null) : null
  return provided ?? nodeS3()
}

function nodeS3() {
  return {
    sessions,
    sessionRevision,
    activeSession,
    activeContext,
    activeKey,
    hasActiveKey,
    endpoint,
    connectedEndpoint,
    endpointForNode,
    nodeIdFor: normalizeNodeId,
    resolveObjectUrl,
    activateContext,
    activations,
    ensureSession,
    replaceSession,
    clearSessions,
    referenceForContext,
    referenceForNode,
    sessionState,
    contextMismatch,
    canRead: (bucket: string, key?: string, nodeId?: string | null) =>
      canAccess('read', bucket, key, nodeId),
    canWrite: (bucket: string, key?: string, nodeId?: string | null) =>
      canAccess('write', bucket, key, nodeId),
    canWritePrefix,
    canDeletePrefix,
    canWriteGroup,
    listBuckets,
    headBucket,
    createBucket,
    allowPublicReadCors,
    putTextObject,
    listObjects,
    listObjectsRecursive,
    listObjectVersions,
    listDeletedObjects,
    listFolderVersions,
    createFolder,
    uploadObject,
    resumeUpload,
    discardUpload,
    deleteObject,
    deleteObjectVersion,
    copyObject,
    copyObjectVersion,
    deletePrefix,
    deleteBucket,
    headObject,
    downloadUrl,
    getObjectText,
    getObjectBlob,
    fetchUrlText,
    probeAccess: probeObjectAccess,
  }
}
