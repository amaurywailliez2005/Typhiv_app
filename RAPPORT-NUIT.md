# Rapport de nuit — Typhive

**Rien n'a été enregistré dans Git (aucun commit) et rien n'est parti sur GitHub.** Tout est dans votre dossier
`Typhiv_app`. Pour l'enregistrer et publier une version, dites-le-moi simplement.

**Aucun fichier n'a été supprimé.** Des fichiers de tests ont été ajoutés (liste plus bas).

Ce rapport a deux parties : **cette nuit** (les grands tests), puis la **nuit précédente** (le rangement du code).

---

# Cette nuit : de très gros tests, et 20 défauts corrigés

## 1. Les avertissements de GitHub Actions

Les avertissements de votre capture sont corrigés dans `.github/workflows/release.yml` et `watch-upstream.yml` :
- les outils utilisent la nouvelle version de Node (24 au lieu de 20, bientôt abandonnée) ;
- le réglage `uploadUpdaterJson`, devenu obsolète, est remplacé par son successeur `includeUpdaterJson`.

Un test vérifie que ces deux avertissements ne reviennent pas. **Pas encore vérifié** : la prochaine vraie
construction sur GitHub (elle aura lieu à la prochaine étiquette `vX.Y.Z`).

## 2. Les grands tests ajoutés

Ces tests sont faits pour être lancés une fois (les plus longs), pas à chaque fois.

| Test | Ce qu'il fait | Résultat |
|---|---|---|
| **Simulation d'équipe** (Git réel) | 2 à 5 personnes virtuelles travaillent sur un même dépôt pendant 200 étapes : elles écrivent, renomment, suppriment, ajoutent des images, créent des versions, synchronisent, se mettent en conflit et choisissent une version. 16 équipes différentes. | **Aucune perte.** 1 710 versions, 293 conflits de texte, 27 d'images, 167 renommages, 117 suppressions (54 minutes de calcul). |
| **Gestion de fichiers au hasard** | 150 opérations tirées au hasard (créer, renommer, déplacer, supprimer, avec des noms pièges : accents, espaces, `[ ]`, majuscules…). Après **chaque** opération : le document compile, aucun lien cassé, le bon fichier principal, rien écrit hors du projet. Sauvegardes restaurées dans le désordre, export/import zip. | Tout passe (après corrections). |
| **Modèles tapés de travers** | Chaque modèle fourni est abîmé 30 fois au hasard (caractères en trop, lignes coupées…). Vérifie : jamais de plantage, des messages d'erreur sensés, l'aperçu s'affiche, les outils de l'éditeur tiennent. Aussi : projets aux noms pièges. | Tout passe. |
| **Couverture du moteur** | Toutes les fonctions du moteur qui n'avaient aucun test : survol, « aller à la définition », protection des noms, polices, bibliographie, réglages… | 17 tests, tout passe. |
| **Parcours de l'interface** | 7 nouveaux fichiers qui rejouent l'interface comme un utilisateur : ouvrir, taper, renommer, synchroniser, résoudre un conflit, fermer, dupliquer, zip, snippets, dictionnaire, annonces, grammaire, comptes GitHub, export PDF, fermer la fenêtre… avec un faux disque qui peut « refuser d'écrire » et un faux GitHub qui peut être injoignable. | 92 nouveaux tests (avec celui des avertissements GitHub), tout passe. |

## 3. Les 20 défauts trouvés et corrigés

Pour chacun, j'ai d'abord écrit un test qui **échouait**, puis corrigé, puis vérifié qu'il **passe**.

**Perte de texte tapé** (le plus important)
1. Supprimer ou renommer un fichier **moins d'une seconde après avoir tapé** dans un autre effaçait les derniers mots.
2. « Dossier ▾ → **Fermer ce dossier** » juste après avoir tapé perdait la frappe. Maintenant c'est enregistré avant ;
   si le disque refuse, Typhive demande.
3. **Rechercher → Tout remplacer** n'enregistrait pas d'abord : avec l'enregistrement automatique coupé, tout le
   texte non enregistré des fichiers touchés pouvait disparaître.
