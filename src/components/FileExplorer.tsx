import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import {
  CaretDown,
  CaretLeft,
  CaretRight,
  FileCode,
  Folder,
  FolderOpen,
  DownloadSimple,
  DotsThree,
} from '@phosphor-icons/react';
import { findEntry, findParentId, type WorkspaceEntry } from '../engine/workspace';

interface FileExplorerProps {
  entries: WorkspaceEntry[];
  activeId: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onClearSelection: () => void;
  onHide: () => void;
  onDownloadProject: () => void;
  onOpen: (id: string) => void;
  onCreate: (parentId: string | null, kind: 'file' | 'folder', name?: string) => void;
  onToggle: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}

interface Row {
  entry: WorkspaceEntry;
  depth: number;
  parentId: string | null;
}

interface Draft {
  parentId: string | null;
  kind: 'file' | 'folder';
  value: string;
}

interface Menu {
  id: string;
  x: number;
  y: number;
}

function visibleRows(entries: WorkspaceEntry[], depth = 0, parentId: string | null = null): Row[] {
  return entries.flatMap((entry) => {
    const row = { entry, depth, parentId };
    if (entry.kind === 'folder' && entry.expanded) {
      return [row, ...visibleRows(entry.children, depth + 1, entry.id)];
    }
    return [row];
  });
}

