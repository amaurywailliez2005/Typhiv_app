# Typhive — notes de développement

> Page pour qui compile ou modifie Typhive. La présentation pour les utilisateurs est dans [README.md](README.md).

Éditeur Typst **local** avec Git et GitHub intégrés (Tauri 2 + Rust + React/TypeScript/Tailwind).
Typst 0.15 est embarqué dans l'application : rien d'autre à installer que Git.

## Prérequis
- Rust (stable) : https://rustup.rs
- Node 20+ (LTS) : https://nodejs.org
- Windows : Build Tools C++ de Visual Studio ; Git **n'est pas nécessaire** pour l'utilisateur final (MinGit est embarqué)
- Mac / Linux : Git installé sur le système
- Linux : `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libsoup-3.0-dev libssl-dev pkg-config build-essential`
- macOS : Xcode Command Line Tools · Windows : WebView2 + Build Tools C++

## Lancer
```bash
npm install
cargo install tauri-cli --version "^2" --locked
cargo tauri dev            # développement
cargo tauri build          # installateur (.deb/.AppImage/.dmg/.msi/.exe)
```
Sous PowerShell, si `npm` est bloqué : `npm.cmd install`.

### Git embarqué (Windows)
`cargo tauri build` télécharge automatiquement MinGit (Git for Windows, GPL v2) dans `src-tauri/resources/mingit`
et l'ajoute à l'installateur : l'utilisateur n'a rien d'autre à installer. Pour le préparer à la main : `npm run prepare:git`.
Si le téléchargement échoue, le build continue et Typhive utilisera le Git installé sur l'ordinateur.

### Journal d'erreurs
`Réglages → Afficher le journal d'erreurs` ouvre le fichier `typhive.log` (jetons et mots de passe masqués) à envoyer en cas de bug.
Tests : `cargo test -p typhive-core` (moteur, Git avec vrais conflits, GitHub simulé) et `npx vitest run`.
- **Parcours de l'interface** (`src/lib/parcours-*.test.ts`) : les actions sont rejouées comme par un utilisateur, derrière
  un faux disque et un faux Git en mémoire (`src/lib/fake-api.ts`), avec les vrais délais d'enregistrement automatique.
  Le faux disque peut refuser d'écrire (`disk.failWrite`) et le faux GitHub être injoignable (`git.online`, `git.pullError`).
  Règle vérifiée partout : une action qui réécrit des fichiers sur le disque puis les relit (récupérer, renommer,
  remplacer…) enregistre d'abord la frappe, et s'arrête si ce n'est pas possible.
