import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { FolderSimple } from '@phosphor-icons/react';
import { CodeEditor } from './components/CodeEditor';
import { ConsoleOutput } from './components/ConsoleOutput';
import { checkWithGcc } from './engine/compiler';
import { Controls } from './components/Controls';
import { Dialog } from './components/Dialog';
import { FileExplorer } from './components/FileExplorer';
import { Inspector } from './components/Inspector';
import { MacWindow } from './components/MacWindow';
import { MemoryMap } from './components/MemoryMap';
import { MenuBar, type MenuAction } from './components/MenuBar';
import { StructureView } from './components/StructureView';
import { EXAMPLES } from './engine/examples';
import { formatValue, typeName, type RunResult } from './engine/interpreter';
import { safeRun } from './engine/runner';
import { applyNodePositions, type NodePositions, type Point } from './engine/layoutGrid';
import { buildVisualScene } from './engine/visual';
import { clampZoom, DEFAULT_ZOOM, formatZoom, stepZoom, ZOOM_STEPS, type Zoom } from './engine/zoom';
import {
  addEntry,
  defaultWorkspace,
  findEntry,
  findParentId,
  listFiles,
  makeId,
  mapEntry,
  readWorkspace,
  removeEntry,
  uniqueName,
  type WorkspaceFile,
  type WorkspaceState,
} from './engine/workspace';

type Theme = 'light' | 'dark';
type VisualMode = 'structure' | 'memory';
type PositionSets = Record<string, NodePositions>;

const EMPTY_POSITIONS: NodePositions = {};

const STARTER_CODE = `#include <stdio.h>
#include <stdlib.h>

int main() {
  
  printf("Hello world !");
  
  return 0;
}
`;

const STORAGE_PREFIX = 'cvue.';
const LEGACY_STORAGE_PREFIX = 'cscope.';

function readStored(key: string, fallback: string): string {
  try {
    const current = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (current !== null) return current;
    return localStorage.getItem(`${LEGACY_STORAGE_PREFIX}${key}`) ?? fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${key}`, value);
  } catch {
    // Storage can be unavailable in private browsing. The app still works in memory.
  }
}

function readBreakpoints(fileId: string): Set<number> {
  const raw = readStored(`breakpoints.${fileId}`, readStored('breakpoints', '[]'));
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((line): line is number => Number.isInteger(line) && line > 0));
  } catch {
    return new Set();
  }
}

function storeBreakpoints(fileId: string, lines: Set<number>): void {
  store(`breakpoints.${fileId}`, JSON.stringify([...lines].sort((a, b) => a - b)));
}

const DEFAULT_VISUAL_WIDTH = 640;
const MIN_VISUAL_WIDTH = 420;
const MAX_VISUAL_WIDTH = 1120;
const MIN_EDITOR_WIDTH = 320;

function visualWidthLimit(viewportWidth = window.innerWidth): number {
  return Math.min(MAX_VISUAL_WIDTH, Math.max(MIN_VISUAL_WIDTH, viewportWidth - MIN_EDITOR_WIDTH));
}

function clampVisualWidth(value: number, limit = visualWidthLimit()): number {
  if (!Number.isFinite(value)) return Math.min(DEFAULT_VISUAL_WIDTH, limit);
  return Math.round(Math.min(Math.max(value, MIN_VISUAL_WIDTH), limit));
}

function readVisualWidth(): number {
  const value = Number(readStored('visual-width', String(DEFAULT_VISUAL_WIDTH)));
  if (!Number.isFinite(value)) return DEFAULT_VISUAL_WIDTH;
  return Math.round(Math.min(Math.max(value, MIN_VISUAL_WIDTH), MAX_VISUAL_WIDTH));
}

function programKey(code: string, exampleId: string): string {
  let hash = 2166136261;
  for (let index = 0; index < code.length; index += 1) {
    hash ^= code.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${exampleId}:${(hash >>> 0).toString(36)}`;
}

function readPositionSets(): PositionSets {
  try {
    const raw = readStored('positions', '');
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const sets: PositionSets = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const positions: NodePositions = {};
      for (const [id, candidate] of Object.entries(value)) {
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
        const point = candidate as Partial<Point>;
        if (
          typeof point.x === 'number' && Number.isFinite(point.x) &&
          typeof point.y === 'number' && Number.isFinite(point.y)
        ) {
          positions[id] = { x: point.x, y: point.y };
        }
      }
      if (Object.keys(positions).length > 0) sets[key] = positions;
    }
    return sets;
  } catch {
    return {};
  }
}

function decodeShareHash(): { code: string; name: string } | null {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  const encoded = params.get('p');
  if (!encoded) return null;
  try {
    const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const code = new TextDecoder().decode(bytes);
    const name = params.get('n')?.trim() || 'partage.c';
    return { code, name };
  } catch {
    return null;
  }
}

