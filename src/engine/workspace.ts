export interface WorkspaceFile {
  id: string;
  kind: 'file';
  name: string;
  code: string;
  exampleId?: string;
}

export interface WorkspaceFolder {
  id: string;
  kind: 'folder';
  name: string;
  expanded: boolean;
  children: WorkspaceEntry[];
}

export type WorkspaceEntry = WorkspaceFile | WorkspaceFolder;

export interface WorkspaceState {
  entries: WorkspaceEntry[];
  activeId: string | null;
}

export interface WorkspaceExample {
  id: string;
  label: string;
  code: string;
}

export function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function defaultWorkspace(examples: WorkspaceExample[]): WorkspaceState {
  const files: WorkspaceFile[] = examples.map((example) => ({
    id: `exemple-${example.id}`,
    kind: 'file',
    name: `${example.label}.c`,
    code: example.code,
    exampleId: example.id,
  }));
  const folder: WorkspaceFolder = {
    id: 'dossier-exemples',
    kind: 'folder',
    name: 'Exemples',
    expanded: true,
    children: files,
  };
  return { entries: [folder], activeId: files[0]?.id ?? null };
}

export function findEntry(entries: WorkspaceEntry[], id: string): WorkspaceEntry | null {
  for (const entry of entries) {
    if (entry.id === id) return entry;
    if (entry.kind === 'folder') {
      const found = findEntry(entry.children, id);
      if (found) return found;
    }
  }
  return null;
}

export function findFolder(entries: WorkspaceEntry[], id: string): WorkspaceFolder | null {
  const entry = findEntry(entries, id);
  return entry?.kind === 'folder' ? entry : null;
}

export function findParentId(entries: WorkspaceEntry[], id: string): string | null {
  for (const entry of entries) {
    if (entry.kind === 'folder') {
      if (entry.children.some((child) => child.id === id)) return entry.id;
      const found = findParentId(entry.children, id);
      if (found !== null) return found;
    }
  }
  return null;
}

export function mapEntry(
  entries: WorkspaceEntry[],
  id: string,
  update: (entry: WorkspaceEntry) => WorkspaceEntry,
): WorkspaceEntry[] {
  return entries.map((entry) => {
    if (entry.id === id) return update(entry);
    if (entry.kind === 'folder') {
      return { ...entry, children: mapEntry(entry.children, id, update) };
    }
    return entry;
  });
}

export function addEntry(
  entries: WorkspaceEntry[],
  parentId: string | null,
  entry: WorkspaceEntry,
): WorkspaceEntry[] {
  if (parentId === null) return [...entries, entry];
  return mapEntry(entries, parentId, (parent) =>
    parent.kind === 'folder' ? { ...parent, expanded: true, children: [...parent.children, entry] } : parent,
  );
}

export function removeEntry(entries: WorkspaceEntry[], id: string): WorkspaceEntry[] {
  return entries
    .filter((entry) => entry.id !== id)
    .map((entry) =>
      entry.kind === 'folder' ? { ...entry, children: removeEntry(entry.children, id) } : entry,
    );
}

export function listFiles(entries: WorkspaceEntry[]): WorkspaceFile[] {
  return entries.flatMap((entry) =>
    entry.kind === 'file' ? [entry] : listFiles(entry.children),
  );
}

export function uniqueName(entries: WorkspaceEntry[], parentId: string | null, base: string): string {
  const siblings = parentId === null
    ? entries
    : findFolder(entries, parentId)?.children ?? [];
  const used = new Set(siblings.map((entry) => entry.name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const extension = dot > 0 ? base.slice(dot) : '';
  let index = 2;
  let candidate = `${stem}-${index}${extension}`;
  while (used.has(candidate.toLowerCase())) {
    index += 1;
    candidate = `${stem}-${index}${extension}`;
  }
  return candidate;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseEntry(value: unknown): WorkspaceEntry | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  if (value.kind === 'file' && typeof value.code === 'string') {
    return {
      id: value.id,
      kind: 'file',
      name: value.name,
      code: value.code,
      ...(typeof value.exampleId === 'string' ? { exampleId: value.exampleId } : {}),
    };
  }
  if (value.kind === 'folder') {
    const children = Array.isArray(value.children)
      ? value.children.map(parseEntry).filter((entry): entry is WorkspaceEntry => entry !== null)
      : [];
    return {
      id: value.id,
      kind: 'folder',
      name: value.name,
      expanded: value.expanded === true,
      children,
    };
  }
  return null;
}

export function readWorkspace(value: unknown, examples: WorkspaceExample[]): WorkspaceState {
  if (!isRecord(value) || !Array.isArray(value.entries)) return defaultWorkspace(examples);
  const entries = value.entries.map(parseEntry).filter((entry): entry is WorkspaceEntry => entry !== null);
  if (entries.length === 0) return defaultWorkspace(examples);
  const files = listFiles(entries);
  const activeId = typeof value.activeId === 'string' && files.some((file) => file.id === value.activeId)
    ? value.activeId
    : files[0]?.id ?? null;
  return { entries, activeId };
}
