import { CVueError } from './lexer';
import { runProgram, type RunResult, type StepSnapshot } from './interpreter';

/** À incrémenter quand la sémantique de l'interpréteur change, pour invalider le cache. */
export const ENGINE_VERSION = 7;

export function startStep(): StepSnapshot {
  return {
    index: 0,
    line: null,
    explanation: 'Programme chargé. Appuyez sur « Exécuter » ou sur « Suivant ».',
    kind: 'start',
    cells: [],
    frames: [],
    activeFrameId: null,
    variables: [],
    output: [],
    warnings: [],
    changedCellIds: [],
  };
}

export function safeRun(source: string, input = '', files: Record<string, string> = {}): RunResult {
  try {
    return runProgram(source, input, files);
  } catch (error) {
    if (error instanceof CVueError) {
      const prefix = error.phase === 'lexe' ? 'Erreur de lecture' : 'Erreur d’analyse';
      const message = `${prefix} : ${error.message}`;
      const errorStep: StepSnapshot = {
        ...startStep(),
        index: 1,
        line: error.line,
        explanation: message,
        kind: 'error',
        warnings: [message],
      };
      return {
        steps: [startStep(), errorStep],
        error: { line: error.line, message },
      };
    }
    throw error;
  }
}

const cache = new Map<string, RunResult>();
const MAX_CACHE_ENTRIES = 32;

export function runCached(source: string, input = '', files: Record<string, string> = {}): RunResult {
  const filesKey = JSON.stringify(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  const key = `${ENGINE_VERSION}:${source}\u0000${input}\u0000${filesKey}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const result = safeRun(source, input, files);
  cache.set(key, result);
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return result;
}