function encodeShare(code: string): string {
  const bytes = new TextEncoder().encode(code);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Lu une seule fois : React StrictMode appelle l’initialiseur d’état deux fois,
// et un second passage ne doit pas perdre le lien partagé déjà consommé.
const initialShare = typeof window === 'undefined' ? null : decodeShareHash();

function loadWorkspace(): WorkspaceState {
  const examples = EXAMPLES.map((example) => ({ id: example.id, label: example.title, code: example.code }));
  const stored = readStored('workspace', '');
  let workspace: WorkspaceState;
  if (stored) {
    try {
      workspace = readWorkspace(JSON.parse(stored) as unknown, examples);
    } catch {
      // A damaged tree falls back to the examples below.
      workspace = defaultWorkspace(examples);
    }
  } else {
    const legacyCode = readStored('code', '');
    const legacyExample = readStored('example', '');
    if (legacyCode || legacyExample) {
      const example = EXAMPLES.find((item) => item.id === legacyExample);
      const file: WorkspaceFile = {
        id: makeId(),
        kind: 'file',
        name: example ? `${example.title}.c` : 'programme.c',
        code: legacyCode || example?.code || STARTER_CODE,
        ...(example ? { exampleId: example.id } : {}),
      };
      workspace = { entries: [...defaultWorkspace(examples).entries, file], activeId: file.id };
    } else {
      workspace = defaultWorkspace(examples);
    }
  }

  const shared = initialShare;
  if (shared) {
    const file: WorkspaceFile = {
      id: makeId(),
      kind: 'file',
      name: uniqueName(workspace.entries, null, shared.name),
      code: shared.code,
    };
    workspace = { entries: addEntry(workspace.entries, null, file), activeId: file.id };
  }
  return workspace;
}

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceState>(loadWorkspace);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>(() => readStored('theme', 'light') === 'dark' ? 'dark' : 'light');
  const [stepIndex, setStepIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [visualMode, setVisualMode] = useState<VisualMode>('structure');
  const [zoom, setZoom] = useState<Zoom>(() => clampZoom(Number(readStored('zoom', String(DEFAULT_ZOOM)))));
  const [breakpoints, setBreakpoints] = useState<Set<number>>(() => new Set());
  const breakpointsRef = useRef(breakpoints);
  breakpointsRef.current = breakpoints;
  const [cursorLine, setCursorLine] = useState(1);
  const [dialog, setDialog] = useState<'examples' | 'help' | null>(null);
  const [toast, setToast] = useState('');
  const [gccStatus, setGccStatus] = useState<'idle' | 'running' | 'ok' | 'error'>('idle');
  const [gccMessage, setGccMessage] = useState('');
  const [panelsOpen, setPanelsOpen] = useState(() => readStored('panels-open', 'true') !== 'false');
  const [explorerVisible, setExplorerVisible] = useState(() => readStored('explorer-visible', 'true') !== 'false');
  const [visualOpen, setVisualOpen] = useState(false);
  const [visualWidth, setVisualWidth] = useState(readVisualWidth);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [positionSets, setPositionSets] = useState<PositionSets>(readPositionSets);
  const visualDrawerRef = useRef<HTMLDivElement | null>(null);
  const explorerRestoreRef = useRef<HTMLButtonElement | null>(null);
  const explorerToggled = useRef(false);
  const visualResizeRef = useRef<{ startX: number; startWidth: number; limit: number } | null>(null);
  const wasVisualOpen = useRef(false);
  const resumeOnInput = useRef(false);
  const visualWidthMax = visualWidthLimit(viewportWidth);
  const effectiveVisualWidth = Math.min(visualWidth, visualWidthMax);

  const activeFile = useMemo<WorkspaceFile | null>(() => {
    const active = workspace.activeId ? findEntry(workspace.entries, workspace.activeId) : null;
    if (active?.kind === 'file') return active;
    return listFiles(workspace.entries)[0] ?? null;
  }, [workspace]);
  const code = activeFile?.code ?? '';
  const exampleId = activeFile?.exampleId ?? 'custom';

  const [programInput, setProgramInput] = useState(() => readStored('program-input', ''));
  const [result, setResult] = useState<RunResult>(() => safeRun(code, programInput));
  const [analyzing, setAnalyzing] = useState(false);
  const workerRef = useRef<Worker | null>(null);
  const runRequestRef = useRef(0);
  const latestRun = useRef({ code, input: programInput });
  latestRun.current = { code, input: programInput };

  const steps = result.steps;
  const safeIndex = Math.min(stepIndex, steps.length - 1);
  const step = steps[safeIndex];
  const layoutKey = useMemo(() => programKey(code, exampleId), [code, exampleId]);
  const nodePositions = positionSets[layoutKey] ?? EMPTY_POSITIONS;
  const baseScene = useMemo(() => buildVisualScene(step), [step]);
  const scene = useMemo(() => applyNodePositions(baseScene, nodePositions), [baseScene, nodePositions]);
  const errorLine = result.error?.line ?? null;
  const needsInput = Boolean(step?.needsInput);
  const hoverInfo = useMemo(() => {
    const cells = new Map(step.cells.map((cell) => [cell.id, cell]));
    const info: Record<string, { type: string; value: string; address: string }> = {};
    for (const variable of step.variables) {
      const cell = cells.get(variable.cellId);
      if (!cell) continue;
      info[variable.name] = {
        type: typeName(variable.type),
        value: cell.type.kind === 'struct' || cell.type.kind === 'array'
          ? cell.address
          : formatValue(cell.slots.value ?? { kind: 'void' }, cells),
        address: cell.address,
      };
    }
    return info;
  }, [step]);

  useEffect(() => {
    try {
      const worker = new Worker(new URL('./engine/runner.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<{ id: number; result: RunResult }>) => {
        if (event.data.id !== runRequestRef.current) return;
        setResult(event.data.result);
        setAnalyzing(false);
      };
      worker.onerror = () => {
        worker.terminate();
        workerRef.current = null;
        setResult(safeRun(latestRun.current.code, latestRun.current.input));
        setAnalyzing(false);
      };
      workerRef.current = worker;
      return () => {
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      workerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const id = ++runRequestRef.current;
    setAnalyzing(true);
    const timer = window.setTimeout(() => {
      if (workerRef.current) workerRef.current.postMessage({ id, code, input: programInput });
      else {
        setResult(safeRun(code, programInput));
        setAnalyzing(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [code, programInput]);

  useEffect(() => {
    store('program-input', programInput);
  }, [programInput]);

  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      store('workspace', JSON.stringify(workspaceRef.current));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [workspace]);

  useEffect(() => {
    const flush = () => store('workspace', JSON.stringify(workspaceRef.current));
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  useEffect(() => {
    if (selectedEntryId && !findEntry(workspace.entries, selectedEntryId)) {
      setSelectedEntryId(null);
    }
  }, [workspace.entries, selectedEntryId]);

  useEffect(() => {
    if (visualOpen) {
      visualDrawerRef.current?.querySelector<HTMLButtonElement>('.window-box-close')?.focus();
    } else if (wasVisualOpen.current) {
      document.querySelector<HTMLButtonElement>('.menu-view-button')?.focus();
    }
    wasVisualOpen.current = visualOpen;
  }, [visualOpen]);

  useEffect(() => {
    setStepIndex(0);
    setPlaying(false);
  }, [activeFile?.id, code]);

  useEffect(() => {
    setBreakpoints(activeFile ? readBreakpoints(activeFile.id) : new Set());
  }, [activeFile?.id]);

  useEffect(() => {
    if (activeFile) storeBreakpoints(activeFile.id, breakpointsRef.current);
  }, [breakpoints]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    store('theme', theme);
  }, [theme]);

  useEffect(() => {
    store('zoom', String(zoom));
  }, [zoom]);

  useEffect(() => {
    store('explorer-visible', String(explorerVisible));
  }, [explorerVisible]);

  useEffect(() => {
    store('panels-open', String(panelsOpen));
  }, [panelsOpen]);

  useEffect(() => {
    if (!explorerToggled.current) {
      explorerToggled.current = true;
      return;
    }
    if (explorerVisible) {
      document.querySelector<HTMLButtonElement>('.file-explorer [aria-label="Masquer l’explorateur"]')?.focus();
    } else {
      explorerRestoreRef.current?.focus();
    }
  }, [explorerVisible]);

  useEffect(() => {
    store('visual-width', String(visualWidth));
  }, [visualWidth]);

  useEffect(() => {
    const onResize = () => {
      setViewportWidth(window.innerWidth);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!playing) return;
    if (safeIndex >= steps.length - 1) {
      setPlaying(false);
      return;
    }
    const timeout = window.setTimeout(() => {
      const next = safeIndex + 1;
      setStepIndex(next);
      if (steps[next].needsInput) {
        resumeOnInput.current = true;
        setPlaying(false);
      } else if (next >= steps.length - 1 || breakpoints.has(steps[next].line ?? -1)) {
        setPlaying(false);
      }
    }, 700 / speed);
    return () => window.clearTimeout(timeout);
  }, [playing, safeIndex, steps, speed, breakpoints]);

  // Une fois la valeur saisie, l’exécution repart toute seule après une courte pause.
  useEffect(() => {
    if (needsInput) {
      resumeOnInput.current = true;
      return;
    }
    if (!resumeOnInput.current) return;
    const timeout = window.setTimeout(() => {
      resumeOnInput.current = false;
      if (safeIndex < steps.length - 1) setPlaying(true);
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [needsInput, safeIndex, steps.length]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(''), 2600);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const togglePlay = useCallback(() => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (safeIndex >= steps.length - 1) setStepIndex(0);
    setPlaying(true);
  }, [playing, safeIndex, steps.length]);

  const stepForward = useCallback(() => {
    setPlaying(false);
    setStepIndex((current) => Math.min(current + 1, steps.length - 1));
  }, [steps.length]);

  const stepBack = useCallback(() => {
    setPlaying(false);
    setStepIndex((current) => Math.max(current - 1, 0));
  }, []);

  const reset = useCallback(() => {
    setPlaying(false);
    setStepIndex(0);
  }, []);

  const runToCursor = useCallback(() => {
    const target = cursorLine;
    const from = safeIndex + (steps[safeIndex]?.line === target ? 1 : 0);
    const next = steps.findIndex((step, index) => index > from && step.line === target);
    setPlaying(false);
    if (next >= 0) {
      setStepIndex(next);
    } else {
      setToast(`Aucune prochaine étape sur la ligne ${target}.`);
    }
  }, [cursorLine, safeIndex, steps]);

  const toggleBreakpoint = useCallback((line: number) => {
    setBreakpoints((current) => {
      const next = new Set(current);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      return next;
    });
  }, []);

  const startVisualResize = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    if (viewportWidth <= 1100) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const layerWidth = visualDrawerRef.current?.parentElement?.getBoundingClientRect().width ?? viewportWidth;
    visualResizeRef.current = {
      startX: event.clientX,
      startWidth: effectiveVisualWidth,
      limit: visualWidthLimit(layerWidth),
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, [effectiveVisualWidth, viewportWidth]);

  const moveVisualResize = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const resize = visualResizeRef.current;
    if (!resize) return;
    const delta = resize.startX - event.clientX;
    setVisualWidth(clampVisualWidth(resize.startWidth + delta, resize.limit));
  }, []);

  const endVisualResize = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!visualResizeRef.current) return;
    visualResizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    document.body.style.removeProperty('cursor');
    document.body.style.removeProperty('user-select');
  }, []);

  const resizeVisualWithKeyboard = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 80 : 24;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
        next = effectiveVisualWidth + step;
        break;
      case 'ArrowRight':
        next = effectiveVisualWidth - step;
        break;
      case 'Home':
        next = MIN_VISUAL_WIDTH;
        break;
      case 'End':
        next = visualWidthMax;
        break;
      default:
        return;
    }
    event.preventDefault();
    setVisualWidth(clampVisualWidth(next, visualWidthMax));
  }, [effectiveVisualWidth, visualWidthMax]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'F9') {
        if (event.target instanceof Element && event.target.closest('.cm-editor')) return;
        event.preventDefault();
        toggleBreakpoint(cursorLine);
        return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        setPanelsOpen((current) => !current);
        return;
      }
      if (event.key === 'Escape' && visualOpen && !dialog) {
        event.preventDefault();
        setVisualOpen(false);
        return;
      }
      const target = event.target;
      if (target instanceof Element && target.closest('.cm-editor')) return;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        togglePlay();
      } else if (event.key === 'F10') {
        event.preventDefault();
        stepForward();
      } else if (event.key === 'F9') {
        event.preventDefault();
        stepBack();
      } else if (event.key === 'F8') {
        event.preventDefault();
        reset();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, stepForward, stepBack, reset, toggleBreakpoint, cursorLine, visualOpen, dialog]);

  const updateCode = useCallback((next: string) => {
    const id = activeFile?.id;
    if (!id) return;
    setWorkspace((current) => ({
      ...current,
      entries: mapEntry(current.entries, id, (entry) =>
        entry.kind === 'file' ? { ...entry, code: next } : entry),
    }));
  }, [activeFile?.id]);

  const openFile = useCallback((id: string) => {
    const entry = findEntry(workspace.entries, id);
    if (entry?.kind !== 'file') return;
    setWorkspace((current) => ({ ...current, activeId: id }));
    setSelectedEntryId(id);
  }, [workspace.entries]);

  const createEntry = useCallback((
    parentId: string | null,
    kind: 'file' | 'folder',
    name?: string,
    options?: { code?: string; exampleId?: string },
  ) => {
    const id = makeId();
    setWorkspace((current) => {
      const base = name?.trim() || (kind === 'file' ? 'nouveau.c' : 'nouveau-dossier');
      const finalName = uniqueName(current.entries, parentId, base);
      const entry = kind === 'file'
        ? { id, kind: 'file' as const, name: finalName, code: options?.code ?? STARTER_CODE, ...(options?.exampleId ? { exampleId: options.exampleId } : {}) }
        : { id, kind: 'folder' as const, name: finalName, expanded: true, children: [] };
      return {
        entries: addEntry(current.entries, parentId, entry),
        activeId: kind === 'file' ? id : current.activeId,
      };
    });
    setSelectedEntryId(id);
  }, []);

  const toggleFolder = useCallback((id: string) => {
    setWorkspace((current) => ({
      ...current,
      entries: mapEntry(current.entries, id, (entry) =>
        entry.kind === 'folder' ? { ...entry, expanded: !entry.expanded } : entry),
    }));
  }, []);

  const renameEntry = useCallback((id: string, name: string) => {
    setWorkspace((current) => {
      const trimmed = name.trim();
      const existing = findEntry(current.entries, id);
      const finalName = existing?.name === trimmed ? trimmed : uniqueName(current.entries, findParentId(current.entries, id), trimmed);
      return {
        ...current,
        entries: mapEntry(current.entries, id, (entry) => ({ ...entry, name: finalName })),
      };
    });
  }, []);

  const deleteEntry = useCallback((id: string) => {
    setWorkspace((current) => {
      const entries = removeEntry(current.entries, id);
      const files = listFiles(entries);
      const keepActive = current.activeId !== id && files.some((file) => file.id === current.activeId);
      return { entries, activeId: keepActive ? current.activeId : files[0]?.id ?? null };
    });
    if (selectedEntryId === id) setSelectedEntryId(null);
  }, [selectedEntryId]);

  const selectExample = useCallback((id: string) => {
    const example = EXAMPLES.find((item) => item.id === id);
    if (!example) return;
    const file = listFiles(workspace.entries).find((item) => item.exampleId === id);
    if (file) openFile(file.id);
    else createEntry(null, 'file', `${example.title}.c`, { code: example.code, exampleId: example.id });
    setDialog(null);
  }, [workspace.entries, openFile, createEntry]);

  const copyCode = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setToast('Code copié dans le presse-papiers.');
    } catch {
      setToast('Copie impossible. Sélectionnez le code dans l’éditeur.');
    }
  }, [code]);

  const shareCode = useCallback(async () => {
    const encoded = encodeShare(code);
    const name = activeFile?.name ?? 'programme.c';
    const url = `${window.location.origin}${window.location.pathname}#p=${encoded}&n=${encodeURIComponent(name)}`;
    try {
      await navigator.clipboard.writeText(url);
      setToast('Lien de partage copié. Il rouvre ce fichier chez votre destinataire.');
    } catch {
      window.location.hash = `p=${encoded}&n=${encodeURIComponent(name)}`;
      setToast('Lien de partage placé dans la barre d’adresse.');
    }
  }, [code, activeFile?.name]);

  const downloadCode = useCallback(() => {
    const blob = new Blob([code], { type: 'text/x-c;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = activeFile?.name ?? 'programme.c';
    anchor.click();
    URL.revokeObjectURL(url);
    setToast('Fichier C téléchargé.');
  }, [code, activeFile?.name]);

  const downloadProject = useCallback(async () => {
    const files = listFiles(workspace.entries);
    if (files.length === 0) {
      setToast('Aucun fichier à télécharger.');
      return;
    }
    try {
      const { buildProjectZip } = await import('./engine/zip');
      const zip = buildProjectZip(workspace.entries);
      const blob = new Blob([zip], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'c-vue-projet.zip';
      anchor.click();
      URL.revokeObjectURL(url);
      setToast('Projet téléchargé au format ZIP.');
    } catch {
      setToast('Impossible de créer l’archive ZIP.');
    }
  }, [workspace.entries]);

  const verifyWithGcc = useCallback(async () => {
    setGccStatus('running');
    setGccMessage('Envoi du fichier actif au compilateur gcc…');
    try {
      const result = await checkWithGcc(code, { stdin: programInput });
      const details = [result.stderr, result.stdout].filter(Boolean).join('\n\n').trim();
      if (result.ok) {
        setGccStatus('ok');
        setGccMessage(details || 'Le programme compile (et s’exécute) sans erreur avec gcc.');
        setToast('gcc : aucune erreur de compilation.');
      } else {
        setGccStatus('error');
        setGccMessage(details || `gcc a signalé une erreur (code ${result.exitCode ?? '?'}).`);
        setToast('gcc a détecté un problème.');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Vérification gcc impossible.';
      setGccStatus('error');
      setGccMessage(
        `${message}\n\nAstuce : la vérification en ligne utilise l’API publique Piston. ` +
        'Si elle est indisponible, utilisez le job CI "gcc-oracle" sur GitHub Actions ou lancez gcc en local.',
      );
      setToast('Vérification gcc indisponible.');
    }
  }, [code, programInput]);

  const handleMenuAction = useCallback((action: MenuAction) => {
    switch (action) {
      case 'new':
        createEntry(null, 'file', 'programme.c');
        break;
      case 'newFile':
        createEntry(
          selectedEntryId && findEntry(workspace.entries, selectedEntryId)?.kind === 'folder'
            ? selectedEntryId
            : selectedEntryId ? findParentId(workspace.entries, selectedEntryId) : null,
          'file',
        );
        break;
      case 'newFolder':
        createEntry(
          selectedEntryId && findEntry(workspace.entries, selectedEntryId)?.kind === 'folder'
            ? selectedEntryId
            : selectedEntryId ? findParentId(workspace.entries, selectedEntryId) : null,
          'folder',
        );
        break;
      case 'explorer':
        setExplorerVisible((current) => !current);
        break;
      case 'examples':
        setDialog('examples');
        break;
      case 'copy':
        void copyCode();
        break;
      case 'share':
        void shareCode();
        break;
      case 'download':
        downloadCode();
        break;
      case 'downloadProject':
        downloadProject();
        break;
      case 'run':
        togglePlay();
        break;
      case 'step':
        stepForward();
        break;
      case 'stepBack':
        stepBack();
        break;
      case 'runToCursor':
        runToCursor();
        break;
      case 'checkGcc':
        void verifyWithGcc();
        break;
      case 'reset':
        reset();
        break;
      case 'panels':
        setPanelsOpen((current) => !current);
        break;
      case 'visualization':
        setVisualOpen((current) => !current);
        break;
      case 'theme':
        setTheme((current) => current === 'light' ? 'dark' : 'light');
        break;
      case 'help':
        setDialog('help');
        break;
    }
  }, [copyCode, shareCode, downloadCode, downloadProject, togglePlay, stepForward, stepBack, runToCursor, verifyWithGcc, reset, createEntry, selectedEntryId, workspace.entries]);

  const handleNodeMove = useCallback((nodeId: string, position: Point) => {
    setPositionSets((current) => {
      const next = {
        ...current,
        [layoutKey]: { ...(current[layoutKey] ?? {}), [nodeId]: position },
      };
      store('positions', JSON.stringify(next));
      return next;
    });
  }, [layoutKey]);

  const resetLayout = useCallback(() => {
    setPositionSets((current) => {
      const next = { ...current };
      delete next[layoutKey];
      store('positions', JSON.stringify(next));
      return next;
    });
    setToast('Disposition du schéma réinitialisée.');
  }, [layoutKey]);

  return (
    <div className="app-shell">
      <MenuBar
        theme={theme}
        onAction={handleMenuAction}
        running={playing}
        panelsOpen={panelsOpen}
        explorerVisible={explorerVisible}
        visualOpen={visualOpen}
      />

      <main className="desktop">
        <div
          className={`workspace ${panelsOpen ? 'has-side-panels' : ''}`}
          inert={visualOpen}
          aria-hidden={visualOpen || undefined}
        >
          <MacWindow
            title={`Éditeur · ${activeFile?.name ?? 'programme.c'}`}
            className="editor-window"
            active
            hideCloseButton
            toolbar={
              <div className="editor-toolbar">
                <label htmlFor="example-select">Exemple</label>
                <select
                  id="example-select"
                  value={exampleId}
                  onChange={(event) => selectExample(event.target.value)}
                >
                  {exampleId === 'custom' ? <option value="custom">Programme libre</option> : null}
                  {EXAMPLES.map((example) => (
                    <option key={example.id} value={example.id}>{example.title}</option>
                  ))}
                </select>
              </div>
            }
          >
            <div className="editor-layout">
              {explorerVisible ? (
                <FileExplorer
                  entries={workspace.entries}
                  activeId={activeFile?.id ?? null}
                  selectedId={selectedEntryId}
                  onSelect={setSelectedEntryId}
                  onClearSelection={() => setSelectedEntryId(null)}
                  onHide={() => setExplorerVisible(false)}
                  onDownloadProject={downloadProject}
                  onOpen={openFile}
                  onCreate={createEntry}
                  onToggle={toggleFolder}
                  onRename={renameEntry}
                  onDelete={deleteEntry}
                />
              ) : (
                <button
                  type="button"
                  ref={explorerRestoreRef}
                  className="explorer-restore"
                  aria-label="Afficher l’explorateur"
                  title="Afficher l’explorateur"
                  onClick={() => setExplorerVisible(true)}
                >
                  <FolderSimple size={15} weight="bold" aria-hidden="true" />
                  <span>Explorer</span>
                </button>
              )}
              <div className="editor-main">
                <CodeEditor
                  code={code}
                  onChange={updateCode}
                  activeLine={step.line}
                  errorLine={errorLine}
                  errorMessage={result.error?.message ?? null}
                  hoverInfo={hoverInfo}
                  breakpoints={breakpoints}
                  onToggleBreakpoint={toggleBreakpoint}
                  onCursorLineChange={setCursorLine}
                  onRun={togglePlay}
                  onStep={stepForward}
                  onStepBack={stepBack}
                  onReset={reset}
                />
                <div className="editor-status">
                  <span>{code.split('\n').length} lignes</span>
                  <span>Ligne {cursorLine}</span>
                  <span>{breakpoints.size} point(s) d’arrêt</span>
                  <span>⌘↵ exécuter · Alt+J panneaux · F9 arrière · F10 avant</span>
                </div>
              </div>
            </div>
          </MacWindow>

          {panelsOpen ? (
            <div className="side-panels">
              <MacWindow
                title="Inspecteur · état courant"
                className="inspector-window side-panel"
                closeLabel="Masquer les panneaux"
                onToggleCollapse={() => setPanelsOpen(false)}
              >
                <Inspector
                  step={step}
                  steps={steps}
                  currentIndex={safeIndex}
                  onSeek={(index) => { setPlaying(false); setStepIndex(index); }}
                  analyzing={analyzing}
                  fileId={activeFile?.id}
                />
              </MacWindow>
              <MacWindow
                title="Sortie · console"
                className="console-window side-panel"
                closeLabel="Masquer les panneaux"
                onToggleCollapse={() => setPanelsOpen(false)}
              >
                <ConsoleOutput
                  output={step.output}
                  input={programInput}
                  onInputChange={setProgramInput}
                  needsInput={needsInput}
                  compiler={{ status: gccStatus, message: gccMessage }}
                  onCheckGcc={verifyWithGcc}
                />
              </MacWindow>
            </div>
          ) : null}
        </div>

        {visualOpen ? (
          <div className="visual-layer" style={{ '--visual-width': `${effectiveVisualWidth}px` } as CSSProperties}>
            <button
              type="button"
              className="visual-scrim"
              aria-label="Fermer la visualisation"
              onClick={() => setVisualOpen(false)}
            />
            <aside
              className="visual-drawer"
              ref={visualDrawerRef}
              aria-label="Visualisation de la mémoire"
            >
              <button
                type="button"
                className="visual-resize-handle"
                role="separator"
                aria-orientation="vertical"
                aria-label="Redimensionner la visualisation"
                aria-valuemin={MIN_VISUAL_WIDTH}
                aria-valuemax={visualWidthMax}
                aria-valuenow={effectiveVisualWidth}
                aria-valuetext={`${effectiveVisualWidth} pixels`}
                onPointerDown={startVisualResize}
                onPointerMove={moveVisualResize}
                onPointerUp={endVisualResize}
                onPointerCancel={endVisualResize}
                onKeyDown={resizeVisualWithKeyboard}
              />
              <MacWindow
                title="Visualisation · mémoire"
                className="visual-window"
                active
                closeLabel="Masquer la visualisation"
                onToggleCollapse={() => setVisualOpen(false)}
                toolbar={
                  <div className="visual-toolbar">
                    <div className="view-switch" role="group" aria-label="Mode de visualisation">
                      <button type="button" aria-pressed={visualMode === 'structure'} onClick={() => setVisualMode('structure')}>Structure</button>
                      <button type="button" aria-pressed={visualMode === 'memory'} onClick={() => setVisualMode('memory')}>Mémoire</button>
                    </div>
                    <span className="scene-summary">{scene.summary}</span>
                    <div className="zoom-control" role="group" aria-label="Zoom de la visualisation">
                      <span className="zoom-label">Zoom</span>
                      <button
                        type="button"
                        className="zoom-button"
                        onClick={() => setZoom((current) => stepZoom(current, -1))}
                        disabled={zoom === ZOOM_STEPS[0]}
                        aria-label="Zoom arrière"
                      >
                        -
                      </button>
                      <span className="zoom-value" aria-live="polite">{formatZoom(zoom)}</span>
                      <button
                        type="button"
                        className="zoom-button"
                        onClick={() => setZoom((current) => stepZoom(current, 1))}
                        disabled={zoom === ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                        aria-label="Zoom avant"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        className="zoom-reset"
                        onClick={() => setZoom(DEFAULT_ZOOM)}
                        disabled={zoom === DEFAULT_ZOOM}
                        aria-label="Réinitialiser le zoom"
                      >
                        100 %
                      </button>
                    </div>
                  </div>
                }
              >
                <Controls
                  index={safeIndex}
                  total={steps.length}
                  playing={playing}
                  speed={speed}
                  onPlayPause={togglePlay}
                  onStep={stepForward}
                  onStepBack={stepBack}
                  onReset={reset}
                  onSeek={(index) => { setPlaying(false); setStepIndex(index); }}
                  onSpeed={setSpeed}
                />
                <div
                  className="visual-body"
                  style={{
                    '--visual-zoom': zoom,
                    '--visual-scale': zoom === 1 ? 'none' : `scale(${zoom})`,
                  } as CSSProperties}
                  role={visualMode === 'memory' && zoom > 1 ? 'region' : undefined}
                  tabIndex={visualMode === 'memory' && zoom > 1 ? 0 : undefined}
                  aria-label={visualMode === 'memory' && zoom > 1 ? 'Zone de carte mémoire défilante' : undefined}
                >
                  {visualMode === 'structure'
                    ? (
                      <StructureView
                        scene={scene}
                        canvas={baseScene}
                        zoom={zoom}
                        onNodeMove={handleNodeMove}
                        onResetLayout={resetLayout}
                      />
                    )
                    : <MemoryMap step={step} history={steps} />}
                </div>
              </MacWindow>
            </aside>
          </div>
        ) : null}
      </main>

      {dialog === 'examples' ? (
        <Dialog title="Exemples" onClose={() => setDialog(null)}>
          <div className="example-list">
            <p className="dialog-intro">Choisissez un programme pour voir la mémoire se construire.</p>
            {EXAMPLES.map((example) => (
              <button
                type="button"
                className="example-option"
                key={example.id}
                onClick={() => selectExample(example.id)}
                aria-current={example.id === exampleId ? 'true' : undefined}
              >
                <strong>{example.title}</strong>
                <span>{example.description}</span>
              </button>
            ))}
          </div>
        </Dialog>
      ) : null}

      {dialog === 'help' ? (
        <Dialog title="Aide" onClose={() => setDialog(null)}>
          <div className="help-content">
            <h3>Raccourcis</h3>
            <dl>
              <dt>⌘ / Ctrl + ↵</dt><dd>Exécuter ou mettre en pause</dd>
              <dt>F10</dt><dd>Pas suivant</dd>
              <dt>F9</dt><dd>Pas précédent</dd>
              <dt>F8</dt><dd>Réinitialiser</dd>
              <dt>Alt+J</dt><dd>Afficher ou masquer les panneaux latéraux</dd>
              <dt>Clic dans la marge du code</dt><dd>Poser ou retirer un point d’arrêt sur la ligne</dd>
              <dt>⌘ / Ctrl + F9</dt><dd>Basculer le point d’arrêt sur la ligne du curseur</dd>
              <dt>Flèches sur un nœud</dt><dd>Déplacer d’un point de la grille</dd>
            </dl>
            <h3>Espace de travail</h3>
            <p>
              L'éditeur occupe tout l'écran. Le bouton en haut à droite ouvre la visualisation dans un
              volet latéral, que l'on referme avec le même bouton, avec la croix du volet, avec
              Échap ou en cliquant hors du volet. Faites glisser son bord gauche pour changer sa
              largeur, ou utilisez les flèches sur la poignée avec Maj pour un pas plus grand. La
              largeur est conservée localement. Alt+J affiche l'inspecteur à gauche et la console
              à droite autour de l'éditeur.
            </p>
            <h3>Fichiers et dossiers</h3>
            <p>
              L'explorateur à gauche de l'éditeur contient les huit exemples. Sélectionnez un dossier,
              puis utilisez les boutons du haut ou le menu d'une ligne pour créer un fichier ou un
              dossier imbriqué. Cliquez sur un fichier pour l'ouvrir, et utilisez le menu d'une
              ligne pour le renommer ou le supprimer. Le code de chaque fichier et l'arborescence sont
              conservés localement.
            </p>
            <h3>Disposition du schéma</h3>
            <p>
              Glissez une case du schéma vers un point de la grille pour la déplacer. Les cases
              s’alignent automatiquement sur la grille et ne se superposent pas. Les positions sont
              conservées localement pour ce programme.
            </p>
            <h3>Zoom de la visualisation</h3>
            <p>
              Les boutons <code>-</code> et <code>+</code> de la barre de visualisation ajustent le
              zoom de 50 % à 200 %. Le bouton <code>100 %</code> revient à la taille d’origine. La
              valeur est conservée localement. Le zoom s’applique au dessin central ; la légende du
              schéma garde sa taille. Quand le dessin agrandi dépasse la fenêtre, faites-le défiler
              horizontalement ou verticalement.
            </p>
            <h3>Sous-ensemble C pris en charge</h3>
            <p>
              Types char, short, int, long, long long, unsigned, float, double, pointeurs, tableaux
              et structures. Déclarations, affectations, conversions explicites, if, while, for,
              return, break, continue, malloc(sizeof(Type)), calloc, free, printf, scanf, macros
              objet, variables const et fonctions définies dans le fichier.
            </p>
            <p>
              Le moteur est un interpréteur pédagogique, pas un compilateur C. Une instruction non
              prise en charge est signalée avec sa ligne, jamais approximée silencieusement.
            </p>
            <h3>Legende</h3>
            <p>
              Les cases pointillées sont sur le tas, les cases unies sur la pile. Une case
              modifiée porte un contour renforcé et un point d’exclamation. Un bloc libéré est
              hachuré et marqué LIBÉRÉ.
            </p>
          </div>
        </Dialog>
      ) : null}

      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </div>
  );
}
