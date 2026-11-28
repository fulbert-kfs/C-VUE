import { describe, expect, it } from 'vitest';
import { EXAMPLES } from './examples';
import { runProgram } from './interpreter';
import { buildVisualScene, type VisualNode, type VisualScene } from './visual';

function finalStep(id: string) {
  const example = EXAMPLES.find((item) => item.id === id)!;
  const result = runProgram(example.code);
  expect(result.error).toBeUndefined();
  return result.steps[result.steps.length - 1];
}

function sceneFor(code: string): VisualScene {
  const result = runProgram(code);
  expect(result.error).toBeUndefined();
  return buildVisualScene(result.steps[result.steps.length - 1]);
}

function overlaps(a: VisualNode, b: VisualNode): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

function expectNoOverlap(scene: VisualScene, kinds: VisualNode['kind'][]): void {
  const nodes = scene.nodes.filter((node) => kinds.includes(node.kind));
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      expect(overlaps(nodes[i], nodes[j]), `${nodes[i].id} et ${nodes[j].id} se chevauchent`).toBe(false);
    }
  }
}

function recordWithValue(scene: VisualScene, value: string): VisualNode {
  const node = scene.nodes.find((candidate) =>
    candidate.kind === 'record' && candidate.slots.some((slot) => slot.valueText === value));
  if (!node) throw new Error(`Cellule avec la valeur ${value} introuvable.`);
  return node;
}

const SHARED_TAIL = String.raw`typedef struct Node {
  int value;
  struct Node* next;
} Node;

int main() {
  Node* tail = malloc(sizeof(Node));
  tail->value = 10;
  tail->next = NULL;
  Node* left = malloc(sizeof(Node));
  left->value = 20;
  left->next = tail;
  Node* right = malloc(sizeof(Node));
  right->value = 30;
  right->next = tail;
  return 0;
}
`;

const CYCLE = String.raw`typedef struct Node {
  struct Node* next;
} Node;

int main() {
  Node* a = malloc(sizeof(Node));
  Node* b = malloc(sizeof(Node));
  a->next = b;
  b->next = a;
  return 0;
}
`;

