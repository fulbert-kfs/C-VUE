import { describe, expect, it } from 'vitest';
import { runProgram } from './interpreter';

function output(result: ReturnType<typeof runProgram>): string {
  return result.steps.at(-1)?.output.join('') ?? '';
}

describe('types entiers et bibliothèques', () => {
  it('déclare short, unsigned, long et long long avec les bonnes tailles', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  short a = 3;
  unsigned b = 4;
  long c = 5;
  long long int d = 6;
  unsigned long long e = 7ULL;

  printf("%d %u %ld %lld %llu\n", sizeof(short), sizeof(unsigned), sizeof(long), sizeof(long long), e);
  printf("%d %d %d %d\n", a, b, c, d);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('2 4 8 8 7\n3 4 5 6\n');

    const last = result.steps.at(-1)!;
    const types = Object.fromEntries(
      last.variables.map((variable) => [variable.name, variable.type.kind === 'primitive' ? variable.type.name : '?']),
    );
    expect(types).toMatchObject({
      a: 'short',
      b: 'unsigned int',
      c: 'long',
      d: 'long long',
      e: 'unsigned long long',
    });
    const sizes = Object.fromEntries(
      last.cells.filter((cell) => cell.label && 'abcde'.includes(cell.label)).map((cell) => [cell.label, cell.size]),
    );
    expect(sizes).toMatchObject({ a: 2, b: 4, c: 8, d: 8, e: 8 });
  });

  it('accepte les suffixes numériques pour les nouveaux types', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  long a = 42L;
  unsigned int b = 7U;
  long long int c = 123LL;
  printf("%ld %u %lld\n", a, b, c);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('42 7 123\n');
  });

  it('appelle les fonctions des en-têtes inclus', () => {
    const result = runProgram(String.raw`#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <ctype.h>
#include <limits.h>
int main() {
  char message[16] = "Bonjour";
  printf("%zu %d %d\n", strlen(message), strcmp(message, "Bonjour"), isdigit('7'));
  char initial = toupper('a');
  printf("%c %.2f %d\n", initial, sqrt(9.0), INT_MAX);
  puts("fin");
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('7 0 1\nA 3.00 2147483647\nfin\n');
  });

  it('demande l’en-tête manquant pour une fonction de bibliothèque', () => {
    const result = runProgram('int main() {\n  double r = sqrt(4.0);\n  return 0;\n}\n');
    expect(result.error?.line).toBe(2);
    expect(result.error?.message).toContain('#include <math.h>');
  });

  it('refuse un en-tête inconnu avec sa ligne', () => {
    const result = runProgram('#include <time.h>\nint main() {\n  return 0;\n}\n');
    expect(result.error?.line).toBe(1);
    expect(result.error?.message).toContain('non prise en charge');
  });

  it('applique les conversions explicites de type', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  double d = 6.8;
  int i = (int)d;
  long l = (long)i;
  unsigned u = (unsigned)-1;
  short s = (short)(300);
  printf("%d %ld %u %d %d\n", i, l, u, s, (unsigned char)300);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('6 6 4294967295 300 44\n');
  });

  it('laisse une fonction définie dans le fichier prendre le pas sur une fonction de bibliothèque', () => {
    const result = runProgram('int abs(int x) {\n  return 99;\n}\n\nint main() {\n  printf("%d\\n", abs(-2));\n  return 0;\n}\n');
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('99\n');
  });

  it('refuse une combinaison de types invalide', () => {
    const result = runProgram('int main() {\n  short long int x = 1;\n  return 0;\n}\n');
    expect(result.error?.line).toBe(2);
    expect(result.error?.message).toContain('Combinaison de types invalide');
  });
});

describe('préprocesseur et const', () => {
  it('substitue les macros objet sans toucher aux chaînes ni aux commentaires', () => {
    const result = runProgram(String.raw`#include <stdio.h>
#define TAILLE 4
#define DOUBLE TAILLE * 2
int main() {
  int tab[TAILLE];
  printf("%d %d\n", DOUBLE, TAILLE);
  printf("TAILLE\n");
  // TAILLE est une macro
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('8 4\nTAILLE\n');
  });

  it('signale une macro à paramètres non prise en charge', () => {
    const result = runProgram('#define DOUBLE(x) x + x\nint main() {\n  return DOUBLE(2);\n}\n');
    expect(result.error?.line).toBe(1);
    expect(result.error?.message).toContain('macros à paramètres');
  });

  it('refuse la modification d’une variable const', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  const int taille = 3;
  taille = 4;
  return 0;
}
`);
    expect(result.error?.line).toBe(4);
    expect(result.error?.message).toContain('const');
  });

  it('laisse une variable normale modifiable', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  int x = 1;
  x += 2;
  printf("%d\n", x);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('3\n');
  });
});

describe('entiers 64 bits', () => {
  it('conserve la précision au-delà de 2^53', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  long long int a = 9007199254740993LL;
  long long int b = a + 1LL;
  printf("%lld %lld\n", a, b);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('9007199254740993 9007199254740994\n');
  });

  it('conserve aussi la précision du suffixe L simple', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  long a = 9007199254740993L;
  printf("%ld\n", a);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('9007199254740993\n');
  });

  it('applique le modulo 2^64 aux unsigned long long', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  unsigned long long int x = (unsigned long long)-1;
  printf("%llu\n", x);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('18446744073709551615\n');
  });
});

describe('entrée simulée', () => {
  it('lit des nombres et une chaîne avec scanf', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  int age;
  double prix;
  char prenom[16];
  scanf("%d %lf %s", &age, &prix, prenom);
  printf("%d %.2f %s\n", age, prix, prenom);
  return 0;
}
`, '21 4.5 Alice');
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('21 4.50 Alice\n');
  });

  it('exige #include <stdio.h> pour scanf', () => {
    const result = runProgram('int main() {\n  int x;\n  scanf("%d", &x);\n  return 0;\n}\n', '1');
    expect(result.error?.message).toContain('#include <stdio.h>');
  });

  it('renvoie le nombre de conversions réussies', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  int a;
  int b;
  int n = scanf("%d %d", &a, &b);
  printf("%d %d %d\n", n, a, b);
  return 0;
}
`, '7');
    expect(result.error).toBeUndefined();
    expect(output(result)).toBe('1 7 0\n');
  });

  it('signale une entrée manquante pour scanf', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  int age = 0;
  scanf("%d", &age);
  printf("%d\n", age);
  return 0;
}
`);
    expect(result.error).toBeUndefined();
    expect(result.steps.some((step) => step.needsInput)).toBe(true);
  });

  it('signale une entrée partielle pour scanf', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  int a;
  int b;
  scanf("%d %d", &a, &b);
  return 0;
}
`, '7');
    expect(result.error).toBeUndefined();
    expect(result.steps.some((step) => step.needsInput)).toBe(true);
  });

  it('ne signale rien quand scanf a lu toute l’entrée', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  int age = 0;
  scanf("%d", &age);
  printf("%d\n", age);
  return 0;
}
`, '21');
    expect(result.error).toBeUndefined();
    expect(result.steps.some((step) => step.needsInput)).toBe(false);
  });

  it('distingue une lecture scanf d’une écriture printf', () => {
    const result = runProgram(String.raw`#include <stdio.h>
int main() {
  int age = 0;
  scanf("%d", &age);
  printf("%d\n", age);
  return 0;
}
`, '21');
    expect(result.error).toBeUndefined();
    expect(result.steps.some((step) => step.operation === 'read')).toBe(true);
    expect(result.steps.some((step) => step.operation === 'write')).toBe(true);
  });
});
