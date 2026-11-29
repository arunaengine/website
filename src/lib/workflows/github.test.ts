import { describe, expect, it } from 'vitest'
import { fetchFiles, GithubError, listFiles, listReleases, MAX_SOURCE_BYTES, nfcorePipelines, readAddress } from './github'
import { findEntry, languageOf, readableName } from './importFiles'

const COMMIT = 'a'.repeat(40)
type Answer = { status?: number; body?: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string> }

// A fetch that answers from a table by URL and records each call with its options.
function fakeFetch(table: Record<string, Answer>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetcher = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const answer = table[url]
    if (!answer) return new Response('Not Found', { status: 404 })
    return new Response(answer.body ?? '', { status: answer.status ?? 200, headers: answer.headers })
  }) as typeof fetch
  return { fetcher, calls }
}

const tree = (entries: object[], truncated = false) => ({ body: JSON.stringify({ sha: 't', truncated, tree: entries }) })
const blob = (path: string, size: number) => ({ path, mode: '100644', type: 'blob', size })
const commitUrl = (ref: string) => `https://api.github.com/repos/lab/count/commits/${ref}`
const treeUrl = `https://api.github.com/repos/lab/count/git/trees/${COMMIT}?recursive=1`
const where = { owner: 'lab', repo: 'count' }

describe('reading a repository address', () => {
  it('reads GitHub addresses and names other hosts', () => {
    expect(readAddress('https://github.com/nf-core/rnaseq')).toEqual({ host: 'github', owner: 'nf-core', repo: 'rnaseq' })
    expect(readAddress(' https://github.com/nf-core/rnaseq.git/ ')).toEqual({ host: 'github', owner: 'nf-core', repo: 'rnaseq' })
    expect(readAddress('https://git.example.org/plant/count-reads')).toEqual({ host: 'git.example.org' })
    expect(readAddress('http://github.com/a/b')).toBeNull()
    expect(readAddress('https://user:pw@github.com/a/b')).toBeNull()
    expect(readAddress('https://github.com/a')).toBeNull()
    expect(readAddress('not an address')).toBeNull()
  })
})

