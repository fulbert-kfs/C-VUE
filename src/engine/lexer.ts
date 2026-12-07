import { isSupportedHeader, SUPPORTED_HEADERS } from './libraries';
import type { Token } from './types';

const KEYWORDS = new Set([
  'int', 'char', 'float', 'double', 'void', 'struct', 'typedef', 'const',
  'short', 'long', 'signed', 'unsigned',
  'if', 'else', 'while', 'for', 'return', 'break', 'continue', 'sizeof', 'NULL',
]);

const MULTI_PUNCT = [
  '<<=', '>>=',
  '->', '++', '--', '==', '!=', '<=', '>=', '&&', '||',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
  '<<', '>>',
];

export class CVueError extends Error {
  constructor(
    message: string,
    public line: number,
    public phase: 'lexe' | 'analyse' | 'execution' = 'analyse',
  ) {
    super(message);
    this.name = 'CVueError';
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

  const push = (type: Token['type'], value: string, pos: number, suffix?: string) => {
    tokens.push({ type, value, line, pos, suffix });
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
      if (!closed) throw new CVueError('Commentaire non fermé.', startLine, 'lexe');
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
      if (!closed) throw new CVueError('Chaîne ou caractère non fermé.', startLine, 'lexe');
      push(quote === '"' ? 'string' : 'char', decodeEscapes(raw), start);
      continue;
    }

    if (/[0-9]/.test(ch)) {
      const start = i;
      let numericEnd = 0;
      if (ch === '0' && /[xX]/.test(source[i + 1] ?? '')) {
        i += 2;
        while (/[0-9a-fA-F]/.test(source[i] ?? '')) i += 1;
        numericEnd = i;
        while (/[uUlL]/.test(source[i] ?? '')) i += 1;
      } else {
        while (/[0-9]/.test(source[i] ?? '')) i += 1;
        if (source[i] === '.' && /[0-9]/.test(source[i + 1] ?? '')) {
          i += 1;
          while (/[0-9]/.test(source[i] ?? '')) i += 1;
        }
        if ((source[i] === 'e' || source[i] === 'E') && /[0-9+-]/.test(source[i + 1] ?? '')) {
          i += 1;
          if (/[+-]/.test(source[i] ?? '')) i += 1;
          while (/[0-9]/.test(source[i] ?? '')) i += 1;
        }
        numericEnd = i;
        while (/[uUlLfF]/.test(source[i] ?? '')) i += 1;
      }
      const suffix = source.slice(numericEnd, i);
      push('number', source.slice(start, numericEnd), start, suffix);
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

    throw new CVueError(`Caractère inattendu « ${ch} ».`, line, 'lexe');
  }

  tokens.push({ type: 'eof', value: '<fin>', line, pos: source.length });
  return tokens;
}

/**
 * Les directives sont ignorées par le lexeur pour garder les numéros de ligne
 * alignés avec le code source. On extrait néanmoins les `#include` afin de
 * savoir quelles fonctions de bibliothèque sont disponibles.
 */
export function collectIncludes(source: string): string[] {
  const includes: string[] = [];
  source.split(/\r?\n/).forEach((line, index) => {
    const match = line.match(/^\s*#\s*include\s*([<"])([^>"]+)[>"]/);
    if (!match) return;
    const delim = match[1];
    const header = match[2].trim();
    // Local includes ("file.h") are resolved by the parser when project files are provided.
    // If one remains here unresolved, report it clearly.
    if (delim === '"') {
      if (isSupportedHeader(header)) {
        if (!includes.includes(header)) includes.push(header);
      }
      // Unresolved local includes are ignored here; parser/runner may have already inlined them.
      return;
    }
    if (!isSupportedHeader(header)) {
      throw new CVueError(
        `Bibliothèque « ${header} » non prise en charge. En-têtes disponibles : ${[...SUPPORTED_HEADERS].map((name) => `<${name}>`).join(', ')}.`,
        index + 1,
        'analyse',
      );
    }
    if (!includes.includes(header)) includes.push(header);
  });
  return includes;
}

/** Collecte les macros objet `#define NOM valeur` (les macros à paramètres ne sont pas couvertes). */
export function collectDefines(source: string): Record<string, string> {
  const defines: Record<string, string> = {};
  source.split(/\r?\n/).forEach((line, index) => {
    const match = line.match(/^\s*#\s*define\s+([A-Za-z_]\w*)(\s*)(.*)$/);
    if (!match) return;
    const [, name, spaces, value] = match;
    if (spaces === '' && value.startsWith('(')) {
      throw new CVueError(
        `Les macros à paramètres ne sont pas prises en charge (#define ${name}(...)). Utilisez une macro objet.`,
        index + 1,
        'analyse',
      );
    }
    defines[name] = value.trim();
  });
  return defines;
}

/**
 * Remplace les macros objet dans le code, en ignorant les directives, les chaînes,
 * les caractères et les commentaires. Les numéros de ligne sont préservés.
 */
export function preprocessDefines(source: string, defines: Record<string, string>): string {
  const names = Object.keys(defines);
  if (names.length === 0) return source;

  let current = source;
  for (let pass = 0; pass < 5; pass += 1) {
    let changed = false;
    let next = '';
    let i = 0;
    while (i < current.length) {
      const ch = current[i];

      if (ch === '#' && (i === 0 || current[i - 1] === '\n')) {
        const end = current.indexOf('\n', i);
        next += current.slice(i, end === -1 ? current.length : end);
        i = end === -1 ? current.length : end;
        continue;
      }
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < current.length) {
          if (current[j] === '\\') { j += 2; continue; }
          if (current[j] === ch) { j += 1; break; }
          j += 1;
        }
        next += current.slice(i, j);
        i = j;
        continue;
      }
      if (ch === '/' && (current[i + 1] === '/' || current[i + 1] === '*')) {
        const block = current[i + 1] === '*';
        const end = current.indexOf(block ? '*/' : '\n', i + 2);
        const stop = end === -1 ? current.length : block ? end + 2 : end;
        next += current.slice(i, stop);
        i = stop;
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        let j = i + 1;
        while (j < current.length && /\w/.test(current[j])) j += 1;
        const word = current.slice(i, j);
        if (Object.prototype.hasOwnProperty.call(defines, word)) {
          next += defines[word];
          changed = true;
        } else {
          next += word;
        }
        i = j;
        continue;
      }
      next += ch;
      i += 1;
    }
    current = next;
    if (!changed) break;
  }
  return current;
}
