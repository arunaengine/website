// A small SPARQL engine over the crates: SELECT and ASK with basic graph patterns, ORDER BY and LIMIT.
// Shapes it does not know are refused with 400, as the node refuses a query it cannot run.
import type { SparqlResponse } from '../../src/lib/api'
import { readJson, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { Crate } from './crate'
import { readable, viewer } from './documents'
import { datasetStore } from './store'

const SCHEMA = 'http://schema.org/'
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type'
const MAX_LIMIT = 10_000

interface Term {
  kind: 'variable' | 'iri' | 'literal'
  value: string
}

type Triple = [string, string, string]
type Pattern = [Term, Term, Term]
type Row = Record<string, string>

export const sparqlRoutes: Record<string, Handler> = {
  'POST /metadata/sparql/query': async (context) => {
    const store = datasetStore(context.state)
    const triples = store.visible(viewer(context)).flatMap((document) => triplesOf(store.head(document).crate))
    return answer(context, triples)
  },
  'POST /metadata/{document_id}/sparql/query': async (context) => {
    const { store, document } = readable(context)
    return answer(context, triplesOf(store.head(document).crate))
  },
}

async function answer(context: Context, triples: Triple[]): Promise<Response> {
  const body = await readJson<{ query?: string }>(context)
  if (typeof body.query !== 'string' || new TextEncoder().encode(body.query).length > 64 * 1024) refuse(400, 'Bad request')
  const query = parse(body.query)
  const rows = solve(query.patterns, triples)
  const failed = context.state.scenario.offlineNode ? 1 : 0
  const coverage = { complete: failed === 0, nodes_queried: context.state.world.nodes.length, nodes_failed: failed, failed_partitions: context.state.world.nodes.filter((node) => node.slug === context.state.scenario.offlineNode).map((node) => node.id) }
  if (query.ask) return json({ kind: 'Boolean', value: rows.length > 0, ...coverage } satisfies SparqlResponse)
  let selected = rows.map((row) => (query.variables ? Object.fromEntries(query.variables.filter((name) => name in row).map((name) => [name, row[name]!])) : row))
  if (query.distinct) selected = [...new Map(selected.map((row) => [JSON.stringify(row), row])).values()]
  if (query.order) {
    const { name, descending } = query.order
    selected.sort((left, right) => ((left[name] ?? '') < (right[name] ?? '') ? -1 : (left[name] ?? '') > (right[name] ?? '') ? 1 : 0) * (descending ? -1 : 1))
  }
  return json({ kind: 'Solutions', value: selected.slice(0, query.limit ?? MAX_LIMIT), ...coverage } satisfies SparqlResponse)
}

/** The crate as RDF: schema.org terms for plain keys and types, lexical values for literals. */
export function triplesOf(crate: Crate): Triple[] {
  const triples: Triple[] = []
  const expand = (key: string) => (/^[a-z][a-z0-9+.-]*:/i.test(key) ? key : `${SCHEMA}${key}`)
  for (const entity of crate['@graph']) {
    const subject = String(entity['@id'])
    for (const [key, raw] of Object.entries(entity)) {
      if (key === '@id') continue
      const predicate = key === '@type' ? RDF_TYPE : expand(key)
      for (const value of Array.isArray(raw) ? raw : [raw]) {
        if (value && typeof value === 'object') {
          const id = (value as Record<string, unknown>)['@id']
          const literal = (value as Record<string, unknown>)['@value']
          if (typeof id === 'string') triples.push([subject, predicate, id])
          else if (literal !== undefined) triples.push([subject, predicate, String(literal)])
        } else if (value !== null && value !== undefined) {
          triples.push([subject, predicate, key === '@type' ? expand(String(value)) : String(value)])
        }
      }
    }
  }
  return triples
}

interface Query {
  ask: boolean
  distinct: boolean
  variables: string[] | null
  patterns: Pattern[]
  order: { name: string; descending: boolean } | null
  limit: number | null
}

const TOKEN = /\s*(<[^>]*>|"(?:[^"\\]|\\.)*"(?:@[a-zA-Z-]+|\^\^\S+)?|\?\w+|[{}.;,*()]|[^\s{}.;,()]+)/y

