export interface CompilerResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  provider: string;
}

/**
 * Vérification côté client (sans serveur) : parse + exécution dans l’interpréteur.
 * Ce n’est pas gcc, mais ça détecte les erreurs de syntaxe/sémantique du sous-ensemble supporté.
 * Un vrai compilateur WASM (tcc/clang) pourra être branché ici plus tard sans changer l’UI.
 */
export async function checkWithGcc(source: string): Promise<CompilerResult> {
  const { parse } = await import('./parser');
  const { runProgram } = await import('./interpreter');
  try {
    parse(source);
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

  const result = runProgram(source);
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
