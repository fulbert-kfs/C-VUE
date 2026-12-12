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

/**
 * Vérification locale (rapide, sans téléchargement).
 */
export async function checkWithGcc(source: string, files: Record<string, string> = {}, stdin = ''): Promise<CompilerResult> {
  return localCheck(source, files, stdin);
}

/**
 * Compilation/exécution réelle avec Clang/LLVM en WebAssembly (côté client).
 * Les binaires sont téléchargés à la demande depuis un CDN statique puis mis en cache par le navigateur.
 * Aucun serveur applicatif.
 */
export async function checkWithClangWasm(
  source: string,
  files: Record<string, string> = {},
  onProgress?: (message: string) => void,
): Promise<CompilerResult> {
  if (Object.keys(files).length > 0) {
    // Multi-file: merge local includes into one source for the wasm compiler.
    const { parse } = await import('./parser');
    // parse() resolves includes; but we need merged source. Reuse local check for multi-file for now.
    try {
      parse(source, files);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const line = (error as { line?: number }).line;
      return { ok: false, stdout: '', stderr: line ? `ligne ${line}: ${message}` : message, exitCode: 1, provider: 'Clang WASM (pré-traitement)' };
    }
    // Fall back: run through local merged path by using the interpreter's view; simplest is to report.
    onProgress?.('Multi-fichiers: vérification locale (le compilateur WASM mono-fichier sera étendu ensuite).');
    const local = await localCheck(source, files);
    return { ...local, provider: 'Vérification locale (multi-fichiers)' };
  }

  try {
    const { compileAndRunClangWasm } = await import('./clangWasm');
    const result = await compileAndRunClangWasm(source, onProgress);
    return {
      ok: result.ok,
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      provider: 'Clang/LLVM (WASM, navigateur)',
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      stdout: '',
      stderr: `Clang WASM indisponible (${message}).\n\nLa vérification locale reste disponible.`,
      exitCode: null,
      provider: 'Clang/LLVM (WASM)',
    };
  }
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