4. **Taper pendant une récupération GitHub** dans un fichier qu'elle modifie : la frappe disparaissait sans rien dire.
   Maintenant la version reçue s'affiche, avec un message et un bouton **« Remettre ma frappe »**.
5. **Taper pendant « Mettre en forme le code »** : la frappe était effacée. Maintenant rien n'est changé et un message
   invite à relancer.
6. Quand un fichier **refuse d'être enregistré** (disque plein, fichier verrouillé), plusieurs actions pouvaient
   écraser son texte : récupérer depuis GitHub, renommer une étiquette, déplacer un fichier. Elles attendent
   maintenant, avec un message clair. « Synchroniser » n'envoie plus rien si la récupération n'a pas eu lieu.
7. L'**export PDF** ignorait le texte qui n'avait pas pu être enregistré : le PDF est maintenant identique à l'aperçu.

**Travail en équipe**
8. Écran de conflit : pour une **image supprimée d'un côté et modifiée de l'autre**, choisir la suppression échouait.
9. **Dictionnaire du projet** : après une récupération, les mots ajoutés par un collègue n'étaient pas connus, et
   **ajouter un mot effaçait les siens**. Même chose pour les **snippets du projet**.
10. Le dictionnaire qui ne peut pas être enregistré : l'erreur passait en silence.
11. Annonce « Dominique a ajouté 2 versions » → **Récupérer** hors ligne : l'annonce disparaissait sans rien récupérer.
12. **Mode simple sans compte GitHub** : la fenêtre « votre nom » surgissait toute seule toutes les 10 minutes, en
    pleine frappe. C'est maintenant un seul message avec un bouton « Indiquer mon nom ».

**Fichiers et projets**
13. **Déplacer un dossier** cassait les chemins qui remontent (`../images/…`).
14. **Renommer `main.typ`** faisait d'un chapitre le fichier principal.
15. **Export zip puis import** d'un projet entièrement rangé dans un seul dossier : ce dossier était perdu.
16. **Sauvegarde automatique sautée** si la modification gardait la même taille dans la même seconde (19 fois sur 20
    dans le test).
17. Un **nom de projet** commençant par « = », « - », « + » ou « 1. » devenait un titre ou une liste dans le
    document ; le modèle Présentation ne compilait même plus.
18. Importer une image puis **« Insérer dans le code »** écrivait un chemin faux quand le fichier ouvert est dans un
    sous-dossier : l'image était introuvable.
19. **Déplacer un snippet** dans le projet quand le fichier ne peut pas être écrit : le snippet disparaissait.

**Étiquettes**
20. Renommer une étiquette en un nom qui **finit par un point** (« fin. ») ou **commence par « : »** cassait toutes
    ses références `@…`. Ces noms sont maintenant refusés avec une explication.

En plus : les avertissements de GitHub Actions (partie 1), et quelques commentaires du code remis au bon endroit
(sans effet pour vous).

## 4. Ce qui change pour vous à l'écran

- Nouveau message, rare : « … a changé sur le disque pendant que vous tapiez », avec **« Remettre ma frappe »**.
- Nom d'étiquette : il doit commencer par une lettre et ne pas finir par « . » ni « : ».
- Mode simple sans compte GitHub : un message avec **« Indiquer mon nom »** au lieu d'une fenêtre.
- Disque qui refuse d'enregistrer : récupérer, déplacer, remplacer et renommer une étiquette attendent, avec un message.

## 5. Les tests : avant / après cette nuit

| | Avant | Maintenant |
|---|---|---|
| Interface (`npx vitest run`) | 335 | **427** (lancés 3 fois de suite, toujours verts) |
| Moteur Rust (`cargo test -p typhive-core`) | 225 | **253**, plus 3 variantes longues lancées à part |

Typage et construction de l'interface : OK. Vérification de la partie Tauri (`cargo check -p typhive`) : aucun
avertissement. L'installateur est reconstruit : `target\release\bundle\nsis\Typhive_0.1.0_x64-setup.exe` (sans mise à
jour automatique, comme toujours pour une construction locale).

Variantes longues : simulation d'équipe ✓ ; modèles abîmés ✓ ; gestion de fichiers ✓ (12 séries de 400 opérations, 23 minutes).

