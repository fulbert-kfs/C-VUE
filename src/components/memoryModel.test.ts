import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../engine/examples';
import { runProgram } from '../engine/interpreter';
import { buildMemoryModel } from './memoryModel';

function stepsFor(id: string) {
  const result = runProgram(EXAMPLES.find((example) => example.id === id)!.code);
  expect(result.error).toBeUndefined();
  return result.steps;
}

describe('carte mémoire', () => {
  it('sépare la pile du tas et nomme les cibles des pointeurs', () => {
    const steps = stepsFor('list');
    const model = buildMemoryModel(steps[steps.length - 1], steps);

    expect(model.regions.map((region) => region.id)).toEqual(['stack', 'heap']);
    expect(model.regions[0].entries).toHaveLength(0);
    expect(model.regions[1].entries).toHaveLength(2);

    const heap = model.regions[1].entries;
    const tail = heap.find((entry) => entry.names.includes('a'))!;
    const head = heap.find((entry) => entry.names.includes('b'))!;
    const nextField = head.fields.find((field) => field.label === 'next')!;

    expect(tail.fields.find((field) => field.label === 'value')?.value).toBe('10');
    expect(nextField.value).toBe(tail.address);
    expect(nextField.target).toContain('a');
    expect(tail.fields.find((field) => field.label === 'next')?.target).toBe('aucune variable pointée');
  });

  it('garde le pointeur sur sa propre cellule avec l’adresse de la cible', () => {
    const result = runProgram(String.raw`int main() {
  int x = 12;
  int* p = &x;

  printf("x = %d\n", *p);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    const steps = result.steps;
    const model = buildMemoryModel(steps[steps.length - 1], steps);
    const stack = model.regions[0].entries;
    const x = stack.find((entry) => entry.names.includes('x'))!;
    const p = stack.find((entry) => entry.names.includes('p'))!;

    expect(p.id).not.toBe(x.id);
    expect(p.fields[0].label).toBe('adresse');
    expect(p.fields[0].value).toBe(x.address);
    expect(p.fields[0].target).toContain('variable pointée x');
    expect(x.names).not.toContain('p');
  });

  it('signale les cellules modifiées et libérées par texte', () => {
    const arraySteps = stepsFor('array');
    const changed = arraySteps.find((step) => step.changedCellIds.length > 0)!;
    expect(buildMemoryModel(changed, arraySteps).regions.some((region) =>
      region.entries.some((entry) => entry.state === 'changed'))).toBe(true);

    const freeSteps = stepsFor('free');
    expect(buildMemoryModel(freeSteps[freeSteps.length - 1], freeSteps).regions.some((region) =>
      region.entries.some((entry) => entry.state === 'freed'))).toBe(true);
  });

  it('conserve une carte vide quand aucun bloc n’existe', () => {
    const result = runProgram('int main() {\n  return 0;\n}\n');
    expect(result.error).toBeUndefined();
    expect(buildMemoryModel(result.steps[result.steps.length - 1], result.steps).total).toBe(0);
  });
});