function tokens(text: string): string[] {
  const list: string[] = []
  const source = text.replace(/#[^\n]*$/gm, '').trim()
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < source.length) {
    const match = TOKEN.exec(source)
    if (!match) refuse(400, 'The query cannot be parsed.')
    list.push(match[1]!)
  }
  return list
}

function parse(text: string): Query {
  const list = tokens(text)
  const prefixes = new Map<string, string>([['schema:', SCHEMA], ['rdf:', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#']])
  let at = 0
  const next = () => list[at++] ?? refuse(400, 'The query ends too early.')
  const upper = (token: string | undefined) => token?.toUpperCase()
  while (upper(list[at]) === 'PREFIX') {
    at++
    const name = next()
    prefixes.set(name, next().slice(1, -1))
  }
  const form = upper(next())
  if (form !== 'SELECT' && form !== 'ASK') refuse(400, 'Only SELECT and ASK queries are accepted.')
  const query: Query = { ask: form === 'ASK', distinct: false, variables: null, patterns: [], order: null, limit: null }
  if (!query.ask) {
    if (upper(list[at]) === 'DISTINCT') {
      query.distinct = true
      at++
    }
    if (list[at] === '*') at++
    else query.variables = []
    while (list[at]?.startsWith('?')) query.variables!.push(next().slice(1))
    if (query.variables && !query.variables.length) refuse(400, 'The query selects nothing.')
  }
  if (upper(list[at]) === 'WHERE') at++
  if (next() !== '{') refuse(400, 'The query needs a { } pattern.')
  const term = (token: string): Term => {
    if (token.startsWith('?')) return { kind: 'variable', value: token.slice(1) }
    if (token.startsWith('<')) return { kind: 'iri', value: token.slice(1, -1) }
    if (token === 'a') return { kind: 'iri', value: RDF_TYPE }
    if (token.startsWith('"')) return { kind: 'literal', value: JSON.parse(token.replace(/(@[a-zA-Z-]+|\^\^\S+)$/, '')) as string }
    const cut = token.indexOf(':')
    const base = cut >= 0 ? prefixes.get(token.slice(0, cut + 1)) : undefined
    if (base === undefined) refuse(400, `The query uses an unsupported term: ${token}`)
    return { kind: 'iri', value: base + token.slice(cut + 1) }
  }
  while (list[at] !== '}') {
    const subject = term(next())
    for (;;) {
      const predicate = term(next())
      for (;;) {
        query.patterns.push([subject, predicate, term(next())])
        if (list[at] !== ',') break
        at++
      }
      if (list[at] !== ';') break
      at++
    }
    if (list[at] === '.') at++
    else if (list[at] !== '}') refuse(400, 'The query uses a pattern this node does not run.')
  }
  at++
  if (upper(list[at]) === 'ORDER') {
    at += 2
    let name = next()
    let descending = false
    if (upper(name) === 'DESC' || upper(name) === 'ASC') {
      descending = upper(name) === 'DESC'
      next()
      name = next()
      next()
    }
    query.order = { name: name.slice(1), descending }
  }
  if (upper(list[at]) === 'LIMIT') {
    at++
    const limit = Number(next())
    if (!Number.isInteger(limit) || limit < 0 || limit > MAX_LIMIT) refuse(400, 'A LIMIT above 10000 rows is rejected.')
    query.limit = limit
  }
  if (at < list.length) refuse(400, 'The query uses a clause this node does not run.')
  return query
}

function solve(patterns: Pattern[], triples: Triple[]): Row[] {
  let rows: Row[] = [{}]
  for (const pattern of patterns) {
    const joined: Row[] = []
    for (const row of rows) {
      for (const triple of triples) {
        const bound = { ...row }
        const fits = pattern.every((part, index) => {
          const value = triple[index]!
          if (part.kind !== 'variable') return part.value === value
          if (part.value in bound) return bound[part.value] === value
          bound[part.value] = value
          return true
        })
        if (fits) joined.push(bound)
      }
    }
    rows = joined
  }
  return rows
}