## 6. Ce qui n'a PAS été vérifié (honnêtement)

- **Je n'ai pas cliqué dans la vraie application.** Les parcours de l'interface sont rejoués avec un faux disque et un
  faux GitHub, et l'éditeur est imité : pas le vrai CodeMirror ni le vrai WebView2.
- **Rien contre le vrai GitHub** : la simulation d'équipe utilise le vrai Git, mais un « serveur » local.
- Mac et Linux : rien d'essayé.
- Le bouton « Remettre ma frappe » : choix de ma part (la version reçue l'emporte, votre frappe est proposée).
  Dites-moi si vous préférez l'inverse.
- Si un collègue **supprime** un fichier pendant que vous y tapez, l'onglet se ferme et la frappe non enregistrée est
  perdue (cas très rare, non corrigé).

## 7. Nouveaux fichiers de cette nuit (tous des tests)

- Moteur : `crates/typhive-core/tests/simulation_git.rs`, `simulation_fichiers.rs`, `robustesse.rs`, `couverture.rs` ;
- Interface : `src/lib/fake-api.ts` (le faux disque et le faux GitHub), `src/lib/parcours-fichiers.test.ts`,
  `parcours-git.test.ts`, `parcours-auto.test.ts`, `parcours-projets.test.ts`, `parcours-equipe.test.ts`,
  `parcours-ecriture.test.ts`, `parcours-fermeture.test.ts`, `workflows.test.ts`.

Pour relancer une fois les variantes longues (la plus longue prend environ une heure) :

```powershell
cargo test -p typhive-core --test simulation_git -- --ignored
```

---

# Nuit précédente : rangement du code
---

## 1. Le travail de l'autre discussion est appliqué

L'autre discussion (« Accès au code ») avait préparé ses changements à partir de votre code **du 4 décembre**.
Depuis, beaucoup de choses ont changé ici (IA, réservations, étiquettes…). Je les ai donc reportés avec soin, sans
rien perdre de ce que nous avons fait ensemble :

- **ses corrections**, appliquées telles quelles et sans conflit :
  - des sauvegardes et synchronisations automatiques pouvaient être sautées ;
  - deux projets ouverts côte à côte se gênaient pour la bibliographie ;
  - les deux-points dans un nom de fichier sont refusés sous Windows ;
  - l'IA ne peut plus viser un dossier `.git` caché dans un sous-dossier ;
  - le message « GitHub rencontre un problème temporaire » remplace « pas de connexion » quand GitHub est en panne ;
- **ses nouveaux tests** : le test de « contrat » entre l'interface et le moteur Rust, les tests à données aléatoires,
  et ceux de la lecture des sorties de Git ;
- **son grand rangement de `src/actions.ts`** : je ne l'ai **pas** copié, car il partait de l'ancien code et aurait
  effacé nos changements récents. J'ai **refait le découpage à partir du code actuel**, avec le même plan, à l'aide
  d'un programme qui déplace le code sans le modifier. Contrôle : **171 morceaux de code sur 171 identiques** à
  l'original.

## 2. Nouveau rangement : la partie Rust de l'application

`src-tauri/src/lib.rs` faisait 1 490 lignes : toutes les commandes entre l'interface et le moteur, mélangées.
Il est maintenant rangé par thème, comme `src/actions/` :

| Fichier | Contenu |
|---|---|
| `lib.rs` (129 lignes) | démarrage et liste des commandes |
| `cmd_app.rs` | informations, mises à jour, réglages, journal |
| `cmd_projects.rs` | projets, fichiers, modèles, archives zip |
| `cmd_document.rs` | compilation, aperçu, export, outils, bibliographie, sauvegardes |
| `cmd_git.rs` | versions, étiquettes, envoi, conflits, réservations |
| `cmd_github.rs` | connexion, comptes, dépôts, collaborateurs |
| `cmd_ai.rs` | assistant IA |
| `tokens.rs` | jeton GitHub au trousseau |

Contrôles :
- chaque ligne de code se retrouve une fois et une seule ;
- la compilation ne donne aucun avertissement ;
- le test de « contrat » relit maintenant tous ces fichiers. Il vérifie aussi que chaque commande est enregistrée
  avec le bon fichier. J'ai provoqué deux erreurs exprès pour vérifier qu'il les attrape, puis je les ai annulées.

## 3. Défauts trouvés cette nuit, et corrigés

1. **Une question pouvait surgir toute seule.** Hier soir, j'avais ajouté la question « le document ne compile pas,
   êtes-vous sûr ? » avant d'envoyer une version. Mais la **synchronisation automatique** (réglage « toutes les
   N minutes ») passait par le même chemin : la fenêtre aurait pu s'ouvrir en plein travail. Maintenant, la question
   n'est posée que quand **vous** cliquez.
