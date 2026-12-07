// Toute la logique de l'application (ouvrir un projet, enregistrer, compiler, Git…).
// Les composants restent fins : ils lisent le store et appellent ces fonctions.
//
// Ce fichier est le sommaire : le code est rangé par thème dans le dossier actions/ :
//   base       outils communs (erreurs affichées, réglages, hors ligne)
//   app        démarrage, fermeture, thème, langue, mises à jour, signalement d'un problème
//   projects   ouvrir / fermer / dupliquer un projet, archives zip, modèles
//   files      fichiers et onglets, enregistrement, renommage, import
//   compile    compilation, aperçu, export, liens aperçu ⇄ code
//   git        versions, envoi et récupération, étiquettes, conflits, sauvegardes
//   auto       ce que Typhive fait tout seul (mode simple, versions et sauvegardes automatiques)
//   github     comptes GitHub
//   claims     réservations « ✋ je travaille sur ce fichier »
//   mentions   commentaires qui vous visent (« // @vous : … ») annoncés dans la cloche
//   pinned     dossiers épinglés (menu « 📌 Épinglés »)
//   team       espace « Équipe » (organisations GitHub) : projets communs et rappels internes
//   snippets   snippets de l'application et du projet
//   editing    images collées, bibliographie et étiquettes, mise en forme du code
export * from "./actions/base";
export * from "./actions/app";
export * from "./actions/projects";
export * from "./actions/files";
export * from "./actions/compile";
export * from "./actions/git";
export * from "./actions/auto";
export * from "./actions/github";
export * from "./actions/claims";
export * from "./actions/team";
export * from "./actions/pinned";
export * from "./actions/mentions";
export * from "./actions/snippets";
export * from "./actions/editing";
export { dirname } from "./lib/tree";
