export interface CompilerResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  provider: string;
}

const DEFAULT_PISTON = 'https://emkc.org/api/v2/piston/execute';

export async function checkWithGcc(
  source: string,
  options?: { endpoint?: string; stdin?: string },
): Promise<CompilerResult> {
  const endpoint = options?.endpoint ?? DEFAULT_PISTON;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      language: 'c',
      version: '*',
      files: [{ name: 'main.c', content: source }],
      stdin: options?.stdin ?? '',
      compile_timeout: 10000,
      run_timeout: 3000,
      compile_memory_limit: -1,
      run_memory_limit: -1,
    }),
  });

  if (!response.ok) {
    throw new Error(`Service de compilation indisponible (${response.status}).`);
  }

  const data = (await response.json()) as {
    compile?: { stdout?: string; stderr?: string; code?: number | null };
    run?: { stdout?: string; stderr?: string; code?: number | null };
  };

  const compile = data.compile;
  const compileFailed = Boolean(compile && compile.code !== 0);
  const stage = compileFailed ? compile : data.run;
  const stdout = (stage?.stdout ?? '').trimEnd();
  const stderr = (stage?.stderr ?? '').trimEnd();
  const exitCode = stage?.code ?? null;

  return {
    ok: !compileFailed && exitCode === 0,
    stdout,
    stderr: compileFailed ? `Erreur de compilation (gcc)\n${stderr}`.trim() : stderr,
    exitCode,
    provider: 'Piston (gcc)',
  };
}
