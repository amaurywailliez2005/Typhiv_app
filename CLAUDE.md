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
- **Pas d'IA intégrée**, **pas de co-édition en direct**, et tout ce qui marche hors ligne doit continuer à marcher.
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
  - l'installateur sort dans `src-tauri\target\release\bundle\nsis\`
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
- Catalogue des modèles officiels (Typst Universe) : format et adresses écrits de mémoire, jamais testés contre le vrai
  réseau ; en cas de souci, voir `crates/typhive-core/src/universe.rs` (`parse_index`, `thumb`, `archive`).
- Réservations « ✋ je travaille dessus » : branche Git `typhive-claims`, jamais testée contre un vrai GitHub
  (une protection de branche pourrait en interdire la création).

## Pas encore vérifié sur une vraie machine
Persistance de la connexion GitHub sur plusieurs semaines, Git embarqué (MinGit), mise à jour automatique de bout en bout,
renommage qui ne change que la casse, vrai plein écran, rotation EXIF dans « Alléger les grosses images »,
existence du dépôt `typhive-app/templates`, vitesse de démarrage réelle (WebView2).

## Livraison
Avant de dire « c'est fait » : typage + tests passent. Résume en quelques phrases ce qui change pour l'utilisateur,
puis donne la commande exacte à lancer s'il y en a une.
Un état du projet plus détaillé existe dans le Projet « TYPST_APP » (`claude/typhive-etat-du-projet.md`) et dans `README.md`.
