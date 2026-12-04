/**
 * File d'attente par clé : les tâches qui partagent une clé s'exécutent l'une après l'autre, dans l'ordre d'appel.
 * Sert aux enregistrements d'un même fichier : deux écritures rapprochées (enregistrement automatique puis Ctrl+S)
 * ne peuvent plus se croiser sur le disque, la plus récente arrive toujours en dernier.
 */
export function makeSerial() {
  const tails = new Map<string, Promise<unknown>>();
  return function serial<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = tails.get(key) ?? Promise.resolve();
    // La tâche suivante attend la précédente, qu'elle ait réussi ou échoué.
    const run = prev.then(task, task);
    const tail = run.catch(() => undefined);
    tails.set(key, tail);
    void tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return run;
  };
}
