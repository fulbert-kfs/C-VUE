# C-VUE

[![Deploy to GitHub Pages](https://github.com/fulbert-kfs/C-VUE/actions/workflows/deploy.yml/badge.svg)](https://github.com/fulbert-kfs/C-VUE/actions/workflows/deploy.yml)
[![Site en ligne](https://img.shields.io/badge/site-en%20ligne-2563eb)](https://fulbert-kfs.github.io/C-VUE/)

C-VUE est un atelier local pour apprendre le C en voyant la mémoire changer pendant l'exécution. Le code et le schéma sont synchronisés à chaque étape : variables, pile, tas, pointeurs, tableaux, listes et arbres.

## Démarrage

```bash
cd ~/projets
npm install
npm run dev
```

Ouvrez ensuite l'adresse affichée par Vite, par défaut `http://localhost:5173/`. Après l'installation, l'application fonctionne sans service externe.

Commandes utiles :

```bash
npm run build
npx tsc -b --pretty false
npx vitest run
```

## Déploiement sur GitHub Pages

Le workflow `.github/workflows/deploy.yml` construit le site avec `npm run build` et le publie sur GitHub Pages à chaque push sur `main`. La source Pages doit être réglée sur « GitHub Actions » dans les paramètres du dépôt (`Settings` → `Pages` → `Build and deployment`).

Le site est servi à l'adresse <https://fulbert-kfs.github.io/C-VUE/>. Le chemin de base `/C-VUE/` est configuré par l'option `base` dans `vite.config.ts`.

Pour utiliser un domaine personnalisé plus tard : ajoute un fichier `public/CNAME` contenant le domaine, remplace `base: '/C-VUE/'` par `base: '/'` dans `vite.config.ts`, puis déclare le domaine dans `Settings` → `Pages` → `Custom domain`. Pense aussi à mettre à jour l'URL canonique et les balises `og:url` / `og:image` dans `index.html`.

## Ce que contient l'atelier

- Éditeur CodeMirror plein écran avec coloration C, autocomplétion et points d'arrêt posés directement dans la marge du code, comme dans VSCode.
- Explorateur de fichiers intégré : dossiers imbriqués, fichiers C, création dans le dossier sélectionné ou à la racine après un clic dans le vide, renommage et suppression, avec les huit exemples fournis dans le dossier `Exemples`. Le bouton d'en-tête ou le menu `Affichage` permet de masquer puis de réafficher l'explorateur.
- Téléchargement du projet au format ZIP, depuis le menu `Fichier` ou le bouton de l'en-tête de l'explorateur. L'archive conserve l'arborescence et le code des fichiers créés, mais exclut le dossier d'exemples fourni avec l'atelier. Le fichier C actif peut toujours être téléchargé seul depuis `Fichier`.
- Disposition VSCode : l'inspecteur et la console sont ouverts par défaut dans une colonne fixe à droite de l'éditeur. `Alt+J`, le menu `Affichage` ou la pastille de fermeture permet de les masquer ; le choix est mémorisé. Le bouton en haut à droite ouvre la visualisation dans un volet latéral refermable et redimensionnable par son bord gauche.
- Exécution pas à pas avec lecture automatique, vitesse réglable, marche arrière et parcours filtrable (mémoire, appels, contrôle, erreurs) dans l'onglet « Parcours » de l'inspecteur. Les points d'arrêt sont conservés par fichier.
- Bouton « Vérifier avec gcc » (console/menu Exécution) : envoie le fichier actif à un compilateur C réel (API Piston, gcc) pour confirmer la compilation/l’exécution. La vérification CI compare aussi la sortie de petits programmes avec gcc sur GitHub Actions.
- Diagnostics dans l'éditeur : ligne d'erreur soulignée avec le message au survol, et infobulle sur une variable affichant son type, sa valeur courante et son adresse. Le moteur tourne dans un Web Worker avec un cache LRU ; la saisie est analysée après 180 ms d'inactivité et l'affichage signale l'analyse en cours.
- Vue Structure pour les listes, arbres et tableaux, avec nœuds déplaçables sur une grille magnétique qui refuse les chevauchements. Chaque nœud du tas porte le nom de la variable qui l'accède. La chaîne de la liste, par exemple `b -> [20|next] -> [10|NULL]`, figure dans la description accessible du schéma ; l'en-tête et la légende du volet gardent un libellé court qui ne change pas à chaque étape. Vue Mémoire en fiches séparées par région, avec adresses, noms de variables, champs lisibles et cibles des pointeurs. Une variable pointeur vers un type primitif possède sa propre fiche : son champ `adresse` contient l'adresse de la variable pointée, nommée dans la fiche. Un pointeur vers un nœud de liste n'a pas de fiche d'adresse : le nœud du tas et sa flèche `next` suffisent. Zoom de 50 % à 200 % sur le dessin central, avec retour à 100 %, légende de taille fixe et défilement horizontal du dessin agrandi.
- Explications françaises à chaque étape et console de sortie.
- Huit exemples pédagogiques, dont l'exemple exact `b->next = a` du brief, un exemple sur les entiers et les bibliothèques et un exemple sur les macros, `const` et `scanf`.
- Thèmes clair et sombre, avec un bouton `Sombre` ou `Clair` dans l'en-tête et une entrée du menu `Affichage`. Raccourcis clavier et persistance locale de l'arborescence, du code de chaque fichier, du thème, du zoom, de la largeur du volet, de la visibilité de l'explorateur et de la disposition du schéma sous les clés `cvue.*`. Les anciennes clés `cscope.*` sont lues et migrées automatiquement.
- Détection des blocs libérés et des fuites, avec avertissements visibles dans l'inspecteur.

## Sous-ensemble de C pris en charge

Le moteur est un interpréteur pédagogique, pas un compilateur C. Il prend en charge :

- types entiers `char`, `short`, `int`, `long`, `long long` et leurs variantes `signed`/`unsigned` (par exemple `unsigned short`, `unsigned long long int`), plus `float`, `double`, `void`, `struct`, `typedef`, pointeurs et tableaux ;
- suffixes numériques `U`, `L`, `LL` et `f`, par exemple `42U`, `1000000L`, `5000000000LL`, `3.14f` ; les tailles affichées sont `short` 2 octets, `int`/`unsigned` 4 octets et `long`/`long long` 8 octets. Les valeurs `long` et `long long` sont stockées en `BigInt` : elles restent exactes au-delà de 2^53 ;
- conversions explicites `(int)`, `(unsigned)`, `(short)`, `(long long)`, etc. ;
- macros objet `#define NOM valeur` (substituées avant l'analyse, chaînes et commentaires exclus) et variables `const` non modifiables ;
- déclarations, affectations, initialisations entre accolades et opérateurs courants, y compris le ternaire `? :`, les opérateurs bitwise `& | ^ ~ << >>` et les affectations composées (`+=`, `<<=`, etc.) ;
- `if`, `else`, `while`, `do … while`, `for`, `switch`/`case`/`default` avec fallthrough, `break`, `continue`, `return` et fonctions définies dans le fichier ;
- les énumérations `enum` (constantes implicites ou explicites) et les structures ;
- `&`, `*`, `.`, `->`, indexation, `sizeof`, `NULL`, `malloc` et `free` ;
- directives `#include <...>` pour `stdio.h`, `stdlib.h`, `string.h`, `math.h`, `ctype.h` et `limits.h`. Elles rendent disponibles `printf`/`scanf`/`puts`/`putchar`, `malloc`/`calloc`/`free`/`abs`/`labs`, `strlen`/`strcmp`/`strcpy`/`strcat`, `sqrt`/`pow`/`fabs`/`floor`/`ceil`/`round`/`log`/`exp`, les fonctions `ctype` et les constantes `INT_MAX`, `UINT_MAX`, `M_PI`, etc. `scanf` lit depuis le champ « Entrée simulée » de la console. Quand il manque une valeur, l'exécution s'arrête sur l'étape concernée, le champ passe au premier plan et réclame la saisie ; l'exécution reprend automatiquement dès que la saisie est complète. Les valeurs sont séparées par des espaces ou des retours à la ligne. `printf`, `puts`, `malloc`, `calloc` et `free` restent utilisables sans inclusion pour les programmes existants ;
- `printf` avec `%d`, `%c`, `%f`, `%s`, `%p`, `%x`, `%u` et les modificateurs de longueur (`%ld`, `%lld`, `%zu`) ou la précision (`%.2f`).

Une syntaxe non prise en charge produit un message en français sur la ligne concernée. Le programme ne continue pas avec un résultat silencieusement faux.

## Raccourcis

| Raccourci | Action |
| --- | --- |
| `Mod+Entrée` | Exécuter ou mettre en pause |
| `F10` | Étape suivante |
| `F9` | Étape précédente |
| `F8` | Réinitialiser |
| `Mod+F9` | Poser ou retirer un point d'arrêt sur la ligne du curseur |
| `Alt+J` | Afficher ou masquer les panneaux latéraux |
| `Échap` | Fermer le volet de visualisation |
| `Flèches` sur la poignée du volet | Redimensionner la visualisation (`Maj` pour un pas de 80 px) |
| `Flèches` sur un nœud du schéma | Déplacer d'un point de la grille |
| `Maj + flèches` sur un nœud | Déplacer de quatre points |
| `Flèches` dans l'explorateur | Parcourir l'arborescence |
| `Entrée` sur une ligne de l'explorateur | Ouvrir le fichier ou replier le dossier |
| `Tab` dans l'éditeur | Indenter |

## Organisation

- `src/engine/` : lexeur, parseur, interpréteur à instantanés immuables, dérivation de la scène SVG et modèle d'arborescence `workspace.ts`.
- `src/components/` : éditeur, explorateur de fichiers, fenêtres, vues SVG, carte mémoire, contrôles, inspecteur et console.
- `src/App.tsx` : orchestration, persistance et raccourcis.
- `src/engine/zip.ts` : génération de l'archive ZIP sans dépendance supplémentaire, avec CRC32 et noms de chemins assainis.
- `public/c-vue-logo.svg` : marque carrée bleue utilisée dans l'en-tête et comme favicon.
- `src/styles.css` : système visuel Atelier clair, thèmes clair et sombre, adaptations responsives et mouvement réduit.
- Les documents de cadrage, la revue finale, le système de design et les captures de contrôle restent locaux ; ils ne sont pas publiés dans le dépôt.

## Limites connues

- Le moteur ne couvre pas les macros à paramètres (`#define F(x) ...`), les autres directives du préprocesseur, les bibliothèques système hors de la liste ci-dessus ni l'arithmétique de pointeurs générale.
- Les constantes `LONG_MAX`/`LLONG_MAX` ne sont pas fournies dans `limits.h`. Les conversions de pointeur et les types `const` sur pointeur sont approximés.
- Les programmes doivent rester de petite taille, adaptés à l'apprentissage. Une boucle trop longue est arrêtée avec une explication.
- Le bundle est découpé en chunks (React, CodeMirror, moteur, ZIP) pour limiter le téléchargement initial. L'archive ZIP est chargée à la demande.

## Licence

C-VUE est distribué sous licence MIT. Le texte complet figure dans `LICENSE`.
