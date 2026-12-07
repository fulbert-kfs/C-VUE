import { describe, expect, it } from 'vitest';
import { EXAMPLES } from './examples';
import { evaluateWatch, runProgram, type RValue } from './interpreter';
import { safeRun } from './runner';

function numberValue(value: RValue | undefined): number {
  if (!value || value.kind !== 'number') throw new Error('Valeur numérique attendue.');
  return value.value;
}

function pointerValue(value: RValue | undefined): { cellId: string | null; offset: number } {
  if (!value || value.kind !== 'pointer') throw new Error('Pointeur attendu.');
  return { cellId: value.cellId, offset: value.offset };
}

describe('moteur C-VUE', () => {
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

  it('évalue les opérateurs bitwise et les affectations composées', () => {
    const result = runProgram(String.raw`int main() {
  int a = 6 & 3;
  int b = 6 | 3;
  int c = 6 ^ 3;
  int d = 1 << 4;
  int e = 32 >> 2;
  int f = ~0;
  a += 2;
  b <<= 1;
  printf("%d %d %d %d %d %d\n", a, b, c, d, e, f);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(result.steps[result.steps.length - 1].output.join('')).toContain('4 14 5 16 8 -1');
  });

  it('évalue l’opérateur ternaire', () => {
    const result = runProgram(String.raw`int main() {
  int x = 5;
  int y = x > 3 ? 10 : 20;
  int z = x < 3 ? 30 : 40;
  printf("%d %d\n", y, z);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(result.steps[result.steps.length - 1].output.join('')).toContain('10 40');
  });

  it('exécute un switch avec fallthrough, break et default', () => {
    const result = runProgram(String.raw`int main() {
  int total = 0;
  switch (2) {
    case 1: total += 1;
    case 2: total += 10;
    case 3: total += 100;
      break;
    case 4: total += 1000;
      break;
    default: total += 10000;
  }
  switch (9) {
    case 1: total += 1;
      break;
    default: total += 50000;
  }
  printf("%d\n", total);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(result.steps[result.steps.length - 1].output.join('')).toContain('50110');
  });

  it('exécute une boucle do…while au moins une fois', () => {
    const result = runProgram(String.raw`int main() {
  int i = 0;
  int sum = 0;
  do {
    i += 1;
    sum += i;
  } while (i < 3);
  printf("%d %d\n", i, sum);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(result.steps[result.steps.length - 1].output.join('')).toContain('3 6');
  });

  it('résout les constantes d’une énumération, y compris explicites', () => {
    const result = runProgram(String.raw`enum Color { RED, GREEN = 5, BLUE };

int main() {
  enum Color c = BLUE;
  printf("%d %d %d %d\n", RED, GREEN, BLUE, c);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(result.steps[result.steps.length - 1].output.join('')).toContain('0 5 6 6');
  });

  it('évalue les espions sur l’état courant', () => {
    const result = runProgram(String.raw`int main() {
  int x = 4;
  int* p = &x;
  return 0;
}
`);
    const last = result.steps[result.steps.length - 1];
    expect(evaluateWatch('x + 1', last)).toEqual({ value: '5' });
    expect(evaluateWatch('*p', last)).toEqual({ value: '4' });
    expect(evaluateWatch('x +', last).error).toBeTruthy();
  });

  it('rejoue les étapes internes des fonctions avec leur pile d’appels', () => {
    const result = runProgram(String.raw`int addition(int a, int b) {
  int somme = a + b;
  return somme;
}

int main() {
  int total = addition(2, 3);
  return total;
}
`);
    expect(result.error).toBeUndefined();
    const inner = result.steps.find((step) => step.frames.some((frame) => frame.name === 'addition'));
    expect(inner).toBeDefined();
    expect(inner!.activeFrameId).toBe(inner!.frames[inner!.frames.length - 1].id);
    expect(inner!.frames.map((frame) => frame.name)).toEqual(['global', 'addition']);
    expect(result.steps[result.steps.length - 1].output).toEqual([]);
  });

  it('résout un #include local depuis les fichiers du projet', () => {
    const files = {
      'main.c': '#include "defs.h"\n#include <stdio.h>\nint main() { printf("%d\\n", VALEUR); return 0; }\n',
      'defs.h': '#define VALEUR 42\n',
    };
    const result = safeRun(files['main.c'], '', files);
    expect(result.error).toBeUndefined();
    expect(result.steps.at(-1)?.output.join('')).toBe('42\n');
  });
});

