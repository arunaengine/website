// A small part of CEL for policy checks: literals, fields, comparisons, `in`, logic and string calls.
// Anything outside it is reported as an error, so a policy that works on a node may fail here.
export type Value = string | number | boolean | null | Value[] | { [key: string]: Value }

type Node =
  | { kind: 'literal'; value: Value }
  | { kind: 'name'; name: string }
  | { kind: 'field'; target: Node; name: string }
  | { kind: 'index'; target: Node; key: Node }
  | { kind: 'list'; items: Node[] }
  | { kind: 'unary'; op: '!' | '-'; operand: Node }
  | { kind: 'binary'; op: string; left: Node; right: Node }
  | { kind: 'ternary'; test: Node; then: Node; otherwise: Node }
  | { kind: 'call'; name: string; target: Node | null; args: Node[] }

export interface Compiled {
  root: Node
  variables: string[]
  functions: string[]
}

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|([A-Za-z_][A-Za-z0-9_]*)|(&&|\|\||==|!=|<=|>=|[-+*/%<>!?:.,()[\]]))/y
const PRECEDENCE: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 3, '<=': 3, '>': 3, '>=': 3, in: 3, '+': 4, '-': 4, '*': 5, '/': 5, '%': 5 }

function tokens(source: string): string[] {
  const list: string[] = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < source.length) {
    if (!source.slice(TOKEN.lastIndex).trim()) break
    const at = TOKEN.lastIndex
    const found = TOKEN.exec(source)
    if (!found) throw new Error(`Syntax error: unexpected character at offset ${at}`)
    list.push(found[1] ?? found[2] ?? found[3] ?? found[4]!)
  }
  return list
}

