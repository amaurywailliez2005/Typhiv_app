/**
 * Chemin à écrire dans le fichier `fromFile` pour désigner `target` (les deux relatifs à la racine du projet).
 * Typst lit un chemin relatif depuis le dossier du fichier qui le contient : une image `assets/a.png` citée
 * depuis `main/chap.typ` doit s'écrire `../assets/a.png`, sinon Typst la cherche dans `main/assets/`.
 * Sans fichier de départ connu, on écrit le chemin depuis la racine du projet (`/assets/a.png`).
 */
export function pathFrom(fromFile: string | null | undefined, target: string): string {
  const t = target.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!fromFile) return "/" + t;
  const dir = fromFile.replace(/\\/g, "/").replace(/^\/+/, "").split("/").slice(0, -1);
  const parts = t.split("/");
  let common = 0;
  while (common < dir.length && common < parts.length - 1 && dir[common] === parts[common]) common++;
  return [...Array(dir.length - common).fill(".."), ...parts.slice(common)].join("/");
}
