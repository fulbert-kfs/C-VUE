import { formatValue, type Cell, type RValue, type StepSnapshot } from './interpreter';

export type VisualNodeKind = 'record' | 'root' | 'null';
export type VisualGraphKind = 'list' | 'tree' | 'array' | 'generic' | 'empty';

export interface VisualSlot {
  key: string;
  label: string;
  valueText: string;
  pointerTargetId: string | null;
  isPointer: boolean;
}

export interface VisualNode {
  id: string;
  kind: VisualNodeKind;
  cellId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  subtitle: string;
  slots: VisualSlot[];
  changed: boolean;
  freed: boolean;
  region: Cell['region'] | 'none';
}

export interface VisualEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  fromSlotKey?: string;
  label: string;
  dashed: boolean;
}

export interface VisualScene {
  kind: VisualGraphKind;
  nodes: VisualNode[];
  edges: VisualEdge[];
  width: number;
  height: number;
  summary: string;
  chain?: string;
}

interface PointerInfo {
  cellId: string | null;
  offset: number;
}

interface RootMeta {
  id: string;
  name: string;
  type: string;
  cellId: string;
  targetCellId: string | null;
}

const CELL_WIDTH = 176;
const HEADER_HEIGHT = 40;
const SLOT_HEIGHT = 24;
const ROW_SPACING = 150;
const COLUMN_SPACING = 228;
const ROOT_WIDTH = 104;
const ROOT_HEIGHT = 40;
const ROOT_GAP = 10;
const ROOT_CLEARANCE = 14;
const NULL_WIDTH = 62;
const NULL_HEIGHT = 34;
const NULL_GAP = 10;
const MIN_Y = 18;

const KIND_RANK: Record<VisualGraphKind, number> = {
  empty: 0,
  generic: 1,
  array: 2,
  tree: 2,
  list: 3,
};

function asPointer(value: RValue | undefined): PointerInfo | null {
  if (!value || value.kind !== 'pointer') return null;
  return { cellId: value.cellId, offset: value.offset };
}

function slotEntries(cell: Cell): Array<{ key: string; label: string; value: RValue }> {
  const keys = Object.keys(cell.slots);
  const sorted = cell.type.kind === 'array'
    ? keys.sort((a, b) => Number(a) - Number(b))
    : keys;
  return sorted.map((key) => ({
    key,
    label: cell.type.kind === 'array' ? `[${key}]` : key,
    value: cell.slots[key],
  }));
}

function pointerText(pointer: PointerInfo, cells: Map<string, Cell>): string {
  if (pointer.cellId === null) return 'NULL';
  const cell = cells.get(pointer.cellId);
  const address = cell?.address ?? '????';
  return pointer.offset ? `${address}+${pointer.offset}` : address;
}

function slotText(value: RValue, cells: Map<string, Cell>): string {
  const pointer = asPointer(value);
  if (pointer) return pointerText(pointer, cells);
  return formatValue(value, cells);
}

function cellTitle(cell: Cell): string {
  if (cell.type.kind === 'array') return `tableau[${cell.type.length}]`;
  if (cell.type.kind === 'struct') return cell.structName ?? cell.type.name;
  if (cell.type.kind === 'pointer') return 'pointeur';
  return cell.type.kind === 'primitive' ? cell.type.name : 'cellule';
}

function graphKind(cell: Cell): VisualGraphKind {
  if (cell.type.kind === 'array') return 'array';
  if ('next' in cell.slots) return 'list';
  if ('left' in cell.slots || 'right' in cell.slots) return 'tree';
  return 'generic';
}

function collectGraph(startId: string, cells: Map<string, Cell>): Set<string> {
  const found = new Set<string>();
  const visit = (id: string) => {
    if (found.has(id) || found.size >= 48) return;
    const cell = cells.get(id);
    if (!cell) return;
    found.add(id);
    for (const entry of slotEntries(cell)) {
      const pointer = asPointer(entry.value);
      if (pointer?.cellId && cells.has(pointer.cellId)) visit(pointer.cellId);
    }
  };
  visit(startId);
  return found;
}

function nextCellId(cell: Cell | undefined, graph?: Set<string>): string | null {
  const pointer = asPointer(cell?.slots.next);
  if (!pointer?.cellId) return null;
  return !graph || graph.has(pointer.cellId) ? pointer.cellId : null;
}