/** Parses an expression; throws an Error whose message is the compile error. */
export function compile(source: string): Compiled {
  const list = tokens(source)
  let at = 0
  const variables = new Set<string>()
  const functions = new Set<string>()
  const peek = () => list[at]
  const expect = (token: string) => {
    if (list[at] !== token) throw new Error(`Syntax error: expected '${token}'${list[at] ? ` near '${list[at]}'` : ' at the end'}`)
    at++
  }
  const args = (): Node[] => {
    const items: Node[] = []
    if (peek() !== ')') {
      do items.push(expression(0))
      while (peek() === ',' && ++at)
    }
    expect(')')
    return items
  }
  const primary = (): Node => {
    const token = list[at++]
    if (token === undefined) throw new Error('Syntax error: the expression ends too early')
    if (token === '(') {
      const inner = expression(0)
      expect(')')
      return inner
    }
    if (token === '[') {
      const items: Node[] = []
      if (peek() !== ']') {
        do items.push(expression(0))
        while (peek() === ',' && ++at)
      }
      expect(']')
      return { kind: 'list', items }
    }
    if (token === '!' || token === '-') return { kind: 'unary', op: token, operand: postfix(primary()) }
    if (/^\d/.test(token)) return { kind: 'literal', value: Number(token) }
    if (/^["']/.test(token)) return { kind: 'literal', value: token.slice(1, -1).replace(/\\(.)/g, '$1') }
    if (token === 'true' || token === 'false') return { kind: 'literal', value: token === 'true' }
    if (token === 'null') return { kind: 'literal', value: null }
    if (!/^[A-Za-z_]/.test(token)) throw new Error(`Syntax error: unexpected '${token}'`)
    if (peek() === '(') {
      at++
      functions.add(token)
      return { kind: 'call', name: token, target: null, args: args() }
    }
    variables.add(token)
    return { kind: 'name', name: token }
  }
  const postfix = (node: Node): Node => {
    for (;;) {
      if (peek() === '.') {
        at++
        const name = list[at++]
        if (!name || !/^[A-Za-z_]/.test(name)) throw new Error('Syntax error: expected a field name after .')
        if (peek() === '(') {
          at++
          functions.add(name)
          node = { kind: 'call', name, target: node, args: args() }
        } else node = { kind: 'field', target: node, name }
      } else if (peek() === '[') {
        at++
        const key = expression(0)
        expect(']')
        node = { kind: 'index', target: node, key }
      } else return node
    }
  }
  const expression = (minimum: number): Node => {
    let left = postfix(primary())
    for (;;) {
      const op = peek()
      if (op === '?' && minimum === 0) {
        at++
        const then = expression(0)
        expect(':')
        left = { kind: 'ternary', test: left, then, otherwise: expression(0) }
        continue
      }
      const rank = op ? PRECEDENCE[op] : undefined
      if (rank === undefined || rank < minimum) return left
      at++
      left = { kind: 'binary', op: op!, left, right: expression(rank + 1) }
    }
  }
  const root = expression(0)
  if (at < list.length) throw new Error(`Syntax error: unexpected '${list[at]}'`)
  return { root, variables: [...variables].sort(), functions: [...functions].sort() }
}

function typeOf(value: Value): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'list'
  if (typeof value === 'object') return 'map'
  if (typeof value === 'number') return 'int'
  return typeof value === 'boolean' ? 'bool' : 'string'
}

function text(value: Value, what: string): string {
  if (typeof value !== 'string') throw new Error(`${what} needs a string, got ${typeOf(value)}`)
  return value
}

function equal(left: Value, right: Value): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

/** Runs a compiled expression; throws an Error whose message is the evaluation error. */
export function run(node: Node, scope: Record<string, Value>): Value {
  switch (node.kind) {
    case 'literal':
      return node.value
    case 'list':
      return node.items.map((item) => run(item, scope))
    case 'name':
      if (!(node.name in scope)) throw new Error(`no such key: ${node.name}`)
      return scope[node.name]!
    case 'field':
    case 'index': {
      const target = run(node.target, scope)
      const key = node.kind === 'field' ? node.name : run(node.key, scope)
      if (Array.isArray(target) && typeof key === 'number') return target[key] ?? null
      if (target && typeof target === 'object' && !Array.isArray(target) && typeof key === 'string') {
        if (!(key in target)) throw new Error(`no such key: ${key}`)
        return target[key]!
      }
      throw new Error(`no such key: ${String(key)}`)
    }
    case 'unary': {
      const value = run(node.operand, scope)
      if (node.op === '!') {
        if (typeof value !== 'boolean') throw new Error(`no such overload: !${typeOf(value)}`)
        return !value
      }
      if (typeof value !== 'number') throw new Error(`no such overload: -${typeOf(value)}`)
      return -value
    }
    case 'ternary': {
      const test = run(node.test, scope)
      if (typeof test !== 'boolean') throw new Error(`no such overload: ${typeOf(test)} ? _ : _`)
      return run(test ? node.then : node.otherwise, scope)
    }
    case 'binary':
      return binary(node.op, node.left, node.right, scope)
    case 'call':
      return call(node, scope)
  }
}

function binary(op: string, leftNode: Node, rightNode: Node, scope: Record<string, Value>): Value {
  if (op === '&&' || op === '||') {
    const left = run(leftNode, scope)
    if (typeof left !== 'boolean') throw new Error(`no such overload: ${typeOf(left)} ${op} _`)
    if (op === '&&' ? !left : left) return left
    const right = run(rightNode, scope)
    if (typeof right !== 'boolean') throw new Error(`no such overload: _ ${op} ${typeOf(right)}`)
    return right
  }
  const left = run(leftNode, scope)
  const right = run(rightNode, scope)
  if (op === '==') return equal(left, right)
  if (op === '!=') return !equal(left, right)
  if (op === 'in') {
    if (Array.isArray(right)) return right.some((item) => equal(item, left))
    if (right && typeof right === 'object') return typeof left === 'string' && left in right
    throw new Error(`no such overload: ${typeOf(left)} in ${typeOf(right)}`)
  }
  if (op === '+' && typeof left === 'string' && typeof right === 'string') return left + right
  if (typeof left === 'number' && typeof right === 'number') {
    if (op === '+') return left + right
    if (op === '-') return left - right
    if (op === '*') return left * right
    if (op === '/' || op === '%') {
      if (right === 0) throw new Error('division by zero')
      return op === '/' ? Math.trunc(left / right) : left % right
    }
  }
  if (['<', '<=', '>', '>='].includes(op) && typeOf(left) === typeOf(right) && (typeof left === 'number' || typeof left === 'string')) {
    const order = left < right! ? -1 : left > right! ? 1 : 0
    return op === '<' ? order < 0 : op === '<=' ? order <= 0 : op === '>' ? order > 0 : order >= 0
  }
  throw new Error(`no such overload: ${typeOf(left)} ${op} ${typeOf(right)}`)
}

function call(node: Extract<Node, { kind: 'call' }>, scope: Record<string, Value>): Value {
  if (node.name === 'has' && !node.target) {
    const [field] = node.args
    if (!field || field.kind !== 'field') throw new Error('has() needs a field selection')
    const target = run(field.target, scope)
    return Boolean(target && typeof target === 'object' && !Array.isArray(target) && field.name in target)
  }
  const target = node.target ? run(node.target, scope) : null
  const args = node.args.map((arg) => run(arg, scope))
  const subject = node.target ? target : args.shift() ?? null
  switch (node.name) {
    case 'startsWith':
      return text(subject, 'startsWith').startsWith(text(args[0] ?? null, 'startsWith'))
    case 'endsWith':
      return text(subject, 'endsWith').endsWith(text(args[0] ?? null, 'endsWith'))
    case 'contains':
      return text(subject, 'contains').includes(text(args[0] ?? null, 'contains'))
    case 'matches':
      return new RegExp(text(args[0] ?? null, 'matches')).test(text(subject, 'matches'))
    case 'size':
      if (typeof subject === 'string') return [...subject].length
      if (Array.isArray(subject)) return subject.length
      if (subject && typeof subject === 'object') return Object.keys(subject).length
      throw new Error(`no such overload: size(${typeOf(subject)})`)
    case 'string':
      return subject === null ? 'null' : typeof subject === 'object' ? JSON.stringify(subject) : String(subject)
    default:
      throw new Error(`the simulated node cannot run ${node.name}()`)
  }
}
