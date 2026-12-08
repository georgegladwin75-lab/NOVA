// Safe on-device expression sandbox. Supports arithmetic and a small whitelist
// of Math functions; no arbitrary JavaScript is evaluated.

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  abs: Math.abs,
  ceil: Math.ceil,
  cos: Math.cos,
  exp: Math.exp,
  floor: Math.floor,
  log: Math.log,
  max: Math.max,
  min: Math.min,
  pow: Math.pow,
  round: Math.round,
  sin: Math.sin,
  sqrt: Math.sqrt,
  tan: Math.tan,
}

type Token = { type: 'number'; value: number } | { type: 'name'; value: string } | { type: 'op'; value: string }

function tokenize(input: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (/[0-9.]/.test(ch)) {
      let j = i
      while (j < input.length && /[0-9.]/.test(input[j])) j += 1
      const value = Number(input.slice(i, j))
      if (!Number.isFinite(value)) throw new Error('Invalid number')
      tokens.push({ type: 'number', value })
      i = j
      continue
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i
      while (j < input.length && /[a-zA-Z0-9_]/.test(input[j])) j += 1
      tokens.push({ type: 'name', value: input.slice(i, j) })
      i = j
      continue
    }
    if ('+-*/%^(),'.includes(ch)) {
      tokens.push({ type: 'op', value: ch })
      i += 1
      continue
    }
    throw new Error(`Unsupported character: ${ch}`)
  }
  return tokens
}

export function runExpression(input: string): number {
  if (input.length > 2000) throw new Error('Expression too long')
  const tokens = tokenize(input)
  let index = 0
  const peek = () => tokens[index]
  const eat = (value: string) => {
    const token = tokens[index]
    if (!token || token.type !== 'op' || token.value !== value) throw new Error(`Expected ${value}`)
    index += 1
  }

  const primary = (): number => {
    const token = tokens[index]
    if (!token) throw new Error('Unexpected end')
    if (token.type === 'number') {
      index += 1
      return token.value
    }
    if (token.type === 'name') {
      index += 1
      const fn = FUNCTIONS[token.value]
      if (!fn) throw new Error(`Unknown function: ${token.value}`)
      eat('(')
      const args: number[] = []
      if (peek() && !(peek().type === 'op' && (peek() as { value: string }).value === ')')) {
        args.push(expression())
        while (peek() && peek().type === 'op' && (peek() as { value: string }).value === ',') {
          eat(',')
          args.push(expression())
        }
      }
      eat(')')
      return fn(...args)
    }
    if (token.value === '(') {
      eat('(')
      const value = expression()
      eat(')')
      return value
    }
    throw new Error('Unexpected token')
  }

  const power = (): number => {
    const base = primary()
    if (peek() && peek().type === 'op' && (peek() as { value: string }).value === '^') {
      eat('^')
      return Math.pow(base, power())
    }
    return base
  }

  const unary = (): number => {
    if (peek() && peek().type === 'op' && (peek() as { value: string }).value === '-') {
      eat('-')
      return -unary()
    }
    return power()
  }

  const term = (): number => {
    let value = unary()
    while (peek() && peek().type === 'op' && '*/%'.includes((peek() as { value: string }).value)) {
      const op = (tokens[index] as { value: string }).value
      index += 1
      const right = unary()
      if (op === '*') value *= right
      else if (op === '/') value /= right
      else value %= right
    }
    return value
  }

  const expression = (): number => {
    let value = term()
    while (peek() && peek().type === 'op' && '+-'.includes((peek() as { value: string }).value)) {
      const op = (tokens[index] as { value: string }).value
      index += 1
      const right = term()
      value = op === '+' ? value + right : value - right
    }
    return value
  }

  const value = expression()
  if (index !== tokens.length) throw new Error('Unexpected trailing input')
  if (!Number.isFinite(value)) throw new Error('Result is not a finite number')
  return value
}