function collectList(startId: string, cells: Map<string, Cell>): Set<string> {
  const found = new Set<string>();
  const seen = new Set<string>();
  let cursor: string | null = startId;
  while (cursor && cells.has(cursor) && !seen.has(cursor)) {
    found.add(cursor);
    seen.add(cursor);
    cursor = nextCellId(cells.get(cursor));
  }
  return found;
}

function layoutList(cells: Map<string, Cell>, listCells: Set<string>, positions: Map<string, { x: number; y: number }>): void {
  const indegree = new Map<string, number>();
  const layer = new Map<string, number>();
  for (const id of listCells) indegree.set(id, 0);

  for (const id of listCells) {
    const next = nextCellId(cells.get(id), listCells);
    if (next && next !== id) indegree.set(next, (indegree.get(next) ?? 0) + 1);
  }

  const queue = Array.from(listCells).filter((id) => indegree.get(id) === 0);
  queue.forEach((id) => layer.set(id, 0));
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    const next = nextCellId(cells.get(id), listCells);
    if (!next || next === id || !indegree.has(next)) continue;
    layer.set(next, Math.max(layer.get(next) ?? 0, (layer.get(id) ?? 0) + 1));
    const remaining = (indegree.get(next) ?? 0) - 1;
    indegree.set(next, remaining);
    if (remaining === 0) queue.push(next);
  }

  let fallbackLayer = Math.max(0, ...Array.from(layer.values()));
  for (const id of listCells) {
    if (layer.has(id)) continue;
    let cursor: string | null = id;
    while (cursor && !layer.has(cursor)) {
      fallbackLayer += 1;
      layer.set(cursor, fallbackLayer);
      cursor = nextCellId(cells.get(cursor), listCells);
    }
  }

  const layerCounts = new Map<number, number>();
  for (const id of listCells) {
    const depth = layer.get(id) ?? 0;
    const slot = layerCounts.get(depth) ?? 0;
    layerCounts.set(depth, slot + 1);
    positions.set(id, { x: 210 + depth * COLUMN_SPACING, y: 158 + slot * ROW_SPACING });
  }
}

function namesForCells(step: StepSnapshot, cells: Map<string, Cell>): Map<string, string[]> {
  const names = new Map<string, string[]>();
  const add = (cellId: string | null, name: string) => {
    if (!cellId || !cells.has(cellId)) return;
    const existing = names.get(cellId) ?? [];
    if (!existing.includes(name)) names.set(cellId, [...existing, name]);
  };
  for (const variable of step.variables) {
    add(variable.cellId, variable.name);
    if (variable.type.kind !== 'pointer') continue;
    const pointer = asPointer(cells.get(variable.cellId)?.slots.value);
    const targetId = pointer?.cellId ?? null;
    if (targetId && cells.get(targetId)?.region === 'heap') add(targetId, variable.name);
  }
  return names;
}

function makeCellNode(
  cell: Cell,
  x: number,
  y: number,
  cells: Map<string, Cell>,
  changed: Set<string>,
  names: Map<string, string[]>,
): VisualNode {
  const entries = slotEntries(cell);
  const slots = entries.map((entry) => {
    const pointer = asPointer(entry.value);
    return {
      key: entry.key,
      label: cell.type.kind === 'pointer' && entry.key === 'value' ? 'adresse' : entry.label,
      valueText: slotText(entry.value, cells),
      pointerTargetId: pointer?.cellId ?? null,
      isPointer: pointer !== null,
    };
  });
  const width = cell.type.kind === 'array'
    ? Math.max(CELL_WIDTH, cell.type.length * 56 + 44)
    : CELL_WIDTH;
  const labels = names.get(cell.id) ?? [];
  const title = cell.freed
    ? 'LIBÉRÉ'
    : labels.length > 0 ? `${cellTitle(cell)} · ${labels.join(', ')}` : cellTitle(cell);
  return {
    id: `cell:${cell.id}`,
    kind: 'record',
    cellId: cell.id,
    x,
    y,
    width,
    height: HEADER_HEIGHT + Math.max(slots.length, 1) * SLOT_HEIGHT + 8,
    title,
    subtitle: `${cell.address} · ${cell.size} o`,
    slots,
    changed: changed.has(cell.id),
    freed: cell.freed,
    region: cell.region,
  };
}

export function slotAnchor(node: VisualNode, slotKey?: string): { x: number; y: number } {
  if (!slotKey || node.kind !== 'record') {
    return { x: node.x + node.width, y: node.y + node.height / 2 };
  }
  const index = Math.max(0, node.slots.findIndex((slot) => slot.key === slotKey));
  return {
    x: node.x + node.width,
    y: node.y + HEADER_HEIGHT + index * SLOT_HEIGHT + SLOT_HEIGHT / 2,
  };
}

