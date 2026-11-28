import type { Token } from './types';

const KEYWORDS = new Set([
  'int', 'char', 'float', 'double', 'void', 'struct', 'typedef', 'const',
  'if', 'else', 'while', 'for', 'return', 'break', 'continue', 'sizeof', 'NULL',
]);

const MULTI_PUNCT = [
  '->', '++', '--', '==', '!=', '<=', '>=', '&&', '||',
  '+=', '-=', '*=', '/=', '%=', '<<', '>>', '&&', '||',
];

export class CScopeError extends Error {
  constructor(
    message: string,
    public line: number,
    public phase: 'lexe' | 'analyse' | 'execution' = 'analyse',
  ) {
    super(message);
    this.name = 'CScopeError';
  }
}

function decodeEscapes(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r')
    .replace(/\\0/g, '\0')
    .replace(/\\(['"\\])/g, '$1')
    .replace(/\\x([0-9a-fA-F]{1,2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;

  const push = (type: Token['type'], value: string, pos: number) => {
    tokens.push({ type, value, line, pos });
  };

  while (i < source.length) {
    const ch = source[i];

    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const startLine = line;
      i += 2;
      let closed = false;
      while (i < source.length) {
        if (source[i] === '\n') line += 1;
        if (source[i] === '*' && source[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) throw new CScopeError('Commentaire non fermé.', startLine, 'lexe');
      continue;
    }
    if (ch === '#') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      const startLine = line;
      i += 1;
      let raw = '';
      let closed = false;
      while (i < source.length) {
        if (source[i] === '\\') {
          raw += source[i] + (source[i + 1] ?? '');
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          closed = true;
          break;
        }
        if (source[i] === '\n') line += 1;
        raw += source[i];
        i += 1;
      }
      if (!closed) throw new CScopeError('Chaîne ou caractère non fermé.', startLine, 'lexe');
      push(quote === '"' ? 'string' : 'char', decodeEscapes(raw), start);
      continue;
    }

    if (/[0-9]/.test(ch)) {
      const start = i;
      if (ch === '0' && /[xX]/.test(source[i + 1] ?? '')) {
        i += 2;
        while (/[0-9a-fA-F]/.test(source[i] ?? '')) i += 1;
      } else {
        while (/[0-9]/.test(source[i] ?? '')) i += 1;
        if (source[i] === '.' && /[0-9]/.test(source[i + 1] ?? '')) {
          i += 1;
          while (/[0-9]/.test(source[i] ?? '')) i += 1;
        }
      }
      push('number', source.slice(start, i), start);
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (/[A-Za-z0-9_]/.test(source[i] ?? '')) i += 1;
      const value = source.slice(start, i);
      push(KEYWORDS.has(value) ? 'keyword' : 'ident', value, start);
      continue;
    }

    const multi = MULTI_PUNCT.find((p) => source.startsWith(p, i));
    if (multi) {
      push('punct', multi, i);
      i += multi.length;
      continue;
    }

    if ('+-*/%=&|!<>,;(){}[]:.?~^'.includes(ch)) {
      push('punct', ch, i);
      i += 1;
      continue;
    }

    throw new CScopeError(`Caractère inattendu « ${ch} ».`, line, 'lexe');
  }

  tokens.push({ type: 'eof', value: '<fin>', line, pos: source.length });
  return tokens;
}
