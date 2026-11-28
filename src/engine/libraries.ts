/**
 * Sous-ensemble de bibliothèques reconnu par l'interpréteur pédagogique.
 * Les fonctions sont implémentées dans `interpreter.ts`, ici on garde la
 * liste des en-têtes et les constantes utilisables dans le code C.
 */
export const SUPPORTED_HEADERS = [
  'stdio.h',
  'stdlib.h',
  'string.h',
  'math.h',
  'ctype.h',
  'limits.h',
] as const;

export type SupportedHeader = (typeof SUPPORTED_HEADERS)[number];

const HEADER_SET: ReadonlySet<string> = new Set<string>(SUPPORTED_HEADERS);

export function isSupportedHeader(header: string): header is SupportedHeader {
  return HEADER_SET.has(header);
}

export const HEADER_FUNCTIONS: Record<SupportedHeader, string[]> = {
  'stdio.h': ['printf', 'scanf', 'puts', 'putchar'],
  'stdlib.h': ['malloc', 'calloc', 'free', 'abs', 'labs'],
  'string.h': ['strlen', 'strcmp', 'strcpy', 'strcat'],
  'math.h': ['sqrt', 'pow', 'fabs', 'floor', 'ceil', 'round', 'log', 'exp'],
  'ctype.h': ['isalpha', 'isdigit', 'isalnum', 'isspace', 'tolower', 'toupper'],
  'limits.h': [],
};

export const HEADER_CONSTANTS: Record<SupportedHeader, Record<string, number>> = {
  'stdio.h': { EOF: -1 },
  'stdlib.h': { EXIT_SUCCESS: 0, EXIT_FAILURE: 1 },
  'string.h': {},
  'math.h': { M_E: Math.E, M_PI: Math.PI },
  'ctype.h': {},
  'limits.h': {
    CHAR_BIT: 8,
    CHAR_MAX: 127,
    SCHAR_MAX: 127,
    UCHAR_MAX: 255,
    SHRT_MAX: 32767,
    USHRT_MAX: 65535,
    INT_MAX: 2147483647,
    UINT_MAX: 4294967295,
  },
};

export function normalizeHeader(raw: string): string {
  return raw.trim().replace(/^['"<]|[>'"]$/g, '');
}
