// The node's refusals of a Git or bucket source in plain words. The node fetches and reads the files
// itself (aruna ops-work workflows/import.rs and the egress Git fetch); the portal only words its answer.
import { ApiError, apiErrorMessage } from '@/lib/api'

export interface SourceRefusal {
  text: string
  /** The node does not take this source: an older node, before the Git source. */
  unknown: boolean
}

const NO_GIT = 'This node does not fetch Git repositories yet. Download the files and choose Upload files.'

/** What the node's refusal of a check or an import means for the person who sent it. */
export function sourceRefusal(cause: unknown, entry = ''): SourceRefusal {
  const said = (text: string) => ({ text, unknown: false })
  if (!(cause instanceof ApiError)) return said(apiErrorMessage(cause))
  const reason = cause.message
  if ((cause.code === 'not_supported' || cause.status === 422) && /\bgit\b/i.test(reason)) return { text: NO_GIT, unknown: true }
  if (cause.status === 503 && /git/i.test(reason)) return said('The node could not reach the repository. Try again later.')
  if (/requires authentication/i.test(reason)) return said('The repository is not public. The node fetches public repositories only.')
  if (/repository was not found/i.test(reason)) return said('The node found no repository at this address.')
  if (/resolved to no allowed address|not a public unicast destination|failed to resolve/i.test(reason)) return said('The node may not fetch from this address. It fetches only from public hosts its operator allows.')
  if (/redirect/i.test(reason)) return said('The address sends the node on to another address, which it does not follow.')
  if (/must (be an https address|use https|not embed credentials)|has no host|the Git URL/i.test(reason)) return said('Use an https address without a user name or password.')
  if (/revision is (no name|not valid)/i.test(reason)) return said('The release, branch or commit is not a valid name.')
  if (/above the limit of|exceed(s)? the limit/i.test(reason)) return said('The workflow files are larger than the node takes, at most 64\u00a0MiB and 1,024 files.')
  if (/is not among the files/i.test(reason)) return said(`The entry file ${entry || 'named'} is not in the files the node read.`)
  if (/name the entry file/i.test(reason)) return said('The node found no single workflow file. Name the entry file under More settings.')
  if (/no object holds a workflow file/i.test(reason)) return said('No file in this folder of the bucket.')
  if (/read on the node that holds it/i.test(reason)) return said('The bucket is on another node. That node must take the import.')
  return said(apiErrorMessage(cause))
}
