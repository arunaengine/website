// Reads a public GitHub repository in the browser, file by file, for an import as uploaded files.
// Requests are anonymous: no credentials, no referrer and no header that names the portal or person.
import type { SourceFile } from '@/lib/api/workflows'
import { formatBytes } from '@/lib/utils'

/** MAX_SOURCE_BYTES of the node (aruna ops-work workflows/mod.rs): the files of one version together. */
export const MAX_SOURCE_BYTES = 64 << 20

const API = 'https://api.github.com'
const RAW = 'https://raw.githubusercontent.com'
// Files fetched at the same time; GitHub serves raw files without the API's hourly limit.
const PARALLEL = 6
const NAME = /^[A-Za-z0-9_.-]+$/

export interface Repository {
  owner: string
  repo: string
}

/** A repository address: on GitHub, or on another host the portal cannot read. */
export type RepositoryAddress = ({ host: 'github' } & Repository) | { host: string }

export type GithubFailure = 'limit' | 'missing' | 'revision' | 'empty' | 'truncated' | 'submodule' | 'large' | 'unreachable' | 'refused'

export class GithubError extends Error {
  constructor(
    readonly failure: GithubFailure,
    message: string,
    /** When GitHub lets anonymous reads in again, for `limit`. */
    readonly resetAt: Date | null = null,
  ) {
    super(message)
    this.name = 'GithubError'
  }
}

export interface Pipeline {
  name: string
  repo: string
  description: string
  license: string | null
  branch: string
}

/** The files a folder of a commit holds, read from the file list; nothing fetched yet. */
export interface FileList {
  commit: string
  files: { path: string; size: number }[]
  bytes: number
}

