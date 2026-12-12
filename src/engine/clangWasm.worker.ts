/// <reference lib="webworker" />

interface WorkerRequest {
  id: number;
  source: string;
  stdin?: string;
  files?: Record<string, string>;
  filename?: string;
}
interface ClangRunResult { ok: boolean; stdout: string; stderr: string; exitCode: number }
interface WorkerResponse { id: number; result?: ClangRunResult; error?: string; progress?: string }

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const CDN = 'https://binji.github.io/wasm-clang';

type MemFS = {
  addFile(path: string, contents: Uint8Array | string): void;
  getFileContents(path: string): Uint8Array;
  hostWrite: (s: string) => void;
  stdinStr: string;
  stdinStrPos: number;
};

type APIType = {
  ready: Promise<void>;
  memfs: MemFS;
  hostWrite: (s: string) => void;
  getModule(name: string): Promise<WebAssembly.Module>;
  run(module: WebAssembly.Module, ...args: string[]): Promise<unknown>;
  link(obj: string, wasm: string): Promise<unknown>;
  compile(options: { input: string; contents: string; obj: string; opt?: string }): Promise<unknown>;
};

let apiPromise: Promise<{ api: APIType; stdout: string[] }> | null = null;

async function loadScript(url: string): Promise<void> {
  const res = await fetch(url, { cache: 'force-cache' });
  if (!res.ok) throw new Error(`Impossible de charger ${url} (${res.status})`);
  const text = await res.text();
  (0, eval)(text + '\n//# sourceURL=' + url);
}

function getGlobalApiCtor(): new (opts: unknown) => APIType {
  const g = globalThis as unknown as { API?: new (opts: unknown) => APIType };
  if (!g.API) throw new Error('API clang wasm introuvable après chargement de shared.js.');
  return g.API;
}

async function getApi(onProgress: (m: string) => void): Promise<{ api: APIType; stdout: string[] }> {
  if (apiPromise) return apiPromise;
  apiPromise = (async () => {
    onProgress('Chargement du runtime Clang WASM…');
    await loadScript(`${CDN}/shared.js`);
    const API = getGlobalApiCtor();
    const stdout: string[] = [];

    const api = new API({
      async readBuffer(filename: string): Promise<ArrayBuffer> {
        onProgress(`Téléchargement ${filename}…`);
        const res = await fetch(`${CDN}/${filename}`, { cache: 'force-cache' });
        if (!res.ok) throw new Error(`Échec téléchargement ${filename} (${res.status})`);
        return res.arrayBuffer();
      },
      async compileStreaming(filename: string): Promise<WebAssembly.Module> {
        onProgress(`Téléchargement ${filename}…`);
        const res = await fetch(`${CDN}/${filename}`, { cache: 'force-cache' });
        if (!res.ok) throw new Error(`Échec téléchargement ${filename} (${res.status})`);
        const bytes = await res.arrayBuffer();
        onProgress(`Compilation ${filename}…`);
        return WebAssembly.compile(bytes);
      },
      hostWrite(s: string) {
        stdout.push(s);
      },
      clang: 'clang',
      lld: 'lld',
      sysroot: 'sysroot.tar',
      memfs: 'memfs',
      showTiming: false,
    });

    await api.ready;
    onProgress('Clang WASM prêt.');
    return { api, stdout };
  })().catch((err) => {
    apiPromise = null;
    throw err;
  });
  return apiPromise;
}

async function compileAndRunC(
  api: APIType,
  stdout: string[],
  source: string,
  files: Record<string, string>,
  stdin: string,
  filename: string,
): Promise<ClangRunResult> {
  stdout.length = 0;
  await api.ready;

  // Write project files into memfs so local #include "..." works.
  for (const [name, content] of Object.entries(files)) {
    api.memfs.addFile(name, content);
  }
  // Ensure the entry source is present under the expected name.
  api.memfs.addFile(filename, source);

  // Configure stdin for the executed program.
  api.memfs.stdinStr = stdin;
  api.memfs.stdinStrPos = 0;

  const input = filename;
  const obj = 'main.o';
  const wasm = 'main.wasm';

  const clang = await api.getModule('clang');
  const commonArgs = [
    '-disable-free',
    '-isysroot', '/',
    '-internal-isystem', '/include',
    '-internal-isystem', '/lib/clang/8.0.1/include',
    '-ferror-limit', '19',
    '-fmessage-length', '120',
  ];
  await api.run(clang, 'clang', '-cc1', '-emit-obj', ...commonArgs, '-O0', '-o', obj, '-x', 'c', input);

  let hasObj = false;
  try {
    api.memfs.getFileContents(obj);
    hasObj = true;
  } catch {
    hasObj = false;
  }
  if (!hasObj) {
    const err = stdout.join('');
    return { ok: false, stdout: '', stderr: err || 'Erreur de compilation (clang).', exitCode: 1 };
  }

  stdout.length = 0;
  await api.link(obj, wasm);
  const wasmBytes = api.memfs.getFileContents(wasm);
  const testMod = await WebAssembly.compile(wasmBytes.buffer as ArrayBuffer);

  // Reset stdin for the actual program run.
  api.memfs.stdinStr = stdin;
  api.memfs.stdinStrPos = 0;
  stdout.length = 0;

  try {
    await api.run(testMod, wasm);
    const out = stdout.join('');
    return { ok: true, stdout: out, stderr: '', exitCode: 0 };
  } catch (e) {
    const out = stdout.join('');
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, stdout: out, stderr: out || message, exitCode: 1 };
  }
}

ctx.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, source, stdin = '', files = {}, filename = 'main.c' } = event.data;
  const progress = (m: string) => ctx.postMessage({ id, progress: m } satisfies WorkerResponse);
  try {
    const { api, stdout } = await getApi(progress);
    progress('Compilation avec clang…');
    const result = await compileAndRunC(api, stdout, source, files, stdin, filename);
    ctx.postMessage({ id, result } satisfies WorkerResponse);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    ctx.postMessage({ id, error: message } satisfies WorkerResponse);
  }
};
