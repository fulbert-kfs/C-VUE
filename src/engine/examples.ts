export interface Example {
  id: string;
  title: string;
  description: string;
  code: string;
}

export const EXAMPLES: Example[] = [
  {
    id: 'list',
    title: 'Liste chaînée',
    description: 'Deux nœuds alloués sur le tas, reliés par un pointeur.',
    code: String.raw`#include <stdio.h>
#include <stdlib.h>

typedef struct Node {
  int value;
  struct Node* next;
} Node;

int main() {
  Node* a = malloc(sizeof(Node));
  a->value = 10;
  a->next = NULL;

  Node* b = malloc(sizeof(Node));
  b->value = 20;
  b->next = a;

  printf("tete = %d\n", b->value);
  return 0;
}
`,
  },
  {
    id: 'build-list',
    title: 'Construction en boucle',
    description: 'Une liste se construit étape par étape dans une boucle while.',
    code: String.raw`#include <stdio.h>
#include <stdlib.h>

typedef struct Node {
  int value;
  struct Node* next;
} Node;

int main() {
  Node* head = NULL;
  int i = 1;

  while (i <= 3) {
    Node* n = malloc(sizeof(Node));
    n->value = i;
    n->next = head;
    head = n;
    i = i + 1;
  }

  printf("tete = %d\n", head->value);
  return 0;
}
`,
  },
  {
    id: 'tree',
    title: 'Arbre binaire',
    description: 'Une fonction de fabrication et un arbre à quatre nœuds.',
    code: String.raw`#include <stdio.h>
#include <stdlib.h>

typedef struct Tree {
  int value;
  struct Tree* left;
  struct Tree* right;
} Tree;

Tree* make(int v) {
  Tree* n = malloc(sizeof(Tree));
  n->value = v;
  n->left = NULL;
  n->right = NULL;
  return n;
}

int main() {
  Tree* root = make(8);
  root->left = make(3);
  root->right = make(12);
  root->left->left = make(1);

  printf("racine = %d\n", root->value);
  return 0;
}
`,
  },
  {
    id: 'array',
    title: 'Tableau et pointeur',
    description: 'Un tableau sur la pile, parcouru avec un pointeur.',
    code: String.raw`#include <stdio.h>

int main() {
  int notes[5] = {12, 15, 9, 18, 14};
  int* p = &notes[0];

  p[2] = p[2] + 3;
  printf("note = %d\n", notes[2]);
  printf("via p = %d\n", p[2]);
  return 0;
}
`,
  },
  {
    id: 'swap',
    title: 'Échange de pointeurs',
    description: 'Deux pointeurs, une variable temporaire, aucun échange de valeurs.',
    code: String.raw`#include <stdio.h>

int main() {
  int x = 5;
  int y = 9;
  int* p = &x;
  int* q = &y;

  int* tmp = p;
  p = q;
  q = tmp;

  printf("p = %d, q = %d\n", *p, *q);
  return 0;
}
`,
  },
  {
    id: 'free',
    title: 'malloc et free',
    description: 'Allocation, libération, puis pointeur perdu : la fuite est signalée.',
    code: String.raw`#include <stdio.h>
#include <stdlib.h>

typedef struct Buffer {
  int id;
} Buffer;

int main() {
  Buffer* b = malloc(sizeof(Buffer));
  b->id = 7;
  printf("id = %d\n", b->id);
  free(b);

  int* lost = malloc(sizeof(int));
  *lost = 42;
  lost = NULL;
  return 0;
}
`,
  },
  {
    id: 'types',
    title: 'Entiers et bibliothèques',
    description: 'short, unsigned, long et long long, avec quelques fonctions de bibliothèque.',
    code: String.raw`#include <stdio.h>
#include <math.h>
#include <string.h>

int main() {
  short petit = 12;
  unsigned compteur = 3;
  long grand = 1000000L;
  long long int enorme = 5000000000LL;

  printf("tailles : %d %d %d %d\n", sizeof(short), sizeof(unsigned), sizeof(long), sizeof(long long));
  printf("valeurs : %d %u %ld %lld\n", petit, compteur, grand, enorme);
  printf("racine = %.2f, lettres = %zu\n", sqrt(9.0), strlen("C-VUE"));
  return 0;
}
`,
  },
  {
    id: 'input',
    title: 'Macros, const et entrée',
    description: 'Renseignez « 21 4.5 Alice » dans le champ Entrée simulée de la console.',
    code: String.raw`#include <stdio.h>

#define TAILLE 16
#define MAJORITE 18

int main() {
  const int seuil = MAJORITE;
  long long int grand = 9007199254740993LL;

  int age = 0;
  double prix = 0.0;
  char prenom[TAILLE];

  int lus = scanf("%d %lf %s", &age, &prix, prenom);
  printf("age = %d, prix = %.2f, prenom = %s\n", age, prix, prenom);
  printf("convertis = %d, seuil = %d\n", lus, seuil);
  printf("grand = %lld, taille = %d\n", grand, TAILLE);
  return 0;
}
`,
  },
];

export const DEFAULT_CODE = EXAMPLES[0].code;