export function FileExplorer({
  entries,
  activeId,
  selectedId,
  onSelect,
  onClearSelection,
  onHide,
  onDownloadProject,
  onOpen,
  onCreate,
  onToggle,
  onRename,
  onDelete,
}: FileExplorerProps) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const treeRef = useRef<HTMLDivElement | null>(null);
  const draftCommitted = useRef(false);
  const renameCommitted = useRef(false);

  const selectedEntry = selectedId ? findEntry(entries, selectedId) : null;
  const targetId = selectedEntry?.kind === 'folder'
    ? selectedEntry.id
    : selectedEntry ? findParentId(entries, selectedEntry.id) : null;

  useEffect(() => {
    if (draft || renaming) inputRef.current?.focus();
  }, [draft, renaming]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = () => setMenu(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menu]);

  const startDraft = (kind: 'file' | 'folder') => {
    setMenu(null);
    draftCommitted.current = false;
    setDraft({ parentId: targetId, kind, value: kind === 'file' ? 'nouveau.c' : 'nouveau-dossier' });
  };

  const commitDraft = () => {
    if (!draft || draftCommitted.current) return;
    draftCommitted.current = true;
    onCreate(draft.parentId, draft.kind, draft.value.trim() || undefined);
    setDraft(null);
  };

  const commitRename = (id: string) => {
    if (!renameCommitted.current && renameValue.trim()) onRename(id, renameValue.trim());
    renameCommitted.current = true;
    setRenaming(null);
  };

  const onRowKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>, entry: WorkspaceEntry) => {
    if (event.key === 'Escape') {
      setMenu(null);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      onSelect(entry.id);
      if (entry.kind === 'folder') onToggle(entry.id);
      else onOpen(entry.id);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const nodes = Array.from(treeRef.current?.querySelectorAll<HTMLElement>('[data-entry-id]') ?? []);
    const index = nodes.findIndex((node) => node.dataset.entryId === entry.id);
    const next = nodes[index + (event.key === 'ArrowDown' ? 1 : -1)];
    next?.focus();
  };

  const openMenu = (event: MouseEvent<HTMLButtonElement>, id: string) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    onSelect(id);
    setMenu({ id, x: Math.min(rect.left, window.innerWidth - 200), y: rect.bottom + 4 });
  };

  const renderDraft = (depth: number) => (
    <div className="explorer-row is-draft" style={{ paddingLeft: 8 + depth * 14 }}>
      {draft?.kind === 'folder' ? <Folder size={14} aria-hidden="true" /> : <FileCode size={14} aria-hidden="true" />}
      <input
        ref={inputRef}
        className="explorer-input"
        aria-label={draft?.kind === 'folder' ? 'Nom du nouveau dossier' : 'Nom du nouveau fichier'}
        value={draft?.value ?? ''}
        onChange={(event) => setDraft((current) => current && { ...current, value: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commitDraft();
          if (event.key === 'Escape') setDraft(null);
        }}
        onBlur={commitDraft}
      />
    </div>
  );

  const renderRow = (row: Row) => {
    const { entry, depth } = row;
    const isFolder = entry.kind === 'folder';
    const selected = entry.id === selectedId;
    const draftHere = draft?.parentId === entry.id && isFolder;
    return (
      <div key={entry.id}>
        <div
          className={`explorer-row ${selected ? 'is-selected' : ''} ${entry.id === activeId ? 'is-active' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          data-entry-id={entry.id}
          role="treeitem"
          aria-level={depth + 1}
          aria-selected={selected}
          aria-expanded={isFolder ? entry.expanded : undefined}
          tabIndex={0}
          onKeyDown={(event) => onRowKeyDown(event, entry)}
          onClick={() => {
            onSelect(entry.id);
            if (isFolder) onToggle(entry.id);
            else onOpen(entry.id);
          }}
        >
          {isFolder ? (
            <button
              type="button"
              className="explorer-toggle"
              aria-label={`${entry.expanded ? 'Replier' : 'Déplier'} ${entry.name}`}
              onClick={(event) => {
                event.stopPropagation();
                onSelect(entry.id);
                onToggle(entry.id);
              }}
            >
              {entry.expanded ? <CaretDown size={12} aria-hidden="true" /> : <CaretRight size={12} aria-hidden="true" />}
            </button>
          ) : <span className="explorer-toggle-spacer" />}
          {isFolder
            ? entry.expanded
              ? <FolderOpen size={14} aria-hidden="true" />
              : <Folder size={14} aria-hidden="true" />
            : <FileCode size={14} aria-hidden="true" />}
          {renaming === entry.id ? (
            <input
              ref={inputRef}
              className="explorer-input"
              aria-label={`Renommer ${entry.name}`}
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitRename(entry.id);
                if (event.key === 'Escape') setRenaming(null);
              }}
              onBlur={() => commitRename(entry.id)}
            />
          ) : (
            <span className="explorer-name">{entry.name}</span>
          )}
          <button
            type="button"
            className="explorer-action"
            aria-label={`Actions pour ${entry.name}`}
            onClick={(event) => openMenu(event, entry.id)}
          >
            <DotsThree size={14} aria-hidden="true" />
          </button>
        </div>
        {draftHere ? renderDraft(depth + 1) : null}
      </div>
    );
  };

  const renderEntries = (items: WorkspaceEntry[], depth = 0): ReactNode[] => items.flatMap((entry) => {
    const row = visibleRows([entry], depth, null)[0];
    return [
      renderRow(row),
      ...(entry.kind === 'folder' && entry.expanded ? renderEntries(entry.children, depth + 1) : []),
    ];
  });

  return (
    <aside className="file-explorer" aria-label="Fichiers du projet">
      <div className="explorer-header">
        <span>Fichiers</span>
        <div className="explorer-header-actions">
          <button
            type="button"
            className="explorer-icon-button"
            aria-label="Masquer l’explorateur"
            title="Masquer l’explorateur"
            onClick={onHide}
          >
            <CaretLeft size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="explorer-icon-button"
            aria-label="Télécharger le projet (.zip)"
            title="Télécharger le projet (.zip)"
            onClick={onDownloadProject}
          >
            <DownloadSimple size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="explorer-icon-button"
            aria-label="Nouveau dossier"
            title="Nouveau dossier"
            onClick={() => startDraft('folder')}
          >
            <Folder size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="explorer-icon-button"
            aria-label="Nouveau fichier"
            title="Nouveau fichier"
            onClick={() => startDraft('file')}
          >
            <FileCode size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div
        className="explorer-tree"
        ref={treeRef}
        role="tree"
        aria-label="Arborescence du projet"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClearSelection();
        }}
      >
        {entries.map((entry) => renderEntries([entry]))}
        {draft?.parentId === null ? renderDraft(0) : null}
      </div>
      {menu ? (
        <div className="explorer-menu" role="menu" onPointerDown={(event) => event.stopPropagation()} style={{ left: menu.x, top: menu.y }}>
          <button type="button" role="menuitem" onClick={() => startDraft('file')}>Nouveau fichier</button>
          <button type="button" role="menuitem" onClick={() => startDraft('folder')}>Nouveau dossier</button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const entry = visibleRows(entries).find((row) => row.entry.id === menu.id)?.entry;
              renameCommitted.current = false;
              setRenaming(menu.id);
              setRenameValue(entry?.name ?? '');
              setMenu(null);
            }}
          >
            Renommer
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onDelete(menu.id);
              setMenu(null);
            }}
          >
            Supprimer
          </button>
        </div>
      ) : null}
    </aside>
  );
}