describe('scène visuelle', () => {
  it('représente b -> [20|next] -> [10|NULL]', () => {
    const scene = buildVisualScene(finalStep('list'));
    expect(scene.kind).toBe('list');

    const records = scene.nodes.filter((node) => node.kind === 'record' && node.region === 'heap');
    expect(records).toHaveLength(2);

    const values = records.map((node) => node.slots.find((slot) => slot.label === 'value')?.valueText);
    expect(values.sort()).toEqual(['10', '20']);

    const nextEdges = scene.edges.filter((edge) => edge.label === 'next');
    expect(nextEdges).toHaveLength(2);
    expect(scene.nodes.some((node) => node.kind === 'null')).toBe(true);
    expect(scene.nodes.some((node) => node.kind === 'root' && node.title === 'b')).toBe(true);
    expect(scene.summary).toBe('b -> [20|next] -> [10|NULL]');
  });

  it('aligne les nœuds du brief de gauche à droite sans chevauchement', () => {
    const scene = buildVisualScene(finalStep('list'));
    const twenty = recordWithValue(scene, '20');
    const ten = recordWithValue(scene, '10');
    const rootB = scene.nodes.find((node) => node.kind === 'root' && node.title === 'b')!;
    const rootA = scene.nodes.find((node) => node.kind === 'root' && node.title === 'a')!;

    expect(twenty.x + twenty.width).toBeLessThanOrEqual(ten.x);
    expect(twenty.y).toBe(ten.y);
    expect(rootB.x).toBeLessThan(rootA.x);
    expectNoOverlap(scene, ['record', 'root']);

    const nextEdge = scene.edges.find((edge) => edge.fromNodeId === twenty.id && edge.toNodeId === ten.id);
    expect(nextEdge?.label).toBe('next');
    expect(nextEdge?.fromSlotKey).toBe('next');

    expect(scene.edges.some((edge) => edge.fromNodeId === rootB.id && edge.toNodeId === twenty.id)).toBe(true);
    expect(scene.edges.some((edge) => edge.fromNodeId === rootA.id && edge.toNodeId === ten.id)).toBe(true);

    const address = twenty.subtitle.split(' · ')[0];
    const pointerB = scene.nodes.find((node) =>
      node.kind === 'record' && node.title.startsWith('pointeur') && node.title.includes('b')
      && node.slots.some((slot) => slot.valueText === address));
    expect(pointerB).toBeDefined();
    expect(scene.edges.some((edge) =>
      edge.fromNodeId === pointerB!.id && edge.toNodeId === twenty.id && edge.label === 'adresse')).toBe(true);
  });

  it('résume la liste construite en boucle depuis sa tête', () => {
    const scene = buildVisualScene(finalStep('build-list'));
    expect(scene.summary).toBe('head -> [3|next] -> [2|next] -> [1|NULL]');
  });

  it('sépare une liste des variables ordinaires', () => {
    const code = String.raw`typedef struct Node {
  int value;
  struct Node* next;
} Node;

int main() {
  int n = 3;
  Node* a = malloc(sizeof(Node));
  a->value = 10;
  a->next = NULL;
  Node* b = malloc(sizeof(Node));
  b->value = 20;
  b->next = a;
  return 0;
}
`;
    const scene = sceneFor(code);
    expect(scene.kind).toBe('list');
    expect(scene.nodes.some((node) => node.kind === 'root' && node.title === 'n')).toBe(true);
    expectNoOverlap(scene, ['record', 'root']);
  });

  it('donne sa propre cellule au pointeur et relie sa valeur à la cible', () => {
    const code = String.raw`int main() {
  int x = 12;
  int* p = &x;

  printf("x = %d\n", *p);
  return 0;
}
`;
    const scene = sceneFor(code);
    const target = recordWithValue(scene, '12');
    const address = target.subtitle.split(' · ')[0];
    const pointer = scene.nodes.find((node) =>
      node.kind === 'record' && node.title.startsWith('pointeur') && node.slots.some((slot) => slot.valueText === address));
    const rootX = scene.nodes.find((node) => node.kind === 'root' && node.title === 'x');
    const rootP = scene.nodes.find((node) => node.kind === 'root' && node.title === 'p');

    expect(pointer).toBeDefined();
    expect(pointer!.cellId).not.toBe(target.cellId);
    expect(pointer!.slots[0].pointerTargetId).toBe(target.cellId);
    expect(rootX).toBeDefined();
    expect(rootP).toBeDefined();
    expect(rootX!.y + rootX!.height).toBeLessThanOrEqual(target.y);
    expect(rootP!.y + rootP!.height).toBeLessThanOrEqual(pointer!.y);
    expect(scene.edges.some((edge) => edge.fromNodeId === rootP!.id && edge.toNodeId === pointer!.id)).toBe(true);
    expect(pointer!.slots[0].label).toBe('adresse');
    expect(scene.edges.some((edge) =>
      edge.fromNodeId === pointer!.id && edge.toNodeId === target.id && edge.label === 'adresse')).toBe(true);
    expectNoOverlap(scene, ['record', 'root', 'null']);
  });

  it('place deux têtes partageant la même queue sans flèche arrière', () => {
    const scene = sceneFor(SHARED_TAIL);
    expect(scene.kind).toBe('list');
    expectNoOverlap(scene, ['record', 'root']);

    const byId = new Map(scene.nodes.map((node) => [node.id, node]));
    const nextEdges = scene.edges.filter((edge) => edge.label === 'next');
    expect(nextEdges).toHaveLength(3);
    for (const edge of nextEdges) {
      const from = byId.get(edge.fromNodeId)!;
      const to = byId.get(edge.toNodeId)!;
      expect(from.x + from.width).toBeLessThanOrEqual(to.x);
    }
  });

  it('affiche une boucle sans superposer les cellules', () => {
    const scene = sceneFor(CYCLE);
    expect(scene.nodes.filter((node) => node.kind === 'record' && node.region === 'heap')).toHaveLength(2);
    expectNoOverlap(scene, ['record']);
  });

  it('reconnaît un arbre et ses branches', () => {
    const scene = buildVisualScene(finalStep('tree'));
    expect(scene.kind).toBe('tree');
    expect(scene.edges.some((edge) => edge.label === 'left')).toBe(true);
    expect(scene.edges.some((edge) => edge.label === 'right')).toBe(true);
  });

  it('reconnaît un tableau', () => {
    const scene = buildVisualScene(finalStep('array'));
    expect(scene.kind).toBe('array');
    const record = scene.nodes.find((node) => node.kind === 'record');
    expect(record?.slots.map((slot) => slot.label)).toEqual(['[0]', '[1]', '[2]', '[3]', '[4]']);
  });

  it('signale un bloc libéré', () => {
    const scene = buildVisualScene(finalStep('free'));
    expect(scene.nodes.some((node) => node.freed && node.region === 'heap')).toBe(true);
  });

  it('produit une scène vide pour un programme sans variable', () => {
    const scene = sceneFor('int main() {\n  return 0;\n}\n');
    expect(scene.kind).toBe('empty');
    expect(scene.nodes).toHaveLength(0);
  });

  it('ne produit aucune arête fantôme vers une cellule absente', () => {
    const scene = buildVisualScene(finalStep('swap'));
    const ids = new Set(scene.nodes.map((node) => node.id));
    for (const edge of scene.edges) {
      expect(ids.has(edge.fromNodeId)).toBe(true);
      expect(ids.has(edge.toNodeId)).toBe(true);
    }
  });

  it('garde chaque étape des exemples sans chevauchement', () => {
    for (const example of EXAMPLES) {
      const result = runProgram(example.code);
      expect(result.error).toBeUndefined();
      result.steps.forEach((step) => {
        expectNoOverlap(buildVisualScene(step), ['record', 'root', 'null']);
      });
    }
  });
});