export function targetAnchor(node: VisualNode): { x: number; y: number } {
  return { x: node.x, y: node.y + node.height / 2 };
}

function intersects(a: VisualNode, b: VisualNode): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

function markerNode(
  id: string,
  kind: VisualNodeKind,
  x: number,
  y: number,
  width: number,
  height: number,
  title: string,
  subtitle = '',
): VisualNode {
  return { id, kind, cellId: null, x, y, width, height, title, subtitle, slots: [], changed: false, freed: false, region: 'none' };
}

function placeMarker(
  candidates: Array<{ x: number; y: number }>,
  build: (x: number, y: number) => VisualNode,
  nodes: VisualNode[],
): VisualNode {
  for (const { x, y } of candidates) {
    const candidate = build(x, y);
    if (!nodes.some((node) => intersects(candidate, node))) return candidate;
  }

  const base = candidates[0] ?? { x: MIN_Y, y: MIN_Y };
  for (let row = 0; row < 32; row += 1) {
    for (let column = 0; column < 6; column += 1) {
      const candidate = build(base.x + column * 118, base.y + row * 54);
      if (!nodes.some((node) => intersects(candidate, node))) return candidate;
    }
  }
  return build(base.x, base.y);
}

function placeRootAbove(targetNode: VisualNode, root: RootMeta, nodes: VisualNode[]): VisualNode {
  const xCandidates = [
    Math.max(MIN_Y, targetNode.x - 18),
    Math.max(MIN_Y, targetNode.x - ROOT_WIDTH - 14),
    targetNode.x + 18,
  ];
  const candidates: Array<{ x: number; y: number }> = [];
  for (const x of xCandidates) {
    for (let slot = 0; slot < 24; slot += 1) {
      candidates.push({
        x,
        y: targetNode.y - ROOT_CLEARANCE - ROOT_HEIGHT - slot * (ROOT_HEIGHT + ROOT_GAP),
      });
    }
  }
  return placeMarker(candidates, (x, y) => markerNode(root.id, 'root', x, y, ROOT_WIDTH, ROOT_HEIGHT, root.name, root.type), nodes);
}

function listChain(roots: RootMeta[], cells: Map<string, Cell>, listCells: Set<string>): string | null {
  const heads = roots.filter((root) => root.targetCellId && listCells.has(root.targetCellId));
  if (heads.length === 0) return null;

  const targets = new Set<string>();
  for (const id of listCells) {
    const next = nextCellId(cells.get(id), listCells);
    if (next) targets.add(next);
  }
  const head = heads.find((root) => !targets.has(root.targetCellId!)) ?? heads[0];

  const parts: string[] = [head.name];
  const seen = new Set<string>();
  let cursor: string | null = head.targetCellId;
  while (cursor && listCells.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor);
    const cell = cells.get(cursor)!;
    const value = slotEntries(cell).find((entry) => entry.key === 'value');
    const pointer = asPointer(cell.slots.next);
    const nextLabel = pointer?.cellId == null
      ? 'NULL'
      : listCells.has(pointer.cellId) ? 'next' : pointerText(pointer, cells);
    parts.push(`[${value ? slotText(value.value, cells) : '?'}|${nextLabel}]`);
    cursor = pointer?.cellId ?? null;
  }
  return parts.join(' -> ');
}

function summaryFor(kind: VisualGraphKind, roots: number): string {
  switch (kind) {
    case 'list': return `Liste chaînée · ${roots} accès`;
    case 'tree': return `Arbre · ${roots} accès`;
    case 'array': return `Tableau · ${roots} accès`;
    case 'generic': return `Pointeurs et variables · ${roots} accès`;
    case 'empty': return 'Aucune structure à afficher';
  }
}

