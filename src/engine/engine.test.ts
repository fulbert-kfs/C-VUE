import { describe, expect, it } from 'vitest';
import { EXAMPLES } from './examples';
import { runProgram, type RValue } from './interpreter';

function numberValue(value: RValue | undefined): number {
  if (!value || value.kind !== 'number') throw new Error('Valeur numérique attendue.');
  return value.value;
}

function pointerValue(value: RValue | undefined): { cellId: string | null; offset: number } {
  if (!value || value.kind !== 'pointer') throw new Error('Pointeur attendu.');
  return { cellId: value.cellId, offset: value.offset };
}

describe('moteur C Scope', () => {
  it('exécute chaque exemple sans erreur', () => {
    for (const example of EXAMPLES) {
      const result = runProgram(example.code);
      expect(result.error, `${example.id}: ${result.error?.message ?? ''}`).toBeUndefined();
      expect(result.steps.length).toBeGreaterThan(3);
    }
  });

  it('construit la liste du brief avec les bonnes valeurs', () => {
    const result = runProgram(EXAMPLES[0].code);
    const last = result.steps[result.steps.length - 1];
    expect(last.output.join('')).toContain('tete = 20');

    const heap = last.cells.filter((cell) => cell.region === 'heap');
    expect(heap).toHaveLength(2);
    expect(heap.map((cell) => numberValue(cell.slots.value))).toEqual([10, 20]);

    const b = last.variables.find((variable) => variable.name === 'b');
    const a = last.variables.find((variable) => variable.name === 'a');
    expect(b).toBeDefined();
    expect(a).toBeDefined();
    const bPointer = pointerValue(last.cells.find((cell) => cell.id === b!.cellId)!.slots.value);
    const aPointer = pointerValue(last.cells.find((cell) => cell.id === a!.cellId)!.slots.value);
    const bNode = last.cells.find((cell) => cell.id === bPointer.cellId)!;
    expect(pointerValue(bNode.slots.next).cellId).toBe(aPointer.cellId);
  });

  it('suit les affectations et les pointeurs', () => {
    const result = runProgram(EXAMPLES[3].code);
    const last = result.steps[result.steps.length - 1];
    expect(last.output.join('')).toContain('note = 12');
  });

  it('détecte une fuite de mémoire', () => {
    const result = runProgram(EXAMPLES[5].code);
    const last = result.steps[result.steps.length - 1];
    expect(last.warnings.some((warning) => warning.includes('Fuite possible'))).toBe(true);
  });

  it('explique une erreur avec sa ligne', () => {
    const result = runProgram('int main() {\n  int x = unknow;\n  return 0;\n}\n');
    expect(result.error?.line).toBe(2);
    expect(result.steps.at(-1)?.kind).toBe('error');
  });

  it('garde une image cohérente à chaque étape', () => {
    const result = runProgram(EXAMPLES[1].code);
    for (const step of result.steps) {
      for (const variable of step.variables) {
        expect(step.cells.some((cell) => cell.id === variable.cellId)).toBe(true);
      }
    }
  });

  it('refuse une division par zéro au lieu de renvoyer zéro', () => {
    const result = runProgram('int main() {\n  int x = 1 / 0;\n  return 0;\n}\n');
    expect(result.error?.line).toBe(2);
    expect(result.error?.message).toContain('Division par zéro');
  });

  it('refuse un membre inexistant au lieu de lire une valeur par défaut', () => {
    const result = runProgram(String.raw`typedef struct Node {
  int value;
} Node;

int main() {
  Node n;
  printf("%d\n", n.missing);
  return 0;
}
`);
    expect(result.error?.line).toBe(7);
    expect(result.error?.message).toContain('n’existe pas');
  });

  it('refuse une structure inconnue dans sizeof', () => {
    const result = runProgram('int main() {\n  struct Missing* p = malloc(sizeof(struct Missing));\n  return 0;\n}\n');
    expect(result.error?.line).toBe(2);
    expect(result.error?.message).toContain('Structure');
  });
});
