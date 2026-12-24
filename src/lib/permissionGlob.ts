// Permission path patterns as the node compiles them: globset 0.4.22 with `literal_separator`
// and backslash escapes (aruna domain/core/src/access/permission_path.rs). This mirrors its
// parser and regex translation, so a grant or a deny matches here exactly where it matches there.

type Token =
  | { kind: 'literal'; char: string }
  | { kind: 'any' }
  | { kind: 'star' }
  | { kind: 'prefix' }
  | { kind: 'suffix' }
  | { kind: 'middle' }
  | { kind: 'class'; negated: boolean; ranges: [string, string][] }
  | { kind: 'alternates'; branches: Token[][] }

// Thrown where globset refuses the pattern, so the caller falls back safely.
class Malformed extends Error {}

const MAX_ALTERNATES_DEPTH = 100

function parse(glob: string): Token[] {
  const chars = [...glob]
  let at = 0
  let prev: string | undefined
  let cur: string | undefined
  const bump = () => {
    prev = cur
    cur = chars[at++]
    return cur
  }
  const peek = () => chars[at]
  const stack: number[] = []
  const branches: Token[][] = [[]]
  const push = (token: Token) => branches[branches.length - 1].push(token)
  const pop = () => branches[branches.length - 1].pop()
  const haveTokens = () => branches[branches.length - 1].length > 0

  // A `**` that is a whole segment spans segments; `**/**` collapses into one.
  const star = () => {
    const before = prev
    if (peek() !== '*') return push({ kind: 'star' })
    bump()
    if (!haveTokens()) {
      if (peek() !== undefined && peek() !== '/') {
        push({ kind: 'star' })
        push({ kind: 'star' })
      } else {
        push({ kind: 'prefix' })
        bump()
      }
      return
    }
    if (before !== '/' && (branches.length <= 1 || (before !== ',' && before !== '{'))) {
      push({ kind: 'star' })
      push({ kind: 'star' })
      return
    }
    let suffix: boolean
    const next = peek()
    if (next === undefined) {
      bump()
      suffix = true
    } else if ((next === ',' || next === '}') && branches.length >= 2) {
      suffix = true
    } else if (next === '/') {
      bump()
      suffix = false
    } else {
      push({ kind: 'star' })
      push({ kind: 'star' })
      return
    }
    const last = pop()
    if (last?.kind === 'prefix' || last?.kind === 'suffix') push(last)
    else push({ kind: suffix ? 'suffix' : 'middle' })
  }

  const charClass = () => {
    const ranges: [string, string][] = []
    let negated = false
    if (peek() === '!' || peek() === '^') {
      bump()
      negated = true
    }
    let first = true
    let inRange = false
    const extend = (char: string) => {
      const range = ranges[ranges.length - 1]
      range[1] = char
      if (range[1] < range[0]) throw new Malformed()
    }
    for (;;) {
      const char = bump()
      if (char === undefined) throw new Malformed()
      if (char === ']') {
        if (!first) break
        ranges.push([']', ']'])
      } else if (char === '-') {
        if (first) ranges.push(['-', '-'])
        else if (inRange) {
          extend('-')
          inRange = false
        } else inRange = true
      } else if (char === '[' && !inRange && peek() === ':') {
        // POSIX classes such as [[:alpha:]] are left to the safe fallback.
        throw new Malformed()
      } else {
        if (inRange) extend(char)
        else ranges.push([char, char])
        inRange = false
      }
      first = false
    }
    if (inRange) ranges.push(['-', '-'])
    push({ kind: 'class', negated, ranges })
  }

  for (let char = bump(); char !== undefined; char = bump()) {
    if (char === '?') push({ kind: 'any' })
    else if (char === '*') star()
    else if (char === '[') charClass()
    else if (char === '{') {
      if (stack.length >= MAX_ALTERNATES_DEPTH) throw new Malformed()
      stack.push(branches.length)
      branches.push([])
    } else if (char === '}') {
      const start = stack.pop()
      if (start === undefined) throw new Malformed()
      push({ kind: 'alternates', branches: branches.splice(start) })
    } else if (char === ',') {
      if (stack.length) branches.push([])
      else push({ kind: 'literal', char: ',' })
    } else if (char === '\\') {
      const escaped = bump()
      if (escaped === undefined) throw new Malformed()
      push({ kind: 'literal', char: escaped })
    } else push({ kind: 'literal', char })
  }
  if (stack.length) throw new Malformed()
  return branches[0]
}

const literal = (char: string) => `\\u{${char.codePointAt(0)!.toString(16)}}`

// A class never takes the separator: it is cut out of the ranges, and a negated class adds it.
function classRegex(negated: boolean, ranges: [string, string][]): string {
  const kept: [string, string][] = negated ? ranges : ranges.flatMap(([start, end]): [string, string][] => {
    if (start > '/' || end < '/') return [[start, end]]
    const parts: [string, string][] = []
    if (start < '/') parts.push([start, '.'])
    if (end > '/') parts.push(['0', end])
    return parts
  })
  if (!kept.length) return '[^\\s\\S]'
  const body = kept.map(([start, end]) => (start === end ? literal(start) : `${literal(start)}-${literal(end)}`)).join('')
  return negated ? `[^/${body}]` : `[${body}]`
}

function tokensRegex(tokens: Token[]): string {
  return tokens.map((token) => {
    switch (token.kind) {
      case 'literal':
        return literal(token.char)
      case 'any':
        return '[^/]'
      case 'star':
        return '[^/]*'
      case 'prefix':
        return '(?:/?|.*/)'
      case 'suffix':
        return '/.*'
      case 'middle':
        return '(?:/|/.*/)'
      case 'class':
        return classRegex(token.negated, token.ranges)
      case 'alternates': {
        const parts = token.branches.map(tokensRegex).filter(Boolean)
        return parts.length ? `(?:${parts.join('|')})` : ''
      }
    }
  }).join('')
}

/**
 * The pattern as the node's matcher, or null for a pattern the node refuses to compile, so the
 * caller decides: a deny that cannot be read denies, a grant that cannot be read grants nothing.
 */
export function permissionRegex(pattern: string): RegExp | null {
  try {
    const tokens = parse(pattern)
    const body = tokens.length === 1 && tokens[0].kind === 'prefix' ? '.*' : tokensRegex(tokens)
    return new RegExp(`^${body}$`, 'u')
  } catch {
    return null
  }
}

/** A name as the rule that matches only this name, as the node's escape_permission_path writes it. */
export function escapePath(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(/[*?[\]{}]/g, '[$&]')
}

/** The rule with its escaped names as plain text; a rule with wildcards of its own stays as it is. */
export function literalPath(rule: string): string {
  const tail = rule.endsWith('/**') ? '/**' : ''
  const path = tail ? rule.slice(0, -3) : rule
  const name = path.replace(/\[([*?[\]{}])\]|\\(\\)/g, '$1$2')
  return escapePath(name) === path && !name.endsWith('/**') ? name + tail : rule
}