export function buildVisualScene(step: StepSnapshot): VisualScene {
  const cells = new Map(step.cells.map((cell) => [cell.id, cell]));
  const changed = new Set(step.changedCellIds);
  const names = namesForCells(step, cells);
  const roots: RootMeta[] = [];
  const structTargets = new Set<string>();

  step.variables.forEach((variable, index) => {
    const cell = cells.get(variable.cellId);
    if (!cell) return;
    const id = `root:${variable.name}:${index}`;
    if (variable.type.kind === 'pointer') {
      const pointer = asPointer(cell.slots.value);
      const targetCellId = pointer?.cellId && cells.has(pointer.cellId) ? pointer.cellId : null;
      if (targetCellId && cells.get(targetCellId)?.type.kind === 'struct') {
        structTargets.add(targetCellId);
      }
      roots.push({
        id,
        name: variable.name,
        type: 'pointeur',
        cellId: variable.cellId,
        targetCellId,
      });
      return;
    }
    roots.push({
      id,
      name: variable.name,
      type: variable.type.kind,
      cellId: variable.cellId,
      targetCellId: variable.cellId,
    });
  });

  const positions = new Map<string, { x: number; y: number }>();
  let dominantKind: VisualGraphKind = 'empty';

  const listCells = new Set<string>();
  for (const root of roots) {
    if (!root.targetCellId) continue;
    const start = cells.get(root.targetCellId);
    if (start && graphKind(start) === 'list') {
      collectList(root.targetCellId, cells).forEach((id) => listCells.add(id));
    }
  }
  if (listCells.size > 0) layoutList(cells, listCells, positions);
  const chain = listCells.size > 0 ? listChain(roots, cells, listCells) : null;

  const listMaxY = listCells.size > 0
    ? Math.max(...Array.from(listCells).map((id) => positions.get(id)?.y ?? 158))
    : 0;
  const nonListY = listCells.size > 0 ? listMaxY + ROW_SPACING + 40 : 120;

  const placed: VisualNode[] = Array.from(positions.entries()).flatMap(([id, position]) => {
    const cell = cells.get(id);
    return cell ? [makeCellNode(cell, position.x, position.y, cells, changed, names)] : [];
  });

  /** Place une cellule sur la première position de la grille qui ne chevauche rien. */
  const placeFresh = (id: string): void => {
    const cell = cells.get(id);
    if (!cell) return;
    let chosen = { x: 210, y: nonListY };
    for (let row = 0; row < 32; row += 1) {
      for (let column = 0; column < 6; column += 1) {
        const candidate = { x: 210 + column * COLUMN_SPACING, y: nonListY + row * ROW_SPACING };
        if (candidate.y < MIN_Y) continue;
        const node = makeCellNode(cell, candidate.x, candidate.y, cells, changed, names);
        if (placed.some((other) => intersects(node, other))) continue;
        chosen = candidate;
        row = 32;
        break;
      }
    }
    positions.set(id, chosen);
    placed.push(makeCellNode(cell, chosen.x, chosen.y, cells, changed, names));
  };

  const placementRoots = [...roots].sort((left, right) => {
    const rank = (root: RootMeta) => {
      const cell = root.targetCellId ? cells.get(root.targetCellId) : undefined;
      return cell ? KIND_RANK[graphKind(cell)] : 0;
    };
    return rank(right) - rank(left);
  });

  for (const root of placementRoots) {
    if (!root.targetCellId) continue;
    const start = cells.get(root.targetCellId);
    if (!start) continue;
    const kind = graphKind(start);
    if (KIND_RANK[kind] > KIND_RANK[dominantKind]) dominantKind = kind;

    if (kind === 'list') continue;

    const graph = collectGraph(root.targetCellId, cells);
    const fresh = Array.from(graph).filter((id) => !positions.has(id));

    if (kind === 'array') {
      fresh.forEach(placeFresh);
      continue;
    }

    if (kind === 'tree') {
      let leaf = 0;
      const newIds: string[] = [];
      const place = (id: string, depth: number, stack: Set<string>): number => {
        if (stack.has(id)) return positions.get(id)?.y ?? nonListY - 10;
        const branchStack = new Set(stack).add(id);
        const cell = cells.get(id);
        if (!cell) return nonListY - 10;
        const children = slotEntries(cell)
          .filter((entry) => entry.key === 'left' || entry.key === 'right')
          .map((entry) => asPointer(entry.value)?.cellId)
          .filter((childId): childId is string => !!childId && cells.has(childId) && graph.has(childId));
        const existing = positions.get(id);
        let y: number;
        if (children.length === 0) {
          y = existing?.y ?? nonListY - 10 + leaf++ * 136;
        } else {
          const childYs = children.map((childId) => place(childId, depth + 1, branchStack));
          y = existing?.y ?? childYs.reduce((sum, value) => sum + value, 0) / childYs.length;
        }
        if (!positions.has(id)) {
          positions.set(id, { x: 196 + depth * 238, y });
          newIds.push(id);
        }
        return y;
      };
      place(root.targetCellId, 0, new Set());

      // Un arbre construit pendant un appel peut coexister avec un arbre déjà affiché.
      const treeNodes = () => newIds.flatMap((id) => {
        const cell = cells.get(id);
        const position = positions.get(id);
        return cell && position ? [makeCellNode(cell, position.x, position.y, cells, changed, names)] : [];
      });
      let attempts = 0;
      while (attempts < 12 && treeNodes().some((node) => placed.some((other) => intersects(node, other)))) {
        attempts += 1;
        for (const id of newIds) {
          const position = positions.get(id)!;
          positions.set(id, { x: position.x + COLUMN_SPACING, y: position.y });
        }
      }

      fresh.forEach((id) => {
        const position = positions.get(id);
        if (!position) return;
        const cell = cells.get(id);
        if (cell) placed.push(makeCellNode(cell, position.x, position.y, cells, changed, names));
      });
      continue;
    }

    fresh.forEach(placeFresh);
  }

  for (const root of roots) {
    if (root.targetCellId && !positions.has(root.targetCellId)) {
      positions.set(root.targetCellId, { x: 210, y: nonListY + 8 });
      const cell = cells.get(root.targetCellId);
      if (cell) placed.push(makeCellNode(cell, 210, nonListY + 8, cells, changed, names));
    }
  }

  // Garder visibles les cellules du tas (ex. libérées) qui ne sont plus atteintes
  // par un pointeur, afin que l'utilisateur voie l'état mémoire réel (liste après free).
  const orphanHeap = Array.from(cells.values()).filter((c) => c.region === 'heap' && !positions.has(c.id));
  const orphanListIds = new Set(orphanHeap.filter((c) => graphKind(c) === 'list').map((c) => c.id));
  const pointed = new Set<string>();
  for (const id of orphanListIds) {
    const next = nextCellId(cells.get(id), orphanListIds);
    if (next) pointed.add(next);
  }
  const heads = orphanHeap.filter((c) => orphanListIds.has(c.id) && !pointed.has(c.id)).map((c) => c.id);
  const laidOut = new Set<string>();
  let orphanRowY = nonListY;
  let orphanChain: string | null = null;
  let orphanAllFreed = false;
  for (const head of heads) {
    let cursor: string | null = head;
    let col = 0;
    const rowY = orphanRowY;
    const parts: string[] = [];
    let allFreed = true;
    while (cursor && orphanListIds.has(cursor) && !laidOut.has(cursor) && !positions.has(cursor)) {
      laidOut.add(cursor);
      const cell = cells.get(cursor)!;
      if (!cell.freed) allFreed = false;
      const x = 210 + col * COLUMN_SPACING;
      positions.set(cursor, { x, y: rowY });
      placed.push(makeCellNode(cell, x, rowY, cells, changed, names));
      const value = slotEntries(cell).find((entry) => entry.key === 'value');
      const pointer = asPointer(cell.slots.next);
      const nextLabel = pointer?.cellId == null ? 'NULL' : (orphanListIds.has(pointer.cellId) ? 'next' : pointerText(pointer, cells));
      parts.push(`[${value ? slotText(value.value, cells) : '?'}|${nextLabel}]`);
      col += 1;
      cursor = pointer?.cellId ?? null;
    }
    if (col > 0) {
      orphanRowY += ROW_SPACING;
      if (!orphanChain) { orphanChain = parts.join(' -> '); orphanAllFreed = allFreed; }
      if (dominantKind === 'empty') dominantKind = 'list';
    }
  }
  for (const c of orphanHeap) {
    if (positions.has(c.id)) continue;
    placeFresh(c.id);
  }

  const reserved: VisualNode[] = Array.from(positions.entries()).flatMap(([id, position]) => {
    const cell = cells.get(id);
    return cell ? [makeCellNode(cell, position.x, position.y, cells, changed, names)] : [];
  });

  const unplacedRoots = roots
    .filter((root) => !positions.has(root.cellId) && cells.has(root.cellId))
    .filter((root) => !(root.type === 'pointeur' && root.targetCellId && structTargets.has(root.targetCellId)))
    .sort((a, b) => {
      const targetX = (root: RootMeta) => root.targetCellId ? positions.get(root.targetCellId)?.x ?? 0 : 0;
      return targetX(a) - targetX(b) || a.cellId.localeCompare(b.cellId);
    });

  for (const root of unplacedRoots) {
    const cell = cells.get(root.cellId)!;
    const target = root.targetCellId ? positions.get(root.targetCellId) : undefined;
    const candidates: Array<{ x: number; y: number }> = [];
    if (target) {
      candidates.push(
        { x: target.x, y: target.y + ROW_SPACING },
        { x: target.x + COLUMN_SPACING, y: target.y },
        { x: target.x, y: target.y - ROW_SPACING },
        { x: target.x - COLUMN_SPACING, y: target.y },
      );
    }
    for (let row = 0; row < 32; row += 1) {
      for (let column = 0; column < 6; column += 1) {
        candidates.push({
          x: 210 + column * COLUMN_SPACING,
          y: nonListY + row * ROW_SPACING,
        });
      }
    }

    let chosen = candidates[0];
    for (const candidate of candidates) {
      if (candidate.y < MIN_Y) continue;
      const node = makeCellNode(cell, candidate.x, candidate.y, cells, changed, names);
      if (!reserved.some((other) => intersects(node, other))) {
        chosen = candidate;
        break;
      }
    }
    positions.set(root.cellId, chosen);
    reserved.push(makeCellNode(cell, chosen.x, chosen.y, cells, changed, names));
  }

  const nodes: VisualNode[] = Array.from(positions.entries()).map(([id, position]) => {
    const cell = cells.get(id)!;
    return makeCellNode(cell, position.x, position.y, cells, changed, names);
  });

  const edges: VisualEdge[] = [];
  const nodeByCellId = new Map(nodes.map((node) => [node.cellId, node]));

  for (const node of nodes) {
    if (node.kind !== 'record' || !node.cellId) continue;
    const cell = cells.get(node.cellId);
    if (!cell) continue;
    for (const entry of slotEntries(cell)) {
      const pointer = asPointer(entry.value);
      if (!pointer) continue;
      let targetId: string;
      if (pointer.cellId === null) {
        targetId = `null:${node.id}:${entry.key}`;
        const source = slotAnchor(node, entry.key);
        const baseX = source.x + 84;
        const baseY = source.y - NULL_HEIGHT / 2;
        const candidates: Array<{ x: number; y: number }> = [];
        for (const x of [baseX, source.x + 36, source.x + 132]) {
          for (let slot = 0; slot < 16; slot += 1) {
            candidates.push({ x, y: baseY + slot * (NULL_HEIGHT + NULL_GAP) });
            if (slot > 0) candidates.push({ x, y: baseY - slot * (NULL_HEIGHT + NULL_GAP) });
          }
        }
        nodes.push(placeMarker(
          candidates,
          (x, y) => markerNode(targetId, 'null', x, y, NULL_WIDTH, NULL_HEIGHT, 'NULL'),
          nodes,
        ));
      } else {
        targetId = `cell:${pointer.cellId}`;
        if (!nodeByCellId.has(pointer.cellId)) continue;
      }
      edges.push({
        id: `${node.id}:${entry.key}:${targetId}`,
        fromNodeId: node.id,
        toNodeId: targetId,
        fromSlotKey: entry.key,
        label: cell.type.kind === 'pointer' && entry.key === 'value' ? 'adresse' : entry.label,
        dashed: pointer.cellId !== null && cells.get(pointer.cellId)?.freed === true,
      });
    }
  }

  roots.forEach((root) => {
    const entryCellId = root.targetCellId && structTargets.has(root.targetCellId)
      ? root.targetCellId
      : root.cellId;
    const entryNode = nodeByCellId.get(entryCellId);
    if (!entryNode) return;

    const rootNode = placeRootAbove(entryNode, root, nodes);
    nodes.push(rootNode);
    edges.push({
      id: `${root.id}:entry`,
      fromNodeId: root.id,
      toNodeId: entryNode.id,
      label: '',
      dashed: false,
    });
  });

  const minY = Math.min(...nodes.map((node) => node.y));
  if (minY < MIN_Y) {
    const offset = MIN_Y - minY;
    nodes.forEach((node) => {
      node.y += offset;
    });
  }

  const width = Math.max(760, ...nodes.map((node) => node.x + node.width + 80));
  const height = Math.max(410, ...nodes.map((node) => node.y + node.height + 76));

  const finalChain = chain ?? orphanChain ?? undefined;
  const finalKind = dominantKind === 'empty' && finalChain ? 'list' : dominantKind;
  let summary = summaryFor(finalKind, roots.length);
  if (!chain && orphanChain) {
    summary = orphanAllFreed
      ? `Liste libérée (orpheline) · ${roots.length} accès`
      : `Liste orpheline (tas) · ${roots.length} accès`;
  }
  return {
    kind: finalKind,
    nodes,
    edges,
    width,
    height,
    summary,
    chain: finalChain,
  };
}