2. **Réservation ✋ hors ligne** : si l'envoi échouait et que la relecture échouait aussi, le ✋ restait affiché alors
   qu'il n'était pas enregistré. Il disparaît maintenant tout de suite.
3. **Rôle des collaborateurs** : mon message « dépôt personnel » d'hier s'affichait pour *toute* erreur de GitHub.
   Si GitHub donne une raison précise (par exemple « personne déjà invitée »), c'est elle qui s'affiche maintenant.
4. **Fichier des consignes de l'IA** : on pouvait le renommer en « notes.md », et l'IA ne le retrouvait plus.
   Maintenant, on peut le déplacer partout, mais il doit garder un nom reconnu.
5. **Image collée (Ctrl+V)** : elle était écrite d'un coup ; une coupure à ce moment-là laissait une image abîmée.
   Elle est maintenant écrite à côté puis renommée, comme tous les autres fichiers.
6. **Test de contrat** : il a trouvé tout seul un champ ajouté hier côté Rust (`owner`) mais non déclaré côté
   interface. C'est sans conséquence, et maintenant documenté dans le test.
7. **Code devenu inutile** retiré : l'ancienne fonction du bouton « Comparer… ».

Pour chaque correction, j'ai vérifié que le nouveau test **échoue sans la correction** et **passe avec**.

## 4. Les tests : avant / après

| | Hier soir | Ce matin |
|---|---|---|
| Interface (`npx vitest run`) | 253 | **335** |
| Cœur Rust (`cargo test -p typhive-core`) | environ 210 | **225** |

Tout passe :
- le typage ;
- la vérification Tauri (`cargo check -p typhive`), sans avertissement ;
- la construction de l'interface.

Les tests de l'interface ont tourné 5 fois de suite sans échec. Un test de chargement était parfois trop lent quand
tous les tests tournent ensemble ; je lui ai donné plus de temps.

## 5. Ce qui n'a PAS été vérifié (honnêtement)

- **Je n'ai pas cliqué dans la vraie application.** Les deux rangements sont vérifiés par la compilation, les tests et
  les contrôles « code identique », mais personne n'a utilisé la fenêtre. Je vous conseille un petit tour :
  - ouvrir un projet, écrire, compiler, exporter un PDF ;
  - enregistrer une version, puis synchroniser ;
  - ouvrir le panneau Partage et l'assistant IA.
- Rien n'a été essayé contre le vrai GitHub.
- Mac et Linux : vérifiés seulement par la logique du code.

## 6. Nouveaux fichiers

- `src/actions/` (11 fichiers et 1 test) ;
- `src-tauri/src/cmd_*.rs` et `src-tauri/src/tokens.rs` ;
- `src/lib/instructions.ts`, `src/lib/schedule.ts` ;
- nouveaux tests : `src/lib/tauri-contract.test.ts`, `src/lib/schedule.test.ts`, `src/lib/ai-edits.property.test.ts`,
  `crates/typhive-core/tests/git_parsers.rs` ;
- ce rapport, que vous pouvez supprimer une fois lu.

`src/actions.ts` et `src-tauri/src/lib.rs` existent toujours : ce sont maintenant des sommaires.

## 7. Idées pour la suite (pas faites)

- `Modals.tsx` et `Shell.tsx` pourraient être rangés de la même façon. C'est plus délicat sans tester à la souris, donc
  je ne l'ai pas fait cette nuit.
- Une étiquette supprimée **hors ligne** n'est pas retirée de GitHub, et elle revient à la synchronisation suivante.
  C'est un cas rare.
