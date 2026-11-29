// Why a Desk window could not read its file: gone, no longer readable, or the node did not answer.
import { ApiError } from '@/lib/api/client'
import { isS3AuthError, isS3BucketMissingError, isS3NetworkError, S3SessionUnavailableError } from '@/composables/s3/errors'

export type ReadFailure = 'gone' | 'denied' | 'offline' | 'other'

const statusOf = (error: unknown): number | undefined => {
  if (error instanceof ApiError) return error.status
  return (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode
}

/** The case a person must tell apart; anything else keeps the node's own words. */
export function readFailure(error: unknown): ReadFailure {
  if (error instanceof TypeError || isS3NetworkError(error)) return 'offline'
  const status = statusOf(error)
  if (status === 502 || status === 503 || status === 504) return 'offline'
  if (error instanceof S3SessionUnavailableError || isS3AuthError(error) || status === 403) return 'denied'
  const code = (error as { Code?: string; name?: string } | null)
  if (code?.Code === 'NoSuchKey' || code?.name === 'NoSuchKey' || isS3BucketMissingError(error) || status === 404) return 'gone'
  return 'other'
}
