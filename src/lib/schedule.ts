// Tâches périodiques (sauvegardes, synchronisation automatique) : « est-ce le moment ? ».
//
// On ne regarde PAS si l'horloge tombe pile sur un multiple de N minutes : le moteur web retarde les minuteries d'une
// fenêtre en arrière-plan ou au réveil de l'ordinateur, et une vérification à 9 min 59 s puis à 11 min 00 s sautait la
// minute 10 (donc la sauvegarde). On compare plutôt au dernier passage réussi : une tâche en retard part au tick suivant.

/** La tâche dont le dernier passage date de `last` (ms) doit-elle repartir à `now`, avec un intervalle de `everyMs` ? */
export function isDue(last: number, now: number, everyMs: number): boolean {
  if (!(everyMs > 0)) return false;
  // Horloge de l'ordinateur reculée (changement d'heure manuel, synchronisation) : on repart de maintenant.
  if (now < last) return true;
  return now - last >= everyMs;
}

/**
 * Mémoire des derniers passages, par projet. `start` sert de point de départ : la première exécution a lieu un intervalle
 * complet après l'ouverture de l'application (comme avant), pas tout de suite.
 */
export function makeSchedule(start: number) {
  const last = new Map<string, number>();
  return {
    /** Vrai si la tâche de `key` doit partir maintenant. */
    due: (key: string, now: number, everyMs: number) => isDue(last.get(key) ?? start, now, everyMs),
    /** À appeler quand la tâche de `key` a été faite. */
    done: (key: string, now: number) => void last.set(key, now),
  };
}
