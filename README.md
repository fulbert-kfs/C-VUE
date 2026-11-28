# C-VUE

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

## Ce que contient l'atelier

- Éditeur CodeMirror plein écran avec coloration C, autocomplétion et points d'arrêt posés directement dans la marge du code, comme dans VSCode.
- Explorateur de fichiers intégré : dossiers imbriqués, fichiers C, création dans le dossier sélectionné ou à la racine après un clic dans le vide, renommage et suppression, avec les six exemples fournis dans le dossier `Exemples`. Le bouton d'en-tête ou le menu `Affichage` permet de masquer puis de réafficher l'explorateur.
- Téléchargement du projet au format ZIP, depuis le menu `Fichier` ou le bouton de l'en-tête de l'explorateur. L'archive conserve l'arborescence et le code des fichiers créés, mais exclut le dossier d'exemples fourni avec l'atelier. Le fichier C actif peut toujours être téléchargé seul depuis `Fichier`.
- Disposition VSCode : `Alt+J` affiche l'inspecteur à gauche et la console à droite autour de l'éditeur. Le bouton en haut à droite ouvre la visualisation dans un volet latéral refermable et redimensionnable par son bord gauche.
- Exécution pas à pas avec lecture automatique, vitesse réglable, marche arrière et timeline complète.
- Vue Structure pour les listes, arbres et tableaux, avec nœuds déplaçables sur une grille magnétique qui refuse les chevauchements. Chaque nœud du tas porte le nom de la variable qui l'accède. La chaîne de la liste, par exemple `b -> [20|next] -> [10|NULL]`, figure dans la description accessible du schéma ; l'en-tête et la légende du volet gardent un libellé court qui ne change pas à chaque étape. Vue Mémoire en fiches séparées par région, avec adresses, noms de variables, champs lisibles et cibles des pointeurs. Une variable pointeur vers un type primitif possède sa propre fiche : son champ `adresse` contient l'adresse de la variable pointée, nommée dans la fiche. Un pointeur vers un nœud de liste n'a pas de fiche d'adresse : le nœud du tas et sa flèche `next` suffisent. Zoom de 50 % à 200 % sur le dessin central, avec retour à 100 %, légende de taille fixe et défilement horizontal du dessin agrandi.
- Explications françaises à chaque étape et console de sortie.
- Six exemples pédagogiques, dont l'exemple exact `b->next = a` du brief.
- Thèmes clair et sombre, avec un bouton `Sombre` ou `Clair` dans l'en-tête et une entrée du menu `Affichage`. Raccourcis clavier et persistance locale de l'arborescence, du code de chaque fichier, du thème, du zoom, de la largeur du volet, de la visibilité de l'explorateur et de la disposition du schéma sous les clés `cvue.*`. Les anciennes clés `cscope.*` sont lues et migrées automatiquement.
- Détection des blocs libérés et des fuites, avec avertissements visibles dans l'inspecteur.

## Sous-ensemble de C pris en charge

Le moteur est un interpréteur pédagogique, pas un compilateur C. Il prend en charge :

- types `int`, `char`, `float`, `double`, `void`, `struct`, `typedef`, pointeurs et tableaux ;
- déclarations, affectations, initialisations entre accolades et opérateurs courants ;
- `if`, `else`, `while`, `for`, `break`, `continue`, `return` et fonctions définies dans le fichier ;
- `&`, `*`, `.`, `->`, indexation, `sizeof`, `NULL`, `malloc` et `free` ;
- `printf` avec `%d`, `%c`, `%f`, `%s` et `%p`.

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

- Le moteur ne couvre pas le préprocesseur, les bibliothèques système, l'arithmétique de pointeurs générale ni les entrées utilisateur.
- Les programmes doivent rester de petite taille, adaptés à l'apprentissage. Une boucle trop longue est arrêtée avec une explication.
- Le bundle JavaScript unique dépasse 500 kB, principalement à cause de CodeMirror et de l'interpréteur. Cela n'empêche pas l'usage local hors ligne.

## Licence

C-VUE est distribué sous licence MIT. Le texte complet figure dans `LICENSE`.