describe('listing the files of a commit', () => {
  it('pins the commit, keeps the folder and sends no credentials, referrer or portal header', async () => {
    const { fetcher, calls } = fakeFetch({
      [commitUrl('v1.0')]: { body: COMMIT },
      [treeUrl]: tree([blob('main.nf', 10), blob('wf/main.nf', 20), blob('wf/conf/base.config', 5), { path: 'wf', mode: '040000', type: 'tree' }]),
    })
    const list = await listFiles(where, 'v1.0', 'wf/', fetcher)
    expect(list).toEqual({ commit: COMMIT, files: [{ path: 'main.nf', size: 20 }, { path: 'conf/base.config', size: 5 }], bytes: 25 })
    for (const call of calls) {
      expect(call.init.credentials).toBe('omit')
      expect(call.init.referrerPolicy).toBe('no-referrer')
      expect(Object.keys((call.init.headers ?? {}) as object).filter((name) => name !== 'Accept')).toEqual([])
    }
  })

  it('reads the default branch when no revision is named', async () => {
    const { fetcher, calls } = fakeFetch({ [commitUrl('HEAD')]: { body: COMMIT }, [treeUrl]: tree([blob('main.nf', 1)]) })
    await listFiles(where, ' ', '', fetcher)
    expect(calls[0]!.url).toBe(commitUrl('HEAD'))
  })

  it('refuses above the node limit before any file is fetched, in binary units', async () => {
    const { fetcher, calls } = fakeFetch({ [commitUrl('HEAD')]: { body: COMMIT }, [treeUrl]: tree([blob('main.nf', 40 << 20), blob('big.bin', 30 << 20)]) })
    const failed = await listFiles(where, '', '', fetcher).catch((error: GithubError) => error)
    expect(failed).toBeInstanceOf(GithubError)
    expect((failed as GithubError).failure).toBe('large')
    expect((failed as GithubError).message).toBe('These files hold 70\u00a0MiB. The node takes at most 64\u00a0MiB of workflow files.')
    expect(calls.some((call) => call.url.startsWith('https://raw.githubusercontent.com'))).toBe(false)
  })

  it('refuses a truncated list, links and submodules, and an absent folder', async () => {
    const cases: [object[], boolean, string, string][] = [
      [[blob('main.nf', 1)], true, '', 'truncated'],
      [[blob('main.nf', 1), { path: 'lib', mode: '160000', type: 'commit' }], false, '', 'submodule'],
      [[blob('main.nf', 1), { path: 'link', mode: '120000', type: 'blob', size: 4 }], false, '', 'submodule'],
      [[blob('main.nf', 1)], false, 'other', 'empty'],
    ]
    for (const [entries, truncated, folder, failure] of cases) {
      const { fetcher } = fakeFetch({ [commitUrl('HEAD')]: { body: COMMIT }, [treeUrl]: tree(entries, truncated) })
      await expect(listFiles(where, '', folder, fetcher)).rejects.toMatchObject({ failure })
    }
  })

  it('says plainly when the repository is missing or private, empty, or lacks the revision', async () => {
    const missing = fakeFetch({})
    await expect(listFiles(where, '', '', missing.fetcher)).rejects.toMatchObject({ failure: 'missing', message: 'GitHub has no public repository lab/count. It does not exist, or it is private.' })
    const empty = fakeFetch({ [commitUrl('HEAD')]: { status: 409, body: '{"message":"Git Repository is empty."}' } })
    await expect(listFiles(where, '', '', empty.fetcher)).rejects.toMatchObject({ failure: 'empty', message: 'lab/count is empty.' })
    const revision = fakeFetch({ [commitUrl('v9')]: { status: 422, body: '{}' } })
    await expect(listFiles(where, 'v9', '', revision.fetcher)).rejects.toMatchObject({ failure: 'revision', message: 'lab/count has no branch, tag or commit named v9.' })
  })

  it('says when the hourly limit is used up, with the time it resets', async () => {
    const reset = Date.UTC(2026, 10, 29, 14, 30) / 1000
    const { fetcher } = fakeFetch({ [commitUrl('HEAD')]: { status: 403, body: '{"message":"API rate limit exceeded"}', headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } } })
    const failed = (await listFiles(where, '', '', fetcher).catch((error) => error)) as GithubError
    expect(failed.failure).toBe('limit')
    expect(failed.resetAt?.getTime()).toBe(reset * 1000)
    expect(failed.message).toMatch(/^GitHub allows 60 reads an hour .* It lets the portal read again at /)
  })

  it('names an unreachable GitHub, and passes an abort on as it is', async () => {
    const down = (async () => {
      throw new TypeError('Failed to fetch')
    }) as typeof fetch
    await expect(listFiles(where, '', '', down)).rejects.toMatchObject({ failure: 'unreachable' })
    const controller = new AbortController()
    controller.abort()
    const { fetcher } = fakeFetch({})
    await expect(listFiles(where, '', '', fetcher, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('fetching the files', () => {
  const list = { commit: COMMIT, files: [{ path: 'main.nf', size: 5 }, { path: 'assets/logo.png', size: 3 }], bytes: 8 }
  const raw = (path: string) => `https://raw.githubusercontent.com/lab/count/${COMMIT}/wf/${path}`

  it('fetches each file of the pinned commit, text as it is and bytes as base64, counting progress', async () => {
    const { fetcher } = fakeFetch({ [raw('main.nf')]: { body: 'hello' }, [raw('assets/logo.png')]: { body: new Uint8Array([0xff, 0x00, 0x80]) } })
    const seen: number[] = []
    const files = await fetchFiles(where, list, 'wf', (done) => seen.push(done), fetcher)
    expect(files).toEqual([{ path: 'main.nf', content: 'hello' }, { path: 'assets/logo.png', content: btoa('\xff\x00\x80'), encoding: 'base64' }])
    expect(seen).toEqual([1, 2])
  })

  it('stops when a file is missing, and when the bytes pass the limit', async () => {
    const { fetcher } = fakeFetch({ [raw('main.nf')]: { body: 'hello' } })
    await expect(fetchFiles(where, list, 'wf', () => {}, fetcher)).rejects.toBeInstanceOf(GithubError)
    const huge = fakeFetch({ [raw('main.nf')]: { body: new Uint8Array(MAX_SOURCE_BYTES + 1) }, [raw('assets/logo.png')]: { body: 'x' } })
    await expect(fetchFiles(where, list, 'wf', () => {}, huge.fetcher)).rejects.toMatchObject({ failure: 'large' })
  })

  it('stops at once when the reader cancels', async () => {
    const controller = new AbortController()
    const { fetcher, calls } = fakeFetch({ [raw('main.nf')]: { body: 'hello' }, [raw('assets/logo.png')]: { body: 'x' } })
    controller.abort()
    await expect(fetchFiles(where, list, 'wf', () => {}, fetcher, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls.length).toBeLessThanOrEqual(2)
  })
})

describe('the nf-core pipelines', () => {
  it('lists repositories with the pipeline topic, without archived ones and forks, by name', async () => {
    const repo = (name: string, extra: object = {}) => ({ name, full_name: `nf-core/${name}`, description: `${name} pipeline`, archived: false, fork: false, topics: ['nf-core', 'pipeline'], license: { spdx_id: 'MIT' }, default_branch: 'master', ...extra })
    const { fetcher, calls } = fakeFetch({
      'https://api.github.com/orgs/nf-core/repos?per_page=100&page=1': { body: JSON.stringify([repo('sarek'), repo('rnaseq'), repo('tools', { topics: ['python'] }), repo('old', { archived: true }), repo('copy', { fork: true })]) },
    })
    expect(await nfcorePipelines(fetcher)).toEqual([
      { name: 'nf-core/rnaseq', repo: 'rnaseq', description: 'rnaseq pipeline', license: 'MIT', branch: 'master' },
      { name: 'nf-core/sarek', repo: 'sarek', description: 'sarek pipeline', license: 'MIT', branch: 'master' },
    ])
    expect(calls).toHaveLength(1)
  })
})

describe('what file names say', () => {
  it('finds the entry file and its language', () => {
    expect(findEntry(['README.md', 'modules/a.nf', 'main.nf'])).toBe('main.nf')
    expect(findEntry(['workflow/Snakefile', 'README.md'])).toBe('workflow/Snakefile')
    expect(findEntry(['tools/align.cwl', 'README.md'])).toBe('tools/align.cwl')
    expect(findEntry(['README.md', 'notes.txt'])).toBeNull()
    expect(findEntry(['main.nf'], 'other.nf')).toBeNull()
    expect(languageOf('Snakefile')).toBe('snakemake')
    expect(languageOf('flow.wdl')).toBe('wdl')
    expect(languageOf('README.md')).toBeNull()
  })

  it('makes a readable name', () => {
    expect(readableName('count-reads')).toBe('Count reads')
    expect(readableName('pipelines/trim_and_check/')).toBe('Trim and check')
    expect(readableName('main.nf')).toBe('')
  })
})

describe('the releases of a repository', () => {
  it('reads them in one anonymous request, newest first, without drafts', async () => {
    const { fetcher, calls } = fakeFetch({
      'https://api.github.com/repos/lab/count/releases?per_page=100': { body: JSON.stringify([{ tag_name: '2.0.0-rc1', prerelease: true }, { tag_name: '1.1.0' }, { tag_name: 'draft', draft: true }, { tag_name: '1.0.0' }]) },
    })
    expect(await listReleases(where, fetcher)).toEqual([{ tag: '2.0.0-rc1', prerelease: true }, { tag: '1.1.0', prerelease: false }, { tag: '1.0.0', prerelease: false }])
    expect(calls).toHaveLength(1)
    expect(calls[0]!.init.credentials).toBe('omit')
  })

  it('says when the releases cannot be read, never an empty list', async () => {
    const { fetcher } = fakeFetch({ 'https://api.github.com/repos/lab/count/releases?per_page=100': { status: 403, body: '{}', headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1795000000' } } })
    await expect(listReleases(where, fetcher)).rejects.toMatchObject({ failure: 'limit' })
  })
})

describe('a GitHub answer that is no list', () => {
  it('names what could not be read in plain words, never the parser text', async () => {
    const page = { body: '<!doctype html><title>Sign in to the network</title>', headers: { 'Content-Type': 'text/html' } }
    const { fetcher } = fakeFetch({ 'https://api.github.com/orgs/nf-core/repos?per_page=100&page=1': page, 'https://api.github.com/repos/lab/count/releases?per_page=100': { body: '{"message":"x"}' } })
    await expect(nfcorePipelines(fetcher)).rejects.toThrow('The list of nf-core pipelines could not be read: GitHub sent another page. Try again later, or give the Git address or upload the files.')
    await expect(listReleases(where, fetcher)).rejects.toThrow('The releases of lab/count could not be read: GitHub sent another page.')
  })
})
