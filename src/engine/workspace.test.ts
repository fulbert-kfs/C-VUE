import { describe, expect, it } from 'vitest';
import {
  addEntry,
  defaultWorkspace,
  findFolder,
  findParentId,
  listFiles,
  mapEntry,
  readWorkspace,
  removeEntry,
  uniqueName,
  type WorkspaceExample,
  type WorkspaceFile,
} from './workspace';

const examples: WorkspaceExample[] = [
  { id: 'liste', label: 'Liste chaînée', code: 'int main() { return 0; }' },
  { id: 'arbre', label: 'Arbre binaire', code: 'int main() { return 1; }' },
];

function file(id: string, name: string): WorkspaceFile {
  return { id, kind: 'file', name, code: '' };
}

describe('workspace', () => {
  it('initialise les exemples dans un dossier et ouvre le premier fichier', () => {
    const workspace = defaultWorkspace(examples);
    expect(workspace.entries).toHaveLength(1);
    expect(workspace.entries[0]).toMatchObject({ kind: 'folder', name: 'Exemples', expanded: true });
    expect(listFiles(workspace.entries).map((entry) => entry.name)).toEqual([
      'Liste chaînée.c',
      'Arbre binaire.c',
    ]);
    expect(workspace.activeId).toBe('exemple-liste');
  });

  it('ajoute un fichier dans un dossier imbriqué et le rend visible', () => {
    let workspace = defaultWorkspace(examples);
    const nested = { id: 'nested', kind: 'folder' as const, name: 'TP', expanded: false, children: [] };
    workspace = { ...workspace, entries: addEntry(workspace.entries, null, nested) };
    workspace = { ...workspace, entries: addEntry(workspace.entries, 'nested', file('f1', 'main.c')) };
    expect(findFolder(workspace.entries, 'nested')?.expanded).toBe(true);
    expect(listFiles(workspace.entries).map((entry) => entry.id)).toContain('f1');
  });

  it('retrouve le dossier parent d une entrée imbriquée', () => {
    let workspace = defaultWorkspace(examples);
    workspace = { ...workspace, entries: addEntry(workspace.entries, null, { id: 'nested', kind: 'folder', name: 'TP', expanded: true, children: [file('f1', 'main.c')] }) };
    expect(findParentId(workspace.entries, 'f1')).toBe('nested');
    expect(findParentId(workspace.entries, 'nested')).toBeNull();
  });

  it('supprime un dossier et tous ses descendants', () => {
    let workspace = defaultWorkspace(examples);
    workspace = { ...workspace, entries: addEntry(workspace.entries, 'dossier-exemples', { id: 'nested', kind: 'folder', name: 'TP', expanded: true, children: [file('f1', 'main.c')] }) };
    const cleaned = removeEntry(workspace.entries, 'dossier-exemples');
    expect(listFiles(cleaned)).toEqual([]);
  });

  it('met à jour le code et le nom sans toucher aux autres fichiers', () => {
    const workspace = defaultWorkspace(examples);
    const changed = mapEntry(workspace.entries, 'exemple-arbre', (entry) => ({
      ...entry,
      name: 'arbre.c',
      ...(entry.kind === 'file' ? { code: 'int main() { return 2; }' } : {}),
    }));
    const files = listFiles(changed);
    expect(files[1]).toMatchObject({ name: 'arbre.c', code: 'int main() { return 2; }' });
    expect(files[0].code).toBe(examples[0].code);
  });

  it('évite les doublons de noms dans le même dossier', () => {
    const workspace = defaultWorkspace(examples);
    expect(uniqueName(workspace.entries, 'dossier-exemples', 'main.c')).toBe('main.c');
    const withFile = addEntry(workspace.entries, 'dossier-exemples', file('f1', 'main.c'));
    expect(uniqueName(withFile, 'dossier-exemples', 'main.c')).toBe('main-2.c');
    expect(uniqueName(withFile, null, 'main.c')).toBe('main.c');
  });

  it('ignore les entrées invalides et restaure un fichier actif existant', () => {
    const restored = readWorkspace({
      entries: [
        { id: 'folder', kind: 'folder', name: 'TP', expanded: true, children: [file('f1', 'main.c')] },
        { id: 'bad', kind: 'file', name: 'sans code' },
      ],
      activeId: 'f1',
    }, examples);
    expect(restored.entries).toHaveLength(1);
    expect(restored.activeId).toBe('f1');
  });
});
