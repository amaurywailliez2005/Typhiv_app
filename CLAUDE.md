# Typhive — instructions pour Claude Code

Typhive est une alternative **locale et gratuite** à l'éditeur web de Typst.
Pile : Tauri 2 + cœur Rust `crates/typhive-core` + React / TypeScript / Tailwind v4 + CodeMirror 6.
Typst 0.15.1 est embarqué. Collaboration par Git / GitHub. Doit fonctionner **hors ligne**.

L'utilisateur parle **français**. Réponds en français, simplement, sans jargon : il ne programme pas.
Dis toujours honnêtement ce qui n'a PAS été testé sur un vrai Windows ou un vrai GitHub.

## Règles à ne jamais enfreindre
- Le texte de l'interface est écrit **en français dans le code** ; les traductions anglaise et allemande
  sont dans `src/i18n/en.ts` et `src/i18n/de.ts`, avec **exactement les mêmes clés** (un test le vérifie).
  Toute nouvelle phrase visible = une entrée dans les deux fichiers.
- **Pas de co-édition en direct**, et tout ce qui marche hors ligne doit continuer à marcher.
- L'**assistant IA** (demandé par l'utilisateur) reste **facultatif et désactivé par défaut** : il ne lit que les fichiers texte
  du projet ouvert, ses modifications ne s'appliquent qu'après « Accepter » (une par une ou toutes), et ses clés vont dans
  le trousseau du système (jamais dans le dépôt). Consignes par projet : fichier `consignes-ia.md` à la racine du projet.
  Garder ce module léger : un appel HTTP par question, sans nouvelle dépendance.
- Des tests **réels et sérieux** pour chaque changement (pas de version « vite fait »).
- Ne jamais mettre de clé, jeton ou mot de passe dans le dépôt (`*.key` est ignoré par Git).

## Commandes utiles
- Typage : `npx tsc --noEmit`
- Tests de l'interface : `npx vitest run`
- Construction de l'interface : `npx vite build`
- Tests du cœur Rust : `cargo test -p typhive-core` (pas `--workspace`)
  - un seul filtre de test par appel à `cargo test`
- Vérifier le code Tauri : `cargo check -p typhive` (long à froid, rapide ensuite)
- Compiler l'application pour l'utilisateur (PowerShell) : `npm.cmd run build:fast`
  - ne **jamais** lancer `cargo clean` (la compilation devient très longue)
  - l'installateur sort dans `target\release\bundle\nsis\` (à la racine du projet, pas dans `src-tauri`)
  - cet `.exe` local n'a PAS de mise à jour automatique

## Publier une version (mise à jour automatique)
1. Pousser le code : `git add -A`, `git commit`, `git push`.
2. Créer une **nouvelle** étiquette `vX.Y.Z` (jamais réutilisée) : `git tag vX.Y.Z` puis `git push origin vX.Y.Z`.
3. GitHub Actions (`.github/workflows/release.yml`) construit Windows, macOS et Linux, signe les mises à jour
   et crée un **brouillon** de release. Il faut cliquer sur **Publish release** pour le publier.
- Le numéro de version de l'application est pris dans l'étiquette.
- Variables / secrets du dépôt : `TYPHIVE_UPDATER_PUBKEY` (variable, contenu complet de `typhive.key.pub`),
  `TAURI_SIGNING_PRIVATE_KEY` et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (secrets).
- Les tests de la construction GitHub sont non bloquants : un échec s'affiche en rouge mais n'arrête pas la publication.

## Pièges connus
- Quand l'utilisateur extrait une archive par-dessus son dossier, les fichiers **supprimés** restent chez lui
  (c'est ainsi que `FocusMode.tsx` a cassé la construction). Quand tu supprimes un fichier, dis-le-lui explicitement.
- Arguments des commandes Tauri : camelCase côté JS, snake_case côté Rust.
- Commandes Tauri rangées par thème dans `src-tauri/src/cmd_*.rs` (`pub`, enregistrées dans `lib.rs` avec le fichier devant :
  `cmd_git::git_status`) ; logique de l'interface dans `src/actions/*.ts` (`src/actions.ts` = sommaire). Voir DEVELOPPEMENT.md.
- Catalogue des modèles officiels (Typst Universe) : format et adresses écrits de mémoire, jamais testés contre le vrai
  réseau ; en cas de souci, voir `crates/typhive-core/src/universe.rs` (`parse_index`, `thumb`, `archive`).
- Espace « Équipe » (organisations GitHub, rappels dans `<équipe>/typhive-equipe/rappels.json`) : jamais testé contre un vrai GitHub ;
  une organisation qui restreint les applications tierces cache ses dépôts privés à Typhive tant qu'un administrateur ne l'a pas autorisé.
  Sous-équipes (teams GitHub, dépôt `typhive-equipe-<sous-équipe>`) et discussions (issues de ces dépôts) : jamais testées contre un vrai GitHub non plus.
  Page « Équipes » (organigramme, membres, teams fermées) et projets en lecture seule (`src/lib/readonly.ts`) : testés contre un faux serveur, pas contre un vrai GitHub.
  Outils d'administrateur (`org_admin.rs`, autorisation `admin:org`), renommage sur GitHub et choix automatique du compte : testés contre un faux serveur seulement ; déplacement vers un autre disque jamais essayé avec un vrai second disque.
  Modèles d'équipe et de sous-équipe (`team_templates.rs`, dossier `modeles/` du dépôt de l'espace) : testés contre un faux serveur seulement. L'ancienne version (activation, propositions, éditeurs) a été retirée à la demande de l'utilisateur : rester simple.
- Toute nouvelle commande Tauri qui reçoit `rootPath` se range dans `src/lib/readonly.ts` (lecture ou écriture) : un test le vérifie.
- Réservations « ✋ je travaille dessus » : branche Git `typhive-claims`, jamais testée contre un vrai GitHub
  (une protection de branche pourrait en interdire la création).

## Pas encore vérifié sur une vraie machine
(Vérifié par l'utilisateur en décembre 2026 : la mise à jour automatique fonctionne et la connexion GitHub survit à une mise à jour.)
Persistance de la connexion GitHub sur plusieurs semaines, Git embarqué (MinGit),
zoom à deux doigts sur un vrai pavé tactile (testé seulement par calcul ; sous Windows il arrive comme Ctrl + molette),
aperçus des modèles officiels (adresses `thumbnails/…-small.webp` vérifiées sur 3 modèles seulement),
renommage qui ne change que la casse, vrai plein écran, rotation EXIF dans « Alléger les grosses images »,
existence du dépôt `typhive-app/templates`, vitesse de démarrage réelle (WebView2),
assistant IA contre les vrais services (Gemini, Ollama, Groq, OpenRouter, Claude : testés seulement contre un faux serveur ;
noms de modèles par défaut écrits de mémoire, à vérifier en cas d'erreur 404).

## Livraison
Avant de dire « c'est fait » : typage + tests passent. Résume en quelques phrases ce qui change pour l'utilisateur,
puis donne la commande exacte à lancer s'il y en a une.
Un état du projet plus détaillé existe dans le Projet « TYPST_APP » (`claude/typhive-etat-du-projet.md`) et dans `DEVELOPPEMENT.md` (le `README.md` est la page de présentation pour les utilisateurs).
