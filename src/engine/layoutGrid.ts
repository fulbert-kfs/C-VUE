import type { VisualNode, VisualScene } from './visual';

export interface Point {
  x: number;
  y: number;
}

export interface NodePositions {
  [nodeId: string]: Point;
}

export const GRID_STEP = 24;
export const GRID_ORIGIN = 12;
const SEARCH_RADIUS = 40;

function clampSnap(value: number, maximum: number): number {
  const snapped = GRID_ORIGIN + Math.round((value - GRID_ORIGIN) / GRID_STEP) * GRID_STEP;
  return Math.min(maximum, Math.max(GRID_ORIGIN, snapped));
}

function overlaps(a: Point & { width: number; height: number }, b: VisualNode): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

export function resolveNodePosition(
  nodes: VisualNode[],
  nodeId: string,
  desired: Point,
  canvas: { width: number; height: number },
): Point {
  const node = nodes.find((item) => item.id === nodeId);
  if (!node) return { x: desired.x, y: desired.y };

  const maxX = Math.max(GRID_ORIGIN, GRID_ORIGIN + Math.floor((canvas.width - node.width - GRID_ORIGIN) / GRID_STEP) * GRID_STEP);
  const maxY = Math.max(GRID_ORIGIN, GRID_ORIGIN + Math.floor((canvas.height - node.height - GRID_ORIGIN) / GRID_STEP) * GRID_STEP);
  const baseX = clampSnap(desired.x, maxX);
  const baseY = clampSnap(desired.y, maxY);
  const isFree = (x: number, y: number) =>
    !nodes.some((other) => other.id !== nodeId && overlaps({ x, y, width: node.width, height: node.height }, other));

  if (isFree(baseX, baseY)) return { x: baseX, y: baseY };

  for (let radius = 1; radius <= SEARCH_RADIUS; radius += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const x = baseX + dx * GRID_STEP;
        const y = baseY + dy * GRID_STEP;
        if (x < GRID_ORIGIN || x > maxX || y < GRID_ORIGIN || y > maxY) continue;
        if (isFree(x, y)) return { x, y };
      }
    }
  }

  return { x: baseX, y: baseY };
}

export function gridPoints(width: number, height: number): Point[] {
  const points: Point[] = [];
  for (let x = GRID_ORIGIN; x <= width; x += GRID_STEP) {
    for (let y = GRID_ORIGIN; y <= height; y += GRID_STEP) points.push({ x, y });
  }
  return points;
}

export function applyNodePositions(scene: VisualScene, positions: NodePositions): VisualScene {
  if (Object.keys(positions).length === 0) return scene;

  const nodes: VisualNode[] = [];
  for (const node of scene.nodes) {
    const desired = positions[node.id] ?? { x: node.x, y: node.y };
    const remaining = scene.nodes.filter((candidate) => candidate.id === node.id || !positions[candidate.id]);
    const position = resolveNodePosition([...nodes, ...remaining], node.id, desired, scene);
    const placed = { ...node, ...position };
    nodes.push(placed);
  }

  return {
    ...scene,
    nodes,
    width: Math.max(scene.width, ...nodes.map((node) => node.x + node.width + 80)),
    height: Math.max(scene.height, ...nodes.map((node) => node.y + node.height + 76)),
  };
}