type Fetcher = typeof fetch
const anonymous: RequestInit = { credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors' }

/** Reads `https://github.com/<owner>/<repo>` with an optional `.git`; another https host names only its host. */
export function readAddress(text: string): RepositoryAddress | null {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null
  const parts = url.pathname.split('/').filter(Boolean)
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') return parts.length >= 1 ? { host: url.hostname } : null
  const [owner, name] = parts
  const repo = name?.replace(/\.git$/, '')
  if (parts.length !== 2 || !owner || !repo || !NAME.test(owner) || !NAME.test(repo)) return null
  return { host: 'github', owner, repo }
}

/** The pipelines of the nf-core organization: its repositories with the topic `pipeline`, not archived. */
export async function nfcorePipelines(fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<Pipeline[]> {
  const found: Pipeline[] = []
  for (let page = 1; page <= 10; page++) {
    const answer = await read(fetcher, `${API}/orgs/nf-core/repos?per_page=100&page=${page}`, signal, 'nf-core')
    const repos = await listOf<GithubRepo>(answer, 'The list of nf-core pipelines')
    for (const repo of repos) {
      if (repo.archived || repo.fork || !repo.topics?.includes('pipeline')) continue
      found.push({ name: repo.full_name, repo: repo.name, description: repo.description ?? '', license: repo.license?.spdx_id ?? null, branch: repo.default_branch })
    }
    if (repos.length < 100) break
  }
  return found.sort((left, right) => left.name.localeCompare(right.name))
}

/** One release: its tag, and whether GitHub marks it as a pre-release. */
export interface Release {
  tag: string
  prerelease: boolean
}

/** The releases of a repository in one request, newest first as GitHub lists them; drafts are left out. */
export async function listReleases(where: Repository, fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<Release[]> {
  const named = `${where.owner}/${where.repo}`
  const answer = await read(fetcher, `${API}/repos/${named}/releases?per_page=100`, signal, named)
  const releases = await listOf<{ tag_name: string; draft?: boolean; prerelease?: boolean }>(answer, `The releases of ${named}`)
  return releases.filter((release) => !release.draft && release.tag_name).map((release) => ({ tag: release.tag_name, prerelease: Boolean(release.prerelease) }))
}

/** The commit a branch, tag or commit names (the default branch without one) and the files of a folder in it. */
export async function listFiles(where: Repository, revision: string, folder: string, fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<FileList> {
  const named = `${where.owner}/${where.repo}`
  const ref = revision.trim() || 'HEAD'
  const commitAnswer = await read(fetcher, `${API}/repos/${named}/commits/${encodeURIComponent(ref)}`, signal, named, ref, { Accept: 'application/vnd.github.sha' })
  const commit = (await commitAnswer.text()).trim()
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new GithubError('refused', `GitHub did not name the commit of ${named}.`)
  const treeAnswer = await read(fetcher, `${API}/repos/${named}/git/trees/${commit}?recursive=1`, signal, named)
  const tree = (await treeAnswer.json()) as { truncated?: boolean; tree?: TreeEntry[] }
  if (tree.truncated) throw new GithubError('truncated', `GitHub lists only part of the files of ${named}, so it cannot be imported from here. Download it and upload the files.`)
  const prefix = folder.trim().replace(/^\/+|\/+$/g, '')
  const inside = (tree.tree ?? []).filter((entry) => !prefix || entry.path.startsWith(`${prefix}/`))
  if (inside.some((entry) => entry.type === 'commit' || entry.mode === '120000')) {
    throw new GithubError('submodule', `${named} holds links or submodules, which cannot be read from here. Download it and upload the files.`)
  }
  const files = inside.filter((entry) => entry.type === 'blob').map((entry) => ({ path: entry.path.slice(prefix ? prefix.length + 1 : 0), size: entry.size ?? 0 }))
  if (!files.length) throw new GithubError('empty', prefix ? `The folder ${prefix} is not in ${named}.` : `${named} holds no files.`)
  const bytes = files.reduce((sum, file) => sum + file.size, 0)
  if (bytes > MAX_SOURCE_BYTES) {
    throw new GithubError('large', `These files hold ${formatBytes(bytes)}. The node takes at most ${formatBytes(MAX_SOURCE_BYTES)} of workflow files.`)
  }
  return { commit, files, bytes }
}

/** Fetches every listed file of the commit, a few at a time, as it is; `progress` counts the files done. */
export async function fetchFiles(
  where: Repository,
  list: FileList,
  folder: string,
  progress: (done: number) => void,
  fetcher: Fetcher = fetch,
  signal?: AbortSignal,
): Promise<SourceFile[]> {
  const named = `${where.owner}/${where.repo}`
  const prefix = folder.trim().replace(/^\/+|\/+$/g, '')
  const files: SourceFile[] = new Array(list.files.length)
  let next = 0
  let done = 0
  let bytes = 0
  async function worker() {
    while (next < list.files.length) {
      const index = next++
      const file = list.files[index]!
      const path = (prefix ? `${prefix}/${file.path}` : file.path).split('/').map(encodeURIComponent).join('/')
      const answer = await read(fetcher, `${RAW}/${named}/${list.commit}/${path}`, signal, named)
      const body = new Uint8Array(await answer.arrayBuffer())
      bytes += body.byteLength
      if (bytes > MAX_SOURCE_BYTES) throw new GithubError('large', `These files hold more than ${formatBytes(MAX_SOURCE_BYTES)}, the most the node takes.`)
      files[index] = encoded(file.path, body)
      progress(++done)
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, list.files.length) }, worker))
  return files
}

/** One fetched file: UTF-8 text as it is, other bytes as base64. */
function encoded(path: string, body: Uint8Array): SourceFile {
  try {
    return { path, content: new TextDecoder('utf-8', { fatal: true }).decode(body) }
  } catch {
    let binary = ''
    for (let start = 0; start < body.length; start += 0x8000) binary += String.fromCharCode(...body.subarray(start, start + 0x8000))
    return { path, content: btoa(binary), encoding: 'base64' }
  }
}

interface GithubRepo {
  name: string
  full_name: string
  description: string | null
  archived: boolean
  fork: boolean
  topics?: string[]
  license: { spdx_id: string } | null
  default_branch: string
}

interface TreeEntry {
  path: string
  mode: string
  type: 'blob' | 'tree' | 'commit'
  size?: number
}

// A page that is no JSON list (a proxy or sign-in page in between) is named plainly, never as parser text.
async function listOf<T>(answer: Response, what: string): Promise<T[]> {
  const list: unknown = await answer.json().catch(() => null)
  if (Array.isArray(list)) return list as T[]
  throw new GithubError('refused', `${what} could not be read: GitHub sent another page. Try again later, or give the Git address or upload the files.`)
}

async function read(fetcher: Fetcher, url: string, signal: AbortSignal | undefined, named: string, ref = '', headers: Record<string, string> = {}): Promise<Response> {
  let answer: Response
  try {
    answer = await fetcher(url, { ...anonymous, headers, signal })
  } catch (cause) {
    if (signal?.aborted) throw cause
    throw new GithubError('unreachable', 'GitHub could not be reached. Check the connection and try again.')
  }
  if (answer.ok) return answer
  const limit = limitReached(answer)
  if (limit) throw limit
  if (answer.status === 404) throw new GithubError('missing', `GitHub has no public repository ${named}. It does not exist, or it is private.`)
  if (answer.status === 422) throw new GithubError('revision', `${named} has no branch, tag or commit named ${ref}.`)
  if (answer.status === 409) throw new GithubError('empty', `${named} is empty.`)
  throw new GithubError('refused', `GitHub did not answer as expected (${answer.status}). Try again later.`)
}

// GitHub answers 403 or 429 with no requests left; the reset is in seconds since 1970.
function limitReached(answer: Response): GithubError | null {
  if (answer.status !== 403 && answer.status !== 429) return null
  if (answer.headers.get('x-ratelimit-remaining') !== '0' && answer.status !== 429) return null
  const seconds = Number(answer.headers.get('x-ratelimit-reset'))
  const resetAt = Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null
  const when = resetAt ? ` It lets the portal read again at ${resetAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })}.` : ' Try again in an hour.'
  return new GithubError('limit', `GitHub allows 60 reads an hour from one network without an account, and they are used up.${when}`, resetAt)
}
