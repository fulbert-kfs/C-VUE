import { runCached } from './runner';
import type { RunResult } from './interpreter';

interface RunRequest {
  id: number;
  code: string;
  input: string;
  files?: Record<string, string>;
}

interface RunResponse {
  id: number;
  result: RunResult;
}

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<RunRequest>) => void) | null;
  postMessage: (message: RunResponse) => void;
};

scope.onmessage = (event) => {
  const { id, code, input, files } = event.data;
  scope.postMessage({ id, result: runCached(code, input, files ?? {}) });
};
