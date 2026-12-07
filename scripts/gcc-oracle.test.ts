import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runProgram } from '../src/engine/interpreter';

function hasGcc(): boolean {
  try {
    execFileSync('gcc', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const GCC_AVAILABLE = hasGcc();
const buildDir = GCC_AVAILABLE ? mkdtempSync(join(tmpdir(), 'cvue-gcc-')) : '';

afterAll(() => {
  if (buildDir) rmSync(buildDir, { recursive: true, force: true });
});

function runNative(source: string): string {
  const file = join(buildDir, 'programme.c');
  const binary = join(buildDir, 'programme');
  writeFileSync(file, source);
  execFileSync('gcc', ['-std=c11', '-O0', file, '-o', binary], { stdio: 'pipe' });
  return execFileSync(binary, { encoding: 'utf8' });
}

const PROGRAMS: Array<{ name: string; source: string }> = [
  {
    name: 'opérateurs bitwise et ternaire',
    source: String.raw`#include <stdio.h>

int main() {
  int a = 6 & 3;
  int b = 6 | 3;
  int c = 6 ^ 3;
  int d = 1 << 4;
  int e = 32 >> 2;
  int f = ~0;
  int g = a > b ? 100 : 200;
  printf("%d %d %d %d %d %d %d\n", a, b, c, d, e, f, g);
  return 0;
}
`,
  },
  {
    name: 'switch avec fallthrough et default',
    source: String.raw`#include <stdio.h>

int main() {
  int total = 0;
  switch (3) {
    case 1: total += 1;
    case 2: total += 10;
    case 3: total += 100;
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
`,
  },
  {
    name: 'boucle do…while',
    source: String.raw`#include <stdio.h>

int main() {
  int i = 0;
  int sum = 0;
  do {
    i += 1;
    sum += i;
  } while (i < 5);
  printf("%d %d\n", i, sum);
  return 0;
}
`,
  },
  {
    name: 'énumérations',
    source: String.raw`#include <stdio.h>

enum Color { RED, GREEN = 5, BLUE };

int main() {
  enum Color c = BLUE;
  printf("%d %d %d %d\n", RED, GREEN, BLUE, c);
  return 0;
}
`,
  },
  {
    name: 'affectations composées bitwise',
    source: String.raw`#include <stdio.h>

int main() {
  int value = 12;
  value &= 10;
  value |= 1;
  value ^= 6;
  value <<= 3;
  value >>= 1;
  printf("%d\n", value);
  return 0;
}
`,
  },
];

describe.skipIf(!GCC_AVAILABLE)('oracle gcc', () => {
  for (const program of PROGRAMS) {
    it(`produit la même sortie que gcc : ${program.name}`, () => {
      const native = runNative(program.source);
      const result = runProgram(program.source);
      expect(result.error, result.error?.message).toBeUndefined();
      expect(result.steps[result.steps.length - 1].output.join('')).toBe(native);
    });
  }
});
