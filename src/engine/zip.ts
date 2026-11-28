import type { WorkspaceEntry } from './workspace';

export interface ArchiveEntry {
  name: string;
  bytes: Uint8Array;
  directory?: boolean;
}

const encoder = new TextEncoder();
let crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  crcTable = table;
  return table;
}

export function crc32(bytes: Uint8Array): number {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function safeSegment(name: string, fallback: string): string {
  const cleaned = name
    .replace(/\\/g, '/')
    .replace(/^[a-zA-Z]:\/?/, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .split('/')
    .filter((part) => part !== '' && part !== '.' && part !== '..')
    .join('/');
  return cleaned || fallback;
}

function uniquePath(base: string, used: Set<string>): string {
  const key = base.toLowerCase();
  if (!used.has(key)) {
    used.add(key);
    return base;
  }
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const extension = dot > 0 ? base.slice(dot) : '';
  let index = 2;
  let candidate = `${stem}-${index}${extension}`;
  while (used.has(candidate.toLowerCase())) {
    index += 1;
    candidate = `${stem}-${index}${extension}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function isExamplesFolder(entry: WorkspaceEntry): boolean {
  if (entry.kind !== 'folder') return false;
  if (entry.id === 'dossier-exemples') return true;
  return entry.name.toLowerCase() === 'exemples'
    && entry.children.length > 0
    && entry.children.every((child) => child.kind === 'file' && Boolean(child.exampleId));
}

export function projectArchiveEntries(entries: WorkspaceEntry[]): ArchiveEntry[] {
  const archive: ArchiveEntry[] = [];
  const used = new Set<string>();
  const projectEntries = entries.filter((entry) => !isExamplesFolder(entry));

  const walk = (items: WorkspaceEntry[], prefix: string) => {
    items.forEach((item) => {
      const segment = safeSegment(item.name, item.kind === 'folder' ? 'dossier' : 'fichier.c');
      const path = prefix ? `${prefix}/${segment}` : segment;
      if (item.kind === 'folder') {
        const folder = uniquePath(path, used);
        archive.push({ name: `${folder}/`, bytes: new Uint8Array(), directory: true });
        walk(item.children, folder);
        return;
      }
      archive.push({ name: uniquePath(path, used), bytes: encoder.encode(item.code) });
    });
  };

  walk(projectEntries, '');
  return archive;
}

function dosDateTime(value: Date): { time: number; date: number } {
  const year = Math.min(2107, Math.max(1980, value.getFullYear()));
  return {
    time: (value.getHours() << 11) | (value.getMinutes() << 5) | Math.floor(value.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((value.getMonth() + 1) << 5) | value.getDate(),
  };
}

export function buildProjectZip(entries: WorkspaceEntry[], now = new Date()): Uint8Array<ArrayBuffer> {
  const archive = projectArchiveEntries(entries);
  const { time, date } = dosDateTime(now);
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of archive) {
    const name = encoder.encode(entry.name);
    const size = entry.bytes.length;
    const checksum = crc32(entry.bytes);

    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, time, true);
    localView.setUint16(12, date, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, size, true);
    localView.setUint32(22, size, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true);
    local.set(name, 30);
    localParts.push(local, entry.bytes);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, time, true);
    centralView.setUint16(14, date, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, size, true);
    centralView.setUint32(24, size, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, entry.directory ? 0x41ed0010 : 0x81a40000, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centralParts.push(central);

    offset += local.length + size;
  }

  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, archive.length, true);
  endView.setUint16(10, archive.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  const parts = [...localParts, ...centralParts, end];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const zip = new Uint8Array(total);
  let cursor = 0;
  for (const part of parts) {
    zip.set(part, cursor);
    cursor += part.length;
  }
  return zip;
}
