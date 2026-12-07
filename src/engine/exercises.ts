export interface Exercise {
  id: string;
  title: string;
  chapter: string;
  prompt: string;
  starter: string;
  expectedOutput: string;
  hint: string;
}

export const EXERCISES: Exercise[] = [
  {
    id: 'hello',
    chapter: 'Bases',
    title: 'Bonjour',
    prompt: 'Affiche exactement: Bonjour C-VUE',
    starter: `#include <stdio.h>\n\nint main() {\n  // TODO: afficher Bonjour C-VUE\n  return 0;\n}\n`,
    expectedOutput: 'Bonjour C-VUE',
    hint: 'Utilise printf("Bonjour C-VUE");',
  },
  {
    id: 'sum',
    chapter: 'Bases',
    title: 'Somme',
    prompt: 'Calcule et affiche la somme de 7 et 35 (une seule ligne).',
    starter: `#include <stdio.h>\n\nint main() {\n  int a = 7;\n  int b = 35;\n  // TODO\n  return 0;\n}\n`,
    expectedOutput: '42\n',
    hint: 'printf("%d\\n", a + b);',
  },
  {
    id: 'loop',
    chapter: 'Boucles',
    title: 'Compter',
    prompt: 'Affiche les nombres 1 2 3 sur des lignes séparées.',
    starter: `#include <stdio.h>\n\nint main() {\n  // TODO: boucle de 1 à 3\n  return 0;\n}\n`,
    expectedOutput: '1\n2\n3\n',
    hint: 'for (int i = 1; i <= 3; i++) printf("%d\\n", i);',
  },
  {
    id: 'pointer',
    chapter: 'Pointeurs',
    title: 'Pointeur',
    prompt: 'Crée un int x=10, un pointeur p vers x, puis affiche 10 via p.',
    starter: `#include <stdio.h>\n\nint main() {\n  int x = 10;\n  // TODO\n  return 0;\n}\n`,
    expectedOutput: '10\n',
    hint: 'int* p = &x; printf("%d\\n", *p);',
  },
];
