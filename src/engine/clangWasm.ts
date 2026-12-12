export interface ClangRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface WorkerRequest {
  id: number;
  source: string;
}

interface WorkerResponse {
  id: number;
  result?: ClangRunResult;
  error?: string;
  progress?: string;
}

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, { resolve: (r: ClangRunResult) => void; reject: (e: Error) => void; onProgress?: (m: string) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./clangWasm.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const msg = event.data;
    if (msg.progress) {
      const entry = pending.get(msg.id);
      entry?.onProgress?.(msg.progress);
      return;
    }
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.error) entry.reject(new Error(msg.error));
    else if (msg.result) entry.resolve(msg.result);
    else entry.reject(new Error('Réponse Clang WASM invalide.'));
  };
  worker.onerror = (err) => {
    const error = new Error(err.message || 'Erreur du worker Clang WASM.');
    for (const [, entry] of pending) entry.reject(error);
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

export function compileAndRunClangWasm(source: string, onProgress?: (m: string) => void): Promise<ClangRunResult> {
  const id = ++nextId;
  const w = getWorker();
  return new Promise<ClangRunResult>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    w.postMessage({ id, source } satisfies WorkerRequest);
  });
}

export function warmClangWasm(): void {
  // no-op for now; worker lazy loads on first request
}
