export interface CompilerResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  provider: string;
}

export interface CompareResult {
  ok: boolean;
  interpreterOutput: string;
  referenceOutput: string;
  referenceProvider: string;
  diff: string;
}

type RunProgram = (source: string, input?: string, files?: Record<string, string>) => {
  steps: { output: string[] }[];
  error?: { line: number; message: string };
};

async function localCheck(source: string, files: Record<string, string> = {}, stdin = ''): Promise<CompilerResult> {
  const { parse } = await import('./parser');
  const { runProgram } = (await import('./interpreter')) as unknown as { runProgram: RunProgram };
  try {
    parse(source, files);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const line = (error as { line?: number }).line;
    return {
      ok: false,
      stdout: '',
      stderr: line ? `ligne ${line}: ${message}` : message,
      exitCode: 1,
      provider: 'Vérification locale (navigateur)',
    };
  }

  const result = runProgram(source, stdin, files);
  if (result.error) {
    return {
      ok: false,
      stdout: result.steps[result.steps.length - 1]?.output.join('') ?? '',
      stderr: `ligne ${result.error.line}: ${result.error.message}`,
      exitCode: 1,
      provider: 'Vérification locale (navigateur)',
    };
  }

  return {
    ok: true,
    stdout: result.steps[result.steps.length - 1]?.output.join('') ?? '',
    stderr: '',
    exitCode: 0,
    provider: 'Vérification locale (navigateur)',
  };
}

// Optional client-side WASM compiler (tcc) loaded from CDN. No server owned by us.
// If unavailable, we fall back to local verification.
let wasmCompilerPromise: Promise<null | ((source: string, stdin: string) => Promise<CompilerResult>)> | null = null;

async function loadWasmCompiler(): Promise<null | ((source: string, stdin: string) => Promise<CompilerResult>)> {
  if (wasmCompilerPromise) return wasmCompilerPromise;
  wasmCompilerPromise = (async () => {
    try {
      // @ts-ignore - optional CDN module, may not exist at typecheck time
      const mod = await import(/* @vite-ignore */ 'https://unpkg.com/@astronautlabs/tcc@0.1.2/dist/index.js');
      if (!mod?.Tcc) return null;
      return async (source: string, _stdin: string): Promise<CompilerResult> => {
        const tcc = await mod.Tcc.create();
        try {
          const out = await tcc.compileAndRun(source);
          return { ok: true, stdout: String(out ?? ''), stderr: '', exitCode: 0, provider: 'tcc (WASM, navigateur)' };
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          return { ok: false, stdout: '', stderr: message, exitCode: 1, provider: 'tcc (WASM, navigateur)' };
        }
      };
    } catch {
      return null;
    }
  })();
  return wasmCompilerPromise;
}

/**
 * Vérification côté client (sans serveur).
 * Tente un compilateur C WASM (tcc) si disponible, sinon vérification locale.
 */
export async function checkWithGcc(source: string, files: Record<string, string> = {}, stdin = ''): Promise<CompilerResult> {
  const wasm = await loadWasmCompiler();
  if (wasm && Object.keys(files).length === 0) {
    return wasm(source, stdin);
  }
  return localCheck(source, files, stdin);
}

/** Compare la sortie interpréteur à une référence (sortie attendue). */
export async function compareOutput(source: string, expectedOutput: string, files: Record<string, string> = {}, stdin = ''): Promise<CompareResult> {
  const actual = await localCheck(source, files, stdin);
  const interpreterOutput = actual.stdout;
  const referenceOutput = expectedOutput;
  const ok = actual.ok && interpreterOutput === referenceOutput;
  const diff = ok ? '' : buildDiff(referenceOutput, interpreterOutput, actual.ok ? undefined : actual.stderr);
  return {
    ok,
    interpreterOutput,
    referenceOutput,
    referenceProvider: actual.provider,
    diff,
  };
}

function buildDiff(expected: string, actual: string, error?: string): string {
  const lines: string[] = [];
  if (error) lines.push(`Erreur: ${error}`);
  lines.push('--- attendu');
  lines.push('+++ obtenu (interpréteur)');
  const e = expected.split('\n');
  const a = actual.split('\n');
  const max = Math.max(e.length, a.length);
  for (let i = 0; i < max; i += 1) {
    const el = e[i];
    const al = a[i];
    if (el === al) continue;
    if (el !== undefined) lines.push(`- ${el}`);
    if (al !== undefined) lines.push(`+ ${al}`);
  }
  if (lines.length === 2) lines.push('(aucune différence de lignes, mais les sorties diffèrent)');
  return lines.join('\n');
}
