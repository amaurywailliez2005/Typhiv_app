# Typhive

**Écrivez vos rapports en Typst, sur votre ordinateur, gratuitement — même sans internet.**

Typhive est un éditeur pour [Typst](https://typst.app), le langage moderne pour faire de beaux documents
(rapports, travaux de semestre, CV, présentations…). Vous écrivez à gauche, le PDF se met à jour à droite.
Tout reste sur votre ordinateur ; GitHub sert, si vous le voulez, à garder l'historique et à travailler à plusieurs.

<!-- Capture : docs/captures/editeur.png (voir docs/captures/A-FAIRE.md)
![Typhive : le code à gauche, le PDF à droite](docs/captures/editeur.png)
-->

> **Version d'essai (bêta).** Typhive est utilisé au quotidien sous Windows, mais il est encore jeune :
> gardez une copie de vos documents importants et signalez ce qui ne va pas (voir plus bas).

---

## Pourquoi Typhive ?

| | Typhive | Éditeur web de Typst |
|---|---|---|
| Prix | Gratuit, sans limite | Gratuit avec limites, options payantes |
| Sans internet | ✔ Tout fonctionne | ✘ |
| Où sont vos fichiers | Dans un dossier normal de votre ordinateur | Sur leurs serveurs |
| Travailler à plusieurs | Par GitHub (chacun à son tour, versions) | En direct, en même temps |
| Langue de l'interface | Français, anglais, allemand | Anglais |

Si vous avez besoin d'écrire **à plusieurs en même temps sur la même page**, l'éditeur web de Typst reste plus adapté.
Typhive est fait pour travailler **seul ou chacun sur sa partie**, sans dépendre d'internet.

## Ce que vous pouvez faire

- **Voir le PDF en direct** pendant que vous écrivez ; un clic sur le PDF vous amène au code, et l'aperçu suit votre curseur.
- **Comprendre les erreurs** : elles sont expliquées en français, soulignées dans le code.
- **Corriger l'orthographe** en français, anglais et allemand, avec votre dictionnaire personnel.
- **Partir d'un modèle** : rapport, travail de semestre, rapport de laboratoire, CV, compte rendu, présentation, lettre
  (inclus, sans internet), ou un des modèles officiels de Typst (avec aperçu de la première page).
- **Mettre en forme sans connaître Typst** : panneau « Mise en forme » (gras, titres, listes, tableau, image…),
  coller une image directement, morceaux de code tout prêts.
- **Gérer la bibliographie** (BibTeX, DOI, Zotero) et les renvois (`@figure`, `@chapitre`).
- **Vérifier avant de rendre** : le bouton « ✓ Prêt ? » liste les erreurs, les choses à faire oubliées,
  les passages surlignés, les figures sans légende et les traductions vides.
- **Exporter** en PDF, PNG ou SVG, ou tout le projet en archive zip.
- **Garder l'historique et collaborer** avec GitHub : versions, retour en arrière, conflits expliqués pas à pas.
  En **mode simple**, Typhive enregistre et envoie votre travail tout seul.
- **Écrire plus vite** : l'éditeur propose les commandes de Typst, mais aussi **vos propres fonctions** (`#let …`)
  avec leurs paramètres, dès les premières lettres.
- **Travailler à plusieurs sans se marcher dessus** : « ✋ je travaille dessus » réserve un fichier, et vos collègues
  le voient ; une notification signale une nouvelle version ou une réservation, et disparaît une fois synchronisé.
  Les étiquettes (« version rendue », « relu par le prof »…) sont partagées tout de suite.
- **Pas de mauvaise surprise** : Typhive demande confirmation avant d'enregistrer ou d'envoyer une version
  dont le document ne compile pas.

## L'assistant IA (facultatif)

Désactivé au départ : rien n'est envoyé tant que vous ne l'activez pas dans les Réglages.

- **Il connaît votre projet** : il lit les fichiers texte du projet ouvert (et seulement eux), les erreurs de compilation
  et l'endroit où vous êtes, pour rester **dans le style de votre document** (titres, figures, ton).
- **Il propose, vous décidez** : chaque modification s'affiche (lignes retirées en rouge, ajoutées en vert) ; vous l'acceptez ou la refusez,
  une par une ou toutes d'un coup. Il peut modifier **plusieurs fichiers en une seule réponse**.
- **Un clic sur une proposition** ouvre le fichier à l'endroit concerné.
- **Il ne vous fait pas croire n'importe quoi** : si une proposition vise un passage qui n'existe pas dans votre fichier,
  Typhive le signale tout de suite, et un bouton lui demande de la refaire.
- **Vos consignes** : le fichier `settings/consignes-ia.md` (créé en un clic) sert à ajouter vos règles,
  par exemple « imite le style du chapitre 1 » ou « écris au passé simple ». Il est partagé avec vos collègues ;
  vous pouvez le déplacer ou le renommer, l'IA le retrouve partout.
- **Au choix** : plusieurs services avec une offre gratuite (Gemini, Groq, OpenRouter), Claude,
  ou une IA **sur votre ordinateur** (Ollama, LM Studio) — dans ce cas, rien ne quitte votre ordinateur.
- Les clés d'accès sont gardées dans le coffre sécurisé de Windows (ou de votre système), jamais dans vos projets.

## Comment commencer

1. **Téléchargez** l'installateur de la dernière version :
   [page des versions](https://github.com/amaurywailliez2005/Typhiv_app/releases/latest)
   — sous Windows, le fichier qui finit par `-setup.exe`.
2. **Installez-le.** Windows peut afficher « Windows a protégé votre ordinateur » : l'application n'est pas encore
   signée par un certificat payant. Cliquez sur **Informations complémentaires**, puis **Exécuter quand même**.
3. **Créez un projet** : sur la page d'accueil, « Nouveau projet », choisissez un modèle et un dossier.
4. **Écrivez** dans le code à gauche ; le PDF se met à jour à droite. Appuyez sur **F1** à tout moment pour l'aide.
5. **Exportez** votre PDF avec le bouton « ⬇ Exporter ».

Facultatif : connectez-vous à **GitHub** (panneau Partage) pour sauvegarder vos versions en ligne et inviter des camarades.
Rien d'autre à installer : Typst et Git sont inclus dans Typhive.

Au premier lancement, une courte visite guidée montre où se trouve chaque chose.

## Raccourcis utiles

| Touches | Action |
|---|---|
| Ctrl+S | Enregistrer et compiler |
| Ctrl+K | Palette : toutes les commandes |
| Ctrl+P | Ouvrir un fichier, un titre ou une étiquette |
| Ctrl+J | Montrer dans le PDF l'endroit du curseur |
| Deux doigts / Ctrl + molette | Zoomer le PDF ou le code (Ctrl+0 : taille normale du code) |
| F5 | Présentation plein écran |
| F1 | Aide |

## Vos données

- Vos documents restent dans **vos dossiers**, sur votre ordinateur. Typhive n'a **aucun compte** et n'envoie
  **aucune statistique**.
- Internet n'est utilisé que si vous le demandez : GitHub, modèles officiels de Typst, paquets Typst,
  vérification de grammaire en ligne (désactivée au départ), assistant IA (désactivé au départ).
- La connexion GitHub et les clés d'IA sont gardées dans le coffre sécurisé de votre système, jamais dans vos projets.
- Si vous activez l'assistant IA, le texte de votre projet est envoyé au service d'IA que **vous** choisissez,
  selon ses propres règles. Avec Ollama ou LM Studio, rien ne quitte votre ordinateur.

## Systèmes

- **Windows 10 et 11** : utilisé au quotidien.
- **macOS et Linux** : les installateurs sont construits automatiquement, mais **pas encore essayés**.
  Vos retours sont les bienvenus.

Les mises à jour sont proposées dans l'application dès qu'une nouvelle version est publiée.

## Un problème ? Une idée ?

Ouvrez une demande dans l'onglet [Issues](https://github.com/amaurywailliez2005/Typhiv_app/issues) :
dites ce que vous faisiez, ce qui s'est passé, et joignez si possible une capture d'écran.
Pour un plantage, Réglages → « Afficher le journal d'erreurs » ouvre un fichier à joindre
(les mots de passe et jetons y sont masqués).

## Pour les développeurs

Comment compiler et modifier Typhive : voir [DEVELOPPEMENT.md](DEVELOPPEMENT.md)
(Tauri 2, Rust, React / TypeScript, Typst 0.15 embarqué).

---

### In English

Typhive is a free, offline editor for [Typst](https://typst.app) documents, with a live PDF preview,
spell checking (French, English, German), templates, bibliography tools, Git/GitHub versioning and an optional AI assistant
that reads your project, keeps its style and proposes changes (across several files) that you accept or reject.
Your files stay on your computer. Download the latest version from the
[releases page](https://github.com/amaurywailliez2005/Typhiv_app/releases/latest). The interface is available in English
(Settings → Language). This is a beta: Windows is used daily, macOS and Linux are not tested yet.

### Auf Deutsch

Typhive ist ein kostenloser Offline-Editor für [Typst](https://typst.app)-Dokumente: Live-Vorschau des PDF,
Rechtschreibprüfung (Deutsch, Französisch, Englisch), Vorlagen, Literaturverzeichnis, Versionen mit Git/GitHub und ein
optionaler KI-Assistent, der Ihr Projekt liest, seinen Stil beibehält und Änderungen (auch über mehrere Dateien)
vorschlägt, die Sie annehmen oder ablehnen. Ihre Dateien bleiben auf Ihrem Computer. Download auf der
[Versionsseite](https://github.com/amaurywailliez2005/Typhiv_app/releases/latest); die Oberfläche gibt es auch auf Deutsch.
Beta-Version: unter Windows im täglichen Einsatz, macOS und Linux noch nicht getestet.