- **Simulations à graine** (moteur) : `tests/simulation_git.rs` (équipe de 2 à 5 personnes sur un vrai dépôt),
  `tests/simulation_fichiers.rs` (opérations de fichiers au hasard), `tests/robustesse.rs` (modèles abîmés au hasard).
  La version courte tourne à chaque fois ; la longue est marquée `#[ignore]` (une graine qui échoue se rejoue à l'identique) :
  `cargo test -p typhive-core --test simulation_git -- --ignored` (environ 1 h), idem avec `simulation_fichiers` et `robustesse`.
`./target/debug/typhive /chemin/projet` ouvre directement un dossier.

## Connexion GitHub
1. github.com → Settings → Developer settings → **OAuth Apps → New**, cochez **Enable Device Flow** (URL de callback quelconque).
2. Copiez le **Client ID** (aucun secret) dans Typhive : Partage → Se connecter → « Par le navigateur ».
3. Un code s'affiche, vous le validez sur github.com. Le jeton est stocké dans le trousseau du système (repli : fichier 0600).

**Session durable** : le jeton est lu localement au lancement (aucun appel réseau n'est nécessaire pour afficher « connecté »). Il n'est effacé que par « Déconnexion » ou si GitHub le révoque vraiment (réponse 401) ; une coupure réseau, un trousseau lent ou un GitHub en panne ne vous déconnectent jamais. La connexion et le changement de compte sont aussi disponibles sur la page d'accueil. Un jeton d'OAuth App n'expire pas ; il reste valable tant que vous ne le révoquez pas sur github.com.

Alternative sans OAuth App : onglet « Jeton d'accès » avec un Personal Access Token (droit `repo`).
Sans connexion, tout fonctionne en local ; Git seul suffit pour l'historique, les tags et les retours en arrière.

## Client ID intégré (connexion en un clic)
Créez une fois l'OAuth App (ci-dessus), puis mettez son Client ID **public** (`Ov23li…`) dans `src-tauri/github-client-id.txt`
(ou variable `TYPHIVE_GITHUB_CLIENT_ID` à la compilation). Les utilisateurs n'ont alors plus rien à saisir.

## Fonctions
- **Éditeur** : aperçu en direct, erreurs traduites, orthographe fr/en/de (dictionnaire perso), recherche, plan, symboles, bibliographie (BibTeX/Hayagriva, DOI), commentaires `@nom`, collage d'images, compteur de mots/pages.
- **Export** : PDF, PNG, SVG ; archive zip (avec ou sans Git) ; « Nettoyer avant publication » (retire les commentaires de relecture).
- **Outils** (Outils du projet) : **vérifier les fichiers** (cassés, « probablement utilisés » parce que leur nom est cité dans une bibliothèque ou un fichier de données, jamais utilisés — avec aperçu, cases à cocher et suppression), réduire les images, polices du dossier `fonts/`, **paquets Typst téléchargés à l'avance**, **sauvegardes**, enregistrer comme **modèle**.
- **Git** : état, versions, historique, **comparaison côte à côte de deux versions**, étiquettes, conflits guidés, synchronisation.
- **Commentaires qui vous visent** (`// @momo : relis`, ou `@momo` au milieu d'un commentaire) : annoncés dans la cloche (`kind: "mention"`, « Voir » ouvre le fichier à la ligne) à l'ouverture d'un projet, après chaque relecture des fichiers (`reloadAll`, donc après une récupération) et à chaque vérification des notifications. Vos noms = identifiants GitHub des comptes connectés + réglage `mentionNames` (« Mes pseudos… » dans le panneau Commentaires, filtre « Pour moi »). Déjà annoncés : `localStorage` `typhive-seen-mentions` (projet + fichier + empreinte du texte). Rien n'est envoyé et on ne suit pas qui ouvre quel fichier. Code : `src/lib/mentions.ts`, `src/actions/mentions.ts`.
  - Un `@nom` n'est une personne que s'il correspond au **répertoire** (`lib/directory.ts`) : contacts (identifiant ou surnom), mes comptes et pseudos, membres de mes équipes, auteurs Git du projet. `@preview/…` et les références Typst restent de simples mots ; les noms inconnus sont listés dans le panneau Commentaires avec un « + » pour en faire un contact.
- **Carnet d'adresses** (`components/Contacts.tsx`) : le même éditeur sur la page « Mes contacts » (barre de gauche, `contactsOpen` ; cachée dès qu'un projet est ouvert) et dans le panneau Partage ; `addContact` / `renameContact` dans `lib/people.ts`.
- **Renommer / déplacer un projet** (`actions/relocate.ts`, `lib/relocate.ts`, `project.rs::relocate`) : le projet ouvert est enregistré, fermé puis rouvert ; réglages, sessions, épinglés, sauvegardes suivent le dossier. « Renommer partout » change aussi le dépôt GitHub : si GitHub refuse, le dossier reprend son ancien nom. Renommer un projet relié à GitHub est réservé à son administrateur, même pour la seule copie locale (`github.rs::rename_account`, vérifié par le moteur) ; déplacer est permis à tous. Vers un autre disque : copie vérifiée, puis suppression de l'original. Chez les collègues, `github_repo_info` met l'adresse à jour toute seule (GitHub redirige l'ancienne).
- **Plusieurs comptes GitHub** (`chooseAccount` dans `actions/github.ts`, `github.rs::best_account`) : à l'ouverture d'un projet, Typhive passe sur le compte qui peut le modifier (ordre : compte déjà associé, propriétaire du dépôt, compte actif, les autres). GitHub en panne ou aucun compte valable : rien ne change.
- **Dossiers et fichiers épinglés** : section « Épinglés » de la page d'accueil (plus de bouton dans la barre de gauche ni de menu à côté du nom du projet) ; punaise sur chaque projet récent et sur chaque fichier de la liste des fichiers ; palette de commandes. Fichiers épinglés dans le réglage `pinnedFiles` (`{root, path}`, 50 au plus), mis à jour quand on renomme, déplace ou supprime dans Typhive (`followPinnedRename`, `forgetPinnedEntry` appelés par `actions/files.ts`). Liste gardée dans le réglage `pinnedFolders` (30 au plus ; même dossier reconnu malgré « \ » ou « / », un « / » final ou casse sous Windows). Code : `src/lib/pinned.ts`, `src/actions/pinned.ts`, `src/components/PinnedMenu.tsx`.
- **Connexion GitHub qui dure** : selon le réglage de l'application OAuth, GitHub donne un jeton de 8 heures avec une clé de renouvellement (6 mois sans utilisation). Toute action GitHub demande son jeton à `load_token` / `require_token` / `git_net` (`src-tauri/src/tokens.rs`), qui le renouvelle 5 minutes avant la fin via `crates/typhive-core/src/session.rs` (une clé ne sert qu'une fois : verrou dans le programme + `github-refresh.lock` entre plusieurs Typhive). La clé est dans le trousseau (`github-renewal:<compte>`, repli `tokens/<compte>.renewal`). Panne ou hors ligne = rien n'est perdu ; seul un refus clair de GitHub mène à « reconnectez-vous ». Réglage « Rester connecté à GitHub » (`prefs.githubMaxDays`, en jours ; 0 = sans limite ; défaut 183 = 6 mois) : compté depuis la dernière connexion (`github-sign-ins.json`), appliqué par `Store::connection_over` ; la déconnexion n'a lieu que si GitHub répond, jamais hors ligne. Ne jamais lire le jeton directement avec `account_token` pour appeler GitHub. Tests : `tests/session.rs`, et `cargo test -p typhive --lib` pour le vrai trousseau.
- **Équipes** (page d'accueil) : une équipe = une organisation GitHub (gratuite). Tous ses projets sont listés (« Télécharger » = copie en un clic dans DocumentsTyphive, « Ouvrir » si déjà présent), « Nouveau projet » et « Publier » peuvent créer le dépôt directement dans l'équipe, et des **rappels internes** (texte, échéance, projet) sont rangés dans `rappels.json` du dépôt privé `typhive-equipe` de l'équipe (créé au premier rappel ; écriture par l'API « contents » avec l'empreinte `sha`, nouvel essai si un collègue écrit en même temps). Copie locale `teams/<compte>.json` pour l'affichage hors ligne. Rappels en retard / du jour / du lendemain dans la cloche. Code : `crates/typhive-core/src/team.rs`, `src-tauri/src/cmd_team.rs`, `src/actions/team.ts`, `src/components/TeamSection.tsx`. La connexion GitHub demande en plus `read:org` (voir ses équipes).
  - **Page « Équipes »** (`components/TeamsPage.tsx`, icône de la barre de gauche, cachée dès qu'un projet est ouvert (les annonces de la cloche y mènent toujours) ; l'accueil n'en montre qu'un résumé) : une carte par organisation en haut, organigramme à gauche (`lib/team-tree.ts`), contenu à droite. Toutes les teams visibles sont nommées (`GET /orgs/{org}/teams`) ; droits = `team.rs::Access` (`member`, `inherited` par une sous-équipe, `owner` administrateur, `none` cadenas). Le contenu d'une team fermée n'est jamais demandé ; celui d'une team dont on est seulement administrateur est lu à l'ouverture (`team_subteam`). Membres : `team_people`, lus seulement quand la page est ouverte, au plus toutes les 10 minutes.
  - **Outils de l'administrateur** (`components/TeamAdmin.tsx`, `actions/team-admin.ts`, moteur `org_admin.rs`) : montrés si `team.owner`. Inviter (identifiant ou e-mail), rôle, retirer, annuler une invitation ; créer, renommer, déplacer, supprimer une sous-équipe ; y ajouter des membres, lui confier ou retirer un projet. Demande l'autorisation GitHub `admin:org`, une seule fois, au premier changement (`EXTRA_SCOPES` : les autorisations déjà données sont redemandées avec la nouvelle, sinon GitHub les retire). Renommer une sous-équipe renomme son dépôt `typhive-equipe-<identifiant>` (annulé si ce dépôt ne peut pas suivre) ; la supprimer le met de côté sous `typhive-equipe-ancien-<date>-<identifiant>` (archivé). GitHub supprime avec une sous-équipe toutes celles qu'elle contient : la question les nomme.
  - **Modèles d'équipe** (`team_templates.rs`, `actions/team-templates.ts`, `components/TeamTemplates.tsx`) : carte « Modèles » de la page « Équipes », pour l'équipe et pour chaque sous-équipe. Rangés dans le dépôt privé de l'espace (`modeles/<dossier>/`, avec `template.json` : nom, description, auteur). Ajout et changement en une seule version par l'API « Git » de GitHub (`commit_files`, sans jamais écraser l'envoi d'un collègue). Changer ou supprimer : l'auteur ou un administrateur (règle tenue par Typhive, pas par GitHub). Copie locale dans `<données>/templates/teams/`, relue seulement si l'empreinte du dossier `modeles` a changé ; identifiant `team:<équipe>/<dépôt>:<dossier>`. Testé contre un faux GitHub seulement (`tests/team_templates.rs`).
  - **Projets en lecture seule** (`lib/readonly.ts`, `actions/access.ts`) : verrouillé si GitHub refuse l'écriture et que le dépôt est privé ou d'une de mes équipes. La porte `c()` de `src/api.ts` refuse toute commande de `WRITE_COMMANDS` ; **toute nouvelle commande avec `rootPath` doit être rangée dans `WRITE_COMMANDS` ou `READ_COMMANDS`** (un test l'exige). État gardé dans `localStorage` `typhive-readonly` pour le hors-ligne ; une vérification ratée ne change rien. `copyToEdit` crée une copie sans Git.
  - **Sous-équipes** = les « teams » GitHub de l'organisation dont on est membre (`/user/teams`). Chacune a son espace : dépôt privé `typhive-equipe-<identifiant>` (créé au premier rappel ou à la première discussion, avec `team_id` puis droit « push » donné à la sous-équipe), ses rappels et ses projets (ceux auxquels la sous-équipe a accès). Un projet créé « pour une sous-équipe » reçoit le même droit. Si la « Base permissions » de l'organisation n'est pas `none`, tous les membres voient tout : l'écran le signale (`everyone_sees_all`).
  - **Discussions** = les « issues » du dépôt de l'espace (pull requests écartées) ; réponses = commentaires. Sujets lus avec la liste des équipes, réponses lues à l'ouverture d'une discussion et gardées dans `teams/<compte>.json` (200 sujets au plus) pour la lecture hors ligne. « Déjà lu » : `localStorage` `typhive-seen-topics:<compte>` ; au premier passage sur un espace, ses sujets existants comptent comme lus. Les nouveautés vont dans la cloche (`kind: "topic"`), effacées dès la lecture. Code en plus : `src/lib/discussions.ts`, `src/components/Discussion.tsx`.
  - **Boîte d'envoi (hors ligne)** : rappels (ajout, coche, suppression), nouvelles discussions, réponses et clore / rouvrir écrits hors ligne — ou quand GitHub ne répond pas — sont gardés dans `localStorage` `typhive-team-outbox:<compte>`, affichés tout de suite (« ⏳ en attente d'envoi », « Annuler »), puis envoyés **dans l'ordre** au retour d'internet (évènement `online`, toutes les minutes, après chaque actualisation des équipes). Erreur passagère = on s'arrête et on réessaiera ; refus de GitHub = envoi marqué ⚠ (« Réessayer » / « Annuler »), sans bloquer les suivants. Cocher puis décocher hors ligne n'envoie rien. Logique pure : `src/lib/outbox.ts` ; envoi : `sendOutbox` dans `src/actions/team.ts`.
- **GitHub** : publier, cloner (Fichiers → Cloner…, Ctrl+Maj+O), collaborateurs, **invitations reçues et nouvelles versions des collaborateurs dans la cloche** (vérifié toutes les 5 min).
- **Mode local** (Réglages) : masque Git/Partage ; sauvegardes automatiques toutes les 10 min (20 dernières, restauration réversible).
- **Modèles de projet** : 7 modèles inclus hors ligne (rapport, **travail de semestre, rapport de laboratoire, CV, compte rendu de réunion, présentation**, lettre — sans paquet, testés à la compilation) + dépôt GitHub de modèles (`typhive-app/templates` par défaut, modifiable dans Réglages, dépôts personnalisés possibles). Format d'un dépôt : un dossier par modèle contenant `template.json` (`{"name","description"}`), `preview.png` facultatif et les fichiers du projet ; `{{name}}` est remplacé par le nom du projet.
- **Édition** : Ctrl+P ouverture rapide (fichiers, titres, étiquettes, snippets) · panneau **Mise en forme** pour débutants (gras, titres, listes, tableau, image…) · **aide au survol** des fonctions Typst et **Ctrl+clic = aller à la définition** · **mise en forme du code** (typstyle, Ctrl+Alt+L) · **mode présentation** plein écran (F5) · **renommer une étiquette** `<nom>` et tous ses `@nom` (panneau Bibliographie).
- **Fichiers** : glisser-déposer pour déplacer (les `#include`, `#image`… suivent, bouton Annuler) · ✋ « je travaille sur ce fichier » (réservation partagée sur la branche technique `typhive-claims`, sans toucher au travail en cours ; avertissement à l'ouverture par un collègue).
- **Dupliquer / modèles** : Dossier ▾ → « Dupliquer ce projet… » (avec ou sans historique) ; « Ce projet est un modèle… » marque le dossier (bandeau « Mettre à jour le modèle » / « Créer un projet à partir de celui-ci »).
- **Versions automatiques** (Réglages) : « Version automatique » toutes les X minutes si le projet a changé ; regroupées dans l'historique, locales jusqu'à « Envoyer ».
- **Zotero** : exporter la collection en *Better BibTeX* « Garder à jour » vers `refs.bib` ; Typhive relit le fichier au retour dans la fenêtre (voir l'aide).
- **Langues** : interface français / anglais / allemand. Aide « Comment ça marche » (F1) et visite guidée au premier lancement.

## Publier des versions et mises à jour automatiques
`.github/workflows/release.yml` construit les installateurs Windows, macOS (Intel et Apple Silicon) et Linux quand vous poussez une étiquette :
`git tag v0.1.0 && git push origin v0.1.0` (une version brouillon est créée sur GitHub).
Pour activer la **mise à jour automatique** : `npx tauri signer generate -w typhive.key` (la clé privée `*.key` est ignorée par Git : elle ne part jamais sur GitHub ; gardez-en une copie hors du dossier), puis dans le dépôt GitHub : secret `TAURI_SIGNING_PRIVATE_KEY` (contenu de `typhive.key`, + `…_PASSWORD` si besoin) et variable `TYPHIVE_UPDATER_PUBKEY` (contenu de `typhive.key.pub`).
Sans cette clé, l'application se compile normalement, sans mise à jour automatique.

## Mises à jour de Typst et de Git : automatiques
`.github/workflows/watch-upstream.yml` regarde chaque lundi si Typst (crates.io) ou Git for Windows ont une nouvelle version.
Typst : mise à jour de `Cargo.toml`, tests, puis **pull request** (ou une *issue* si le code doit être adapté). Git : pull request pour republier (MinGit est téléchargé à chaque build).
Vous fusionnez la PR, poussez une étiquette `vX.Y.Z`, et le .exe est reconstruit ; les utilisateurs reçoivent la mise à jour dans Typhive.
Vérification manuelle : `node scripts/check-upstream.mjs`.

## Correction de grammaire (facultative, en ligne)
Réglages → « Vérifier aussi la grammaire » : le texte (sans le code) est envoyé à LanguageTool (service public ou serveur personnel). Désactivé par défaut.

## Assistant IA (facultatif, désactivé par défaut)
Réglages → Assistant IA → « Activer l'assistant IA » : un panneau apparaît à gauche, avec plusieurs discussions par projet
(rangées sur l'ordinateur). L'IA lit seulement les fichiers texte du projet ouvert (tout le projet, le fichier ouvert, ou rien),
jamais `.git` ni les images. Elle propose des modifications (blocs `<<<<<<< fichier / ======= / >>>>>>>`) que l'utilisateur
accepte ou refuse une par une, ou toutes d'un coup. Elles s'affichent dans le code même (ancien texte barré en rouge,
nouveau en vert dessous, « ✓ Accepter / ✗ Refuser » sur place : `src/lib/cm-ai-review.ts`, `src/lib/ai-review.ts`) et passent
par l'éditeur (Ctrl+Z les annule). L'IA reçoit aussi les erreurs de compilation actuelles. Les discussions se renomment (✎).
L'IA reçoit la version de Typst, le fichier principal, les paquets utilisés, la partie où se trouve le curseur, et les consignes
écrites dans `consignes-ia.md` (racine du projet, partagé par Git).
Services : Google Gemini (gratuit avec limite, par défaut), copier-coller avec une IA web (sans clé), Ollama et LM Studio
(sur l'ordinateur, 100 % gratuits, hors ligne), Groq, OpenRouter `:free`, Mistral, Cerebras, GitHub Models (gratuits avec limite),
Claude (repli automatique sur un autre modèle en cas de refus), OpenAI, DeepSeek, Grok, et tout service compatible OpenAI.
Chaque projet peut choisir son service. « Modèles disponibles » demande au service la liste de ses modèles.
Les clés vont dans le trousseau du système (sinon un fichier privé), jamais dans le projet.
Code : `crates/typhive-core/src/ai.rs`, `src/lib/ai.ts`, `src/lib/ai-edits.ts`, `src/panels/AiPanel.tsx`, `src/components/AiSettings.tsx`.
Pas de GitHub Copilot : il n'a pas d'accès simple pour une autre application (voir l'historique du projet).
L'IA reçoit aussi un aide-mémoire Typst, la liste des fonctions `#let nom(…)` du projet (aussi montrées au survol dans le code)
et, pour un document en plusieurs langues (branches fr / en / de), la consigne de modifier toutes les versions.
Réponses imparfaites rattrapées : chemin de fichier mal deviné (fichier du même nom), bloc inversé (nouveau texte en haut,
bas vide : proposé comme ajout en vert à la fin du fichier) ; « Copier » et « Insérer au curseur » donnent toujours le texte utile.

## Prêt à rendre ?
Bouton « ✓ Prêt ? » (ou Ctrl+K) : erreurs de compilation, références introuvables, `#todo` et `// TODO`, `#stabilo` /
`#highlight`, figures sans légende, version d'une langue laissée vide. Un clic ouvre l'endroit. Code : `src/lib/ready.ts`.

## Compiler vite
- **Gardez le dossier `src-tauri/target`** d'une version à l'autre (ne le supprimez pas, ne lancez pas `cargo clean`) : seul ce qui a changé est recompilé. Le plus simple est d'extraire la nouvelle archive **par-dessus** l'ancien dossier `typhive` en remplaçant les fichiers.
- `npm.cmd install` n'est utile que si `package.json` a changé.
- `npm.cmd run build:fast` ne fabrique que l'installateur `-setup.exe` (au lieu de tous les formats) : le plus rapide.
- Le profil `release` est réglé pour compiler vite (pas de LTO, 16 unités). Les versions publiées par GitHub Actions repassent en optimisation maximale.

## Raccourcis
Ctrl+K palette · Ctrl+P ouverture rapide · F5 présentation · Ctrl+Alt+L formater · Ctrl+S enregistrer+compiler · Ctrl+Shift+F recherche · Ctrl+J curseur → aperçu · Ctrl+B panneau latéral · clic dans l'aperçu → code · deux doigts (ou Ctrl + molette) : zoom de l'aperçu ou du code, Ctrl+0 taille normale du code · « ⇣ Suivre » : l'aperçu suit le curseur.
Snippets : raccourci libre (panneau Snippets) ou `préfixe` + Tab.

## Limites connues
GitHub uniquement (pas GitLab) · pas de séparateur redimensionnable ·  **non testé sous Windows/macOS** (Git embarqué MinGit, installateurs et mise à jour automatique à vérifier lors du premier build) · le dépôt de modèles par défaut `typhive-app/templates` est à créer (ou changer dans Réglages).

## Partage, contacts et catalogue de snippets

- **Contacts** (panneau Partage) : enregistrez un surnom + identifiant GitHub une fois ; le surnom s'affiche dans la liste des collaborateurs et l'historique, et on invite en choisissant dans la liste. Un bouton copie un message d'invitation pour quelqu'un qui n'a pas encore de compte.
- **Catalogue de snippets** (panneau Snippets) : dépôt GitHub contenant `snippets.json` (liste de `{ name, category, prefix, body, description }`), copie gardée hors ligne ; dépôts supplémentaires configurables.

## Affichage de l'éditeur (important)

- La fenêtre ne défile jamais ; seuls l'éditeur, l'aperçu et les panneaux ont leur défilement (un filet de sécurité remet à zéro tout défilement parasite).
- Les couleurs de la syntaxe et la mise en page de base de CodeMirror sont écrites en **CSS statique** (`src/index.css`, classes `tok-*`) : elles ne dépendent d'aucun style injecté à l'exécution. En plus, `tauri.conf.json` contient `dangerousDisableAssetCspModification: ["style-src"]` : sans cela, Tauri ajoute un « nonce » à la politique de sécurité et le moteur web ignore `'unsafe-inline'`, ce qui bloque les styles dynamiques de CodeMirror (éditeur décalé, sans couleurs, qui ne défile pas).
- Séparateur code / aperçu : glisser la barre entre les deux (double-clic : rétablir) ; la largeur est mémorisée.
- Les messages temporaires disparaissent après 5 s (le survol les garde affichés).
- Écran de lancement : « Bonjour / Hello / Hallo » selon la langue.
- Page d'accueil : projets récents repliables, retrait un par un ou « Tout effacer » (les dossiers ne sont jamais supprimés).

## Gérer Git et GitHub sans quitter l'application

Bouton **Gérer Git et GitHub…** sur la page d'accueil (aussi dans le menu « Dossier » et la palette de commandes) :
- *Sur cet ordinateur* : taille du dépôt, **nettoyer l'historique** (gc), lister puis supprimer les **fichiers non suivis**, **débrancher GitHub**, **supprimer l'historique Git** (les fichiers du projet sont toujours conservés), retirer de la liste des récents. Les actions destructrices demandent un second clic.
- *Mes dépôts GitHub* : cloner, **supprimer un dépôt** (confirmation en tapant son nom ; GitHub exige un droit supplémentaire, bouton « Autoriser la suppression »).

## Organisation du code

- **Interface** (`src/`) : les composants restent fins ; toute la logique est dans `src/actions/`, rangée par thème
  (`base`, `app`, `projects`, `files`, `compile`, `git`, `auto`, `github`, `claims`, `snippets`, `editing`).
  `src/actions.ts` n'est plus que le sommaire (`export *`) : les composants importent toujours depuis `../actions`.
  `src/actions/modules.test.ts` vérifie que chaque fichier se charge quel que soit l'ordre et qu'aucun nom n'est exporté deux fois.
- **Coque Tauri** (`src-tauri/src/`) : `lib.rs` garde l'état partagé, le démarrage et la liste `generate_handler!` ;
  les commandes sont rangées par thème dans `cmd_app.rs`, `cmd_projects.rs`, `cmd_document.rs`, `cmd_git.rs`,
  `cmd_github.rs`, `cmd_ai.rs`, et le jeton GitHub dans `tokens.rs`. Une commande doit être `pub` et enregistrée avec
  son fichier devant son nom (`cmd_git::git_status`).
- **Test de contrat** (`src/lib/tauri-contract.test.ts`) : relit `src/api.ts` et toute la coque Tauri, et vérifie noms de
  commandes, arguments (camelCase ⇄ snake_case), enregistrement, fichier de chaque commande et champs des structures échangées.
- **Cœur** (`crates/typhive-core`) : toute la logique testable (Git, GitHub, compilation, IA…). Les lectures des sorties
  de Git sont des fonctions pures testées à part (`tests/git_parsers.rs`).

## Corrections récentes
- Visite guidée : le cadre et la bulle restent toujours entièrement visibles (cibles au bord de la fenêtre comprises).
- Mode présentation : page A4 entière visible, zoom (Ctrl+molette / pincement, +/−, glisser, double-clic).
- Plan du document : le bouton indique l'action possible (« Voir ce fichier seulement » / « Voir le document entier »).
- Paquets hors ligne : seulement « Paquets utilisés par ce projet » ; message « déjà téléchargés » si tout est en cache.
- Erreur React #185 (boucle de rendu) à l'ouverture du panneau Snippets : un sélecteur du store fabriquait un tableau neuf à chaque appel. Un test (`selectors.test.ts`) interdit désormais ce motif.
- L'éditeur permet de dérouler d'environ 15 lignes après la fin du texte, pas plus.
- Revue complète (`rapport-revue-typhive.md`) : écritures atomiques de tous les fichiers (réglages, comptes, fichiers du projet, CRLF conservé), restauration de sauvegarde sans risque (extraction d'abord, projet intact si l'archive est illisible), plafond de taille des sauvegardes, import zip sécurisé (config Git nettoyée, dossiers `__MACOSX` ignorés), renommage du fichier principal suivi dans la config, renommage ne changeant que la casse, suppression protégée (`.git`, racine), recherche/remplacement insensibles à la casse pour tous les alphabets, noms de projet à caractères spéciaux, pagination GitHub (plus de 100 dépôts), suppression de dépôt refusée si le propriétaire est un autre compte, connexion GitHub tolérante aux coupures réseau, Git durci (hooks/fsmonitor désactivés, version minimale), analyse BibTeX sans plantage, orthographe en temps linéaire.
- Démarrage : le mot d'accueil est dans le HTML (affiché avant le chargement du code), l'interface n'attend plus ni le réseau ni Git, l'éditeur (CodeMirror) est chargé à la demande, Git est vérifié en arrière-plan.
- Aperçu : plus de boucle de recompilation sur un document d'une ou deux pages (la barre de défilement ne change plus la largeur disponible).
- Grammaire : tout le document est vérifié (jusqu'à 180 000 caractères), pas seulement le début.
- Page de démarrage : trois sections dépliables (Récents, Modèles officiels, Mes modèles). Le bouton « Accueil » (haut de la barre d'icônes) **ferme le projet** et y revient : tout est enregistré, puis Typhive propose d'enregistrer une version et de l'envoyer sur GitHub s'il reste du travail non envoyé (« Rester » annule).
- **Mode simple de Git** (en haut du panneau Git, « Simple / Avancé ») : Typhive enregistre une version et l'envoie sur GitHub toutes les N minutes (5 à 60), récupère le travail des autres, et le bouton « Synchroniser maintenant » fait la même chose tout de suite. Hors ligne, les versions restent sur l'ordinateur et partent au retour d'internet. L'identité Git est prise du compte GitHub connecté.
- **Barre de gauche** (`components/Rail.tsx`, classes `.rail…` de `index.css`) : une pastille de couleur, un dessin et un nom court par panneau (`RAIL`). Noms cachés par le réglage `barNames` ou si la fenêtre fait moins de 690 pixels de haut.
- **Surnoms** : le surnom donné dans « Mes contacts » s'affiche à la place du nom Git (historique, fichiers partagés, réservations ✋, notifications). La personne est reconnue par son identifiant GitHub, retrouvé dans son adresse « noreply ».
- **Orthographe par fichier ou dossier** : bouton <s>abc</s> dans le panneau Fichiers, ou cases dans le panneau Orthographe. Réglage personnel (propre à l'ordinateur), qui suit les renommages.
- **Images collées** : le chemin écrit dans le code part du fichier ouvert (`../assets/x.png` depuis `main/chapitre.typ`), comme le veut Typst.
- **Noms de projet** : les caractères refusés par Windows (`< > : " | ? *`) deviennent `-` dans le nom du dossier ; le titre du document garde le nom complet.
- Modèles officiels de Typst : catalogue Typst Universe (`packages.typst.org/preview/index.json`), recherche par nom, mot-clé, catégorie, discipline ou auteur, vignette de la première page, agrandissement, création du projet en un clic. Le catalogue, les vignettes et les archives sont gardés sur disque (recherche utilisable hors ligne après un premier chargement). Les paquets importés par le modèle sont téléchargés en arrière-plan à la création.
- Bandeau « Ce dossier est le modèle… » : bouton ✕ (mémorisé par dossier ; « Afficher le bandeau » et « Mettre à jour le modèle » restent dans le menu « Dossier »).
- Bouton « ↻ Actualiser » dans le panneau Git et dans les notifications : relit l'état local, récupère les versions des autres et les invitations GitHub, puis dit ce qui a changé.
- Mode concentration supprimé.
- Titres de versions en français : les fusions faites par Typhive s'écrivent « Fusion des changements de GitHub (main) » ; les anciens titres automatiques anglais (`Merge remote-tracking branch…`, `Update x.typ`, `Initial commit`…) sont affichés en français ou en allemand dans l'historique.
- Voyant Git en bas à droite : vert = à jour, orange = à enregistrer ou à envoyer, rouge = à recevoir (version plus récente en ligne), conflit ou fusion en cours. Le rouge passe avant l'orange. Un clic ouvre le panneau Git et revérifie. Vérification automatique toutes les 2 minutes et à chaque retour sur la fenêtre.
- « ✋ Je travaille sur ce fichier » : la réservation est partagée tout de suite, sans commit ni envoi de votre travail ni récupération chez les autres. Elle est stockée sur une branche technique `typhive-claims` (un seul fichier `claims.json`), construite sans toucher à votre dossier, à votre index ni à votre branche. Quand quelqu'un d'autre travaille sur le fichier ouvert, une barre rouge s'affiche au sommet du code (« Vérifier », « Prendre la main »). Hors ligne, réserver échoue avec un message clair plutôt que de faire croire que c'est partagé. L'ancien fichier `.typhive/claims.json` n'est plus lu.

