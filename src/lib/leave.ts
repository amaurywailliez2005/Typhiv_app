/** Ce qu'il faut demander avant de fermer un projet (retour à l'accueil). */
export type LeaveQuestion =
  | "none" // rien en attente : on ferme sans rien demander
  | "send" // relié à GitHub et en ligne : enregistrer une version (si besoin) puis l'envoyer
  | "send-later" // relié à GitHub mais hors ligne : enregistrer une version, envoyée au retour d'internet
  | "version"; // Git sans GitHub : proposer d'enregistrer une version

export interface LeaveState {
  isRepo: boolean;
  hasRemote: boolean;
  inMerge: boolean;
  /** fichiers modifiés depuis la dernière version */
  changed: number;
  /** versions pas encore envoyées */
  ahead: number;
  online: boolean;
}

export function leaveQuestion(s: LeaveState): LeaveQuestion {
  // Une fusion en cours se règle dans le panneau Git : on ne crée pas de version par-dessus.
  if (!s.isRepo || s.inMerge) return "none";
  if (s.hasRemote) {
    if (!s.changed && !s.ahead) return "none";
    if (!s.online) return s.changed ? "send-later" : "none";
    return "send";
  }
  return s.changed ? "version" : "none";
}
