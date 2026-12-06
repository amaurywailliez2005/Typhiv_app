/** Fichier où l'utilisateur écrit ses consignes pour l'IA (même nom par défaut que le cœur Rust). */
export const INSTRUCTIONS_FILE = "settings/consignes-ia.md";

/**
 * Ce nom de fichier est-il celui des consignes de l'IA ? `consignes-ia.md`, `consigne-ia.md`, `Consignes_IA.md`,
 * `consigne.ia.md`… : la casse, les tirets, soulignés, espaces et points du nom sont ignorés.
 */
export function isInstructionsFile(path: string): boolean {
  const name = (path.split("/").pop() ?? "").toLowerCase();
  if (!name.endsWith(".md")) return false;
  const stem = name.slice(0, -3).replace(/[-_ .]/g, "");
  return stem === "consignesia" || stem === "consigneia";
}

/**
 * Le fichier de consignes du projet, où qu'il soit (même règle que le cœur Rust, `find_instructions`) :
 * s'il y en a plusieurs, celui de `settings/`, puis celui de la racine, puis le plus proche de la racine.
 */
export function findInstructions(paths: string[]): string | null {
  const rank = (p: string): [number, number, number] => {
    const depth = p.split("/").length - 1;
    return [p.toLowerCase().startsWith("settings/") && depth === 1 ? 0 : depth === 0 ? 1 : 2, depth, p.length];
  };
  const found = paths.filter(isInstructionsFile).sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
  return found[0] ?? null;
}

/**
 * Supprimer `path` ferait-il disparaître le fichier des consignes ? Vrai si c'est ce fichier lui-même,
 * ou un dossier qui le contient. Le déplacer ou le renommer reste permis : l'IA le retrouve partout.
 */
export function deletesInstructions(path: string, files: string[]): boolean {
  if (isInstructionsFile(path)) return true;
  const dir = path.replace(/\/+$/, "") + "/";
  return files.some((f) => f.startsWith(dir) && isInstructionsFile(f));
}

/**
 * Renommer `path` en `target` ferait-il perdre le fichier des consignes à l'IA ? Vrai si c'est ce fichier et que le nouveau
 * nom n'est plus reconnu (ex. « notes.md »). Le déplacer dans un autre dossier, ou changer la casse, reste permis.
 */
export function renameLosesInstructions(path: string, target: string): boolean {
  return isInstructionsFile(path) && !isInstructionsFile(target);
}
