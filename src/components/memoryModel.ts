import { formatValue, type Cell, type StepSnapshot } from '../engine/interpreter';
import { typeName } from '../engine/interpreter';

export interface MemoryField {
  key: string;
  label: string;
  value: string;
  target?: string;
  isNull: boolean;
}

export interface MemoryEntry {
  id: string;
  address: string;
  typeName: string;
  size: number;
  names: string[];
  fields: MemoryField[];
  state: 'changed' | 'freed' | 'stable';
}

export interface MemoryRegion {
  id: Cell['region'];
  title: string;
  caption: string;
  entries: MemoryEntry[];
}

export interface MemoryModel {
  regions: MemoryRegion[];
  total: number;
}

function cellType(cell: Cell): string {
  if (cell.type.kind === 'struct') return cell.structName ?? cell.type.name;
  return typeName(cell.type);
}

function namesForCells(step: StepSnapshot, history: StepSnapshot[]): Map<string, string[]> {
  const names = new Map<string, string[]>();
  const latestTargetByVariable = new Map<string, { id: string | null; region: Cell['region'] | null }>();
  const add = (cellId: string, name: string) => {
    const existing = names.get(cellId) ?? [];
    if (!existing.includes(name)) names.set(cellId, [...existing, name]);
  };

  for (const snapshot of history) {
    const cells = new Map(snapshot.cells.map((cell) => [cell.id, cell]));
    for (const variable of snapshot.variables) {
      add(variable.cellId, variable.name);
      if (variable.type.kind !== 'pointer') continue;

      const pointer = cells.get(variable.cellId)?.slots.value;
      const targetId = pointer?.kind === 'pointer' ? pointer.cellId : null;
      const previous = latestTargetByVariable.get(variable.name)?.id;
      if (previous && previous !== targetId) {
        names.set(previous, (names.get(previous) ?? []).filter((name) => name !== variable.name));
      }
      latestTargetByVariable.set(variable.name, {
        id: targetId,
        region: targetId ? cells.get(targetId)?.region ?? null : null,
      });
    }
  }

  for (const [name, target] of latestTargetByVariable) {
    if (target.id && target.region === 'heap') add(target.id, name);
  }
  for (const cell of step.cells) {
    if (cell.label) add(cell.id, cell.label);
  }
  return names;
}

function fieldValue(
  value: Cell['slots'][string],
  cells: Map<string, Cell>,
  names: Map<string, string[]>,
): Pick<MemoryField, 'value' | 'target' | 'isNull'> {
  if (value.kind !== 'pointer') {
    return { value: formatValue(value, cells), isNull: false };
  }
  if (value.cellId === null) {
    return { value: 'NULL', target: 'aucune variable pointée', isNull: true };
  }
  const target = cells.get(value.cellId);
  const targetNames = names.get(value.cellId) ?? [];
  const offset = value.offset ? `+${value.offset}` : '';
  const description = targetNames.length > 0
    ? `variable pointée ${targetNames.join(', ')}`
    : 'variable pointée anonyme';
  return {
    value: `${target?.address ?? 'adresse inconnue'}${offset}`,
    target: target?.freed ? `${description}, bloc libéré` : description,
    isNull: false,
  };
}

export function buildMemoryModel(step: StepSnapshot, history: StepSnapshot[] = [step]): MemoryModel {
  const cells = new Map(step.cells.map((cell) => [cell.id, cell]));
  const names = namesForCells(step, history);
  const changed = new Set(step.changedCellIds);
  const structPointerCells = new Set<string>();
  for (const variable of step.variables) {
    if (variable.type.kind !== 'pointer') continue;
    const pointer = cells.get(variable.cellId)?.slots.value;
    if (pointer?.kind !== 'pointer' || !pointer.cellId) continue;
    if (cells.get(pointer.cellId)?.type.kind === 'struct') structPointerCells.add(variable.cellId);
  }

  const buildRegion = (id: Cell['region'], title: string, caption: string): MemoryRegion => ({
    id,
    title,
    caption,
    entries: step.cells
      .filter((cell) => cell.region === id && !structPointerCells.has(cell.id))
      .sort((a, b) => parseInt(a.address.slice(2), 16) - parseInt(b.address.slice(2), 16))
      .map((cell) => ({
        id: cell.id,
        address: cell.address,
        typeName: cellType(cell),
        size: cell.size,
        names: names.get(cell.id) ?? [],
        fields: Object.entries(cell.slots).map(([key, value]) => ({
          key,
          label: cell.type.kind === 'pointer' && key === 'value'
            ? 'adresse'
            : cell.type.kind === 'array' ? `[${key}]` : key,
          ...fieldValue(value, cells, names),
        })),
        state: cell.freed ? 'freed' : changed.has(cell.id) ? 'changed' : 'stable',
      })),
  });

  const regions = [
    buildRegion('stack', 'Pile', 'Variables et paramètres visibles'),
    buildRegion('heap', 'Tas', 'Blocs alloués pendant l’exécution'),
  ];

  return { regions, total: regions.reduce((sum, region) => sum + region.entries.length, 0) };
}
