import { describe, expect, it } from 'vitest';
import type { WorkspaceEntry } from './workspace';
import { buildProjectZip, crc32, projectArchiveEntries } from './zip';

const decoder = new TextDecoder();

function readArchive(zip: Uint8Array): { names: string[]; contents: Map<string, string> } {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = -1;
  for (let index = zip.length - 22; index >= 0; index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) {
      end = index;
      break;
    }
  }
  expect(end).toBeGreaterThanOrEqual(0);

  const count = view.getUint16(end + 10, true);
  const directoryOffset = view.getUint32(end + 16, true);
  const names: string[] = [];
  const contents = new Map<string, string>();
  let cursor = directoryOffset;

  for (let index = 0; index < count; index += 1) {
    expect(view.getUint32(cursor, true)).toBe(0x02014b50);
    const nameLength = view.getUint16(cursor + 28, true);
    const name = decoder.decode(zip.subarray(cursor + 46, cursor + 46 + nameLength));
    names.push(name);

    const local = view.getUint32(cursor + 42, true);
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    expect(view.getUint16(local + 6, true) & 0x0800).toBe(0x0800);
    expect(view.getUint16(local + 8, true)).toBe(0);
    const dataOffset = local + 30 + view.getUint16(local + 26, true);
    const size = view.getUint32(local + 18, true);
    contents.set(name, decoder.decode(zip.subarray(dataOffset, dataOffset + size)));

    cursor += 46 + nameLength;
  }

  return { names, contents };
}

const workspace: WorkspaceEntry[] = [
  {
    id: 'exemples',
    kind: 'folder',
    name: 'Exemples',
    expanded: true,
    children: [
      { id: 'un', kind: 'file', name: 'liste.c', code: 'int main() {}\n' },
      { id: 'deux', kind: 'file', name: 'liste.c', code: 'int second() {}\n' },
    ],
  },
  { id: 'racine', kind: 'file', name: '../racine.c', code: 'int root() {}\n' },
  { id: 'vide', kind: 'folder', name: 'Vide', expanded: false, children: [] },
];

describe('archive ZIP du projet', () => {
  it('calcule le CRC32 de référence', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('conserve l’arborescence, les dossiers vides et le code des fichiers', () => {
    const { names, contents } = readArchive(buildProjectZip(workspace, new Date(2026, 10, 27)));

    expect(names).toEqual(['Exemples/', 'Exemples/liste.c', 'Exemples/liste-2.c', 'racine.c', 'Vide/']);
    expect(contents.get('Exemples/liste.c')).toBe('int main() {}\n');
    expect(contents.get('Exemples/liste-2.c')).toBe('int second() {}\n');
    expect(contents.get('racine.c')).toBe('int root() {}\n');
    expect(contents.get('Vide/')).toBe('');
  });

  it('exclut le dossier d’exemples fourni avec l’atelier', () => {
    const withExamples: WorkspaceEntry[] = [
      {
        id: 'dossier-exemples',
        kind: 'folder',
        name: 'Exemples',
        expanded: true,
        children: [{ id: 'exemple', kind: 'file', name: 'liste.c', code: '', exampleId: 'list' }],
      },
      { id: 'projet', kind: 'file', name: 'main.c', code: 'int main() {}\n' },
    ];
    expect(projectArchiveEntries(withExamples).map((entry) => entry.name)).toEqual(['main.c']);
  });

  it('assainit les noms de fichiers avant de les archiver', () => {
    expect(projectArchiveEntries([
      { id: 'chemin', kind: 'file', name: 'C:\\projets\\..\\..\\secret.c', code: '' },
      { id: 'vide', kind: 'file', name: '', code: '' },
    ]).map((entry) => entry.name)).toEqual(['projets/secret.c', 'fichier.c']);
  });
});
