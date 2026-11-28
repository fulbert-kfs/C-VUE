import { describe, expect, it } from 'vitest';
import { applyNodePositions, GRID_ORIGIN, GRID_STEP, gridPoints, resolveNodePosition } from './layoutGrid';
import type { VisualNode } from './visual';

function node(id: string, x: number, y: number, width = 100, height = 40): VisualNode {
  return { id, kind: 'root', cellId: null, x, y, width, height, title: id, subtitle: '', slots: [], changed: false, freed: false, region: 'none' };
}

describe('grille de déplacement', () => {
  it('aligne une position sur la grille', () => {
    const position = resolveNodePosition([node('a', 0, 0)], 'a', { x: 31, y: 52 }, { width: 760, height: 410 });
    expect(position).toEqual({ x: 36, y: 60 });
  });

  it('déplace un nœud vers la case libre la plus proche', () => {
    const nodes = [node('a', 0, 0, 160, 80), node('b', 120, 60, 100, 40)];
    const position = resolveNodePosition(nodes, 'a', { x: 126, y: 64 }, { width: 760, height: 410 });
    const moved = node('a', position.x, position.y, 160, 80);
    const other = nodes[1];

    expect(position.x % GRID_STEP).toBe(GRID_ORIGIN % GRID_STEP);
    expect(moved.x < other.x + other.width && other.x < moved.x + moved.width && moved.y < other.y + other.height && other.y < moved.y + moved.height).toBe(false);
  });

  it('applique les positions enregistrées sans toucher aux arêtes', () => {
    const scene = {
      kind: 'generic' as const,
      nodes: [node('a', 0, 0)],
      edges: [],
      width: 760,
      height: 410,
      summary: 'résumé',
    };
    const moved = applyNodePositions(scene, { a: { x: 108, y: 132 } });

    expect(moved.nodes[0]).toMatchObject({ x: 108, y: 132 });
    expect(moved.edges).toBe(scene.edges);
    expect(moved.height).toBe(410);
    expect(gridPoints(60, 48)).toEqual([
      { x: 12, y: 12 }, { x: 12, y: 36 }, { x: 36, y: 12 }, { x: 36, y: 36 }, { x: 60, y: 12 }, { x: 60, y: 36 },
    ]);
  });

  it('résout une position enregistrée qui entrerait en collision', () => {
    const scene = {
      kind: 'generic' as const,
      nodes: [node('a', 12, 12, 100, 40), node('b', 60, 12, 100, 40)],
      edges: [],
      width: 760,
      height: 410,
      summary: 'résumé',
    };
    const moved = applyNodePositions(scene, { a: { x: 60, y: 12 }, b: { x: 60, y: 12 } });
    const [a, b] = moved.nodes;

    expect(a.x === b.x && a.y === b.y).toBe(false);
    expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false);
  });

  it('agrandit la scène quand une position enregistrée dépasse la zone initiale', () => {
    const scene = {
      kind: 'generic' as const,
      nodes: [node('a', 12, 12)],
      edges: [],
      width: 760,
      height: 410,
      summary: 'résumé',
    };
    const moved = applyNodePositions(scene, { a: { x: 660, y: 348 } });

    expect(moved.nodes[0]).toMatchObject({ x: 660, y: 348 });
    expect(moved.width).toBeGreaterThanOrEqual(840);
    expect(moved.height).toBeGreaterThanOrEqual(464);
  });
});
