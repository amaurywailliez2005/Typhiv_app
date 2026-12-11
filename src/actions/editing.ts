// Aides à l'écriture : images collées, bibliographie et étiquettes, mise en forme du code.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { api, errMsg, type SearchOptions } from "../api";
import { editors, refsCache } from "../lib/bridge";
import { figSlug, renderImageTemplate, uniqueLabel } from "../lib/fig-label";
import { isTypst } from "../lib/tree";
import { pathFrom } from "../lib/relpath";
import { askText, focusedRoot, getProject, toast, useStore } from "../store";
import { refuseIfReadOnly } from "./access";
import { guard } from "./base";
import { refreshTree } from "./projects";
import { saveAll, reloadAll } from "./files";

// ───────────────────────── collage d'image (Ctrl+V) ─────────────────────────

export const DEFAULT_IMAGE_TEMPLATE = `#figure(\n  image("{path}", width: 80%),\n  caption: [Légende],\n) <{label}>`;

/** Étiquettes déjà utilisées dans le projet (dernière analyse). */
const usedLabels = (root: string) => (refsCache[root]?.labels ?? []).map((l) => l[0]);

/** Code Typst d'une image : figure + étiquette <fig:nom> unique, pour pouvoir écrire @fig:nom. `path` = null garde `{path}` à remplir plus tard. */
export function imageCode(root: string, fileName: string, path: string | null, tpl: string = imageTemplate()): string {
  const label = uniqueLabel(figSlug(fileName), usedLabels(root));
  return renderImageTemplate(tpl, { name: fileName.replace(/\.[^.]+$/, ""), path: path === null ? null : pathFromActive(root, path), label });
}

/** Chemin d'un fichier du projet tel qu'il doit être écrit dans le fichier ouvert (Typst part du dossier de ce fichier). */
export function pathFromActive(root: string, target: string): string {
  const active = getProject(root)?.active;
  return pathFrom(active && isTypst(active) ? active : null, target);
}

export function imageTemplate(): string {
  const t = useStore.getState().settings.prefs["imageTemplate"];
  return typeof t === "string" && t.trim() ? t : DEFAULT_IMAGE_TEMPLATE;
}

/** Appelé par l'éditeur quand une image est collée : ouvre la fenêtre de nommage. */
export async function pasteImageFromClipboard(root: string, file: File) {
  if (refuseIfReadOnly(root)) return;
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const url = URL.createObjectURL(file);
  const dims = await new Promise<{ w: number; h: number } | null>((res) => {
    const im = new Image();
    im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
    im.onerror = () => res(null);
    im.src = url;
  });
  useStore.setState({ modal: { type: "paste-image", root, file: file.name, mime: file.type, base64: btoa(bin), url, dims } });
}

/** Enregistre l'image dans le projet et insère le code Typst au curseur. Ne remplace jamais un fichier existant. */
export async function commitPastedImage(root: string, rel: string, base64: string, tpl: string) {
  const saved = await guard(() => api.savePastedImage(root, rel, base64));
  if (saved === undefined) return false;
  await loadRefs(root, true);
  editors[root]?.insert(imageCode(root, saved.split("/").pop() ?? saved, saved, tpl));
  await refreshTree(root);
  toast("success", saved === rel ? `Image enregistrée : ${saved}` : `Le nom existait déjà : enregistrée sous ${saved}`);
  return true;
}

// ───────────────────────── références ─────────────────────────

/** Dernière analyse de la bibliographie, par projet (deux dossiers ouverts côte à côte ont chacun leur délai). */
const refsAt = new Map<string, number>();
/** Relit la bibliographie et les étiquettes du projet (au plus une fois toutes les 3 s sauf `force`). */
export async function loadRefs(root: string, force = false) {
  if (!force && Date.now() - (refsAt.get(root) ?? 0) < 3000 && refsCache[root]) return refsCache[root];
  refsAt.set(root, Date.now());
  try {
    const r = await api.bibAnalyze(root);
    refsCache[root] = r;
    return r;
  } catch {
    return refsCache[root];
  }
}

/** Met en forme le fichier Typst ouvert (typstyle) en gardant le curseur ; Ctrl+Alt+L. */
export async function formatCurrent() {
  const root = focusedRoot();
  if (refuseIfReadOnly(root)) return;
  const h = root ? editors[root] : undefined;
  const path = root ? getProject(root)?.active : null;
  if (!root || !h || !path || !/\.typ$/i.test(path)) return toast("info", "Ouvrez un fichier .typ pour le mettre en forme.");
  try {
    const before = h.getText();
    const after = await api.formatTypst(before);
    if (after === before) return toast("info", "Le code était déjà bien présenté.");
    // Texte modifié pendant la mise en forme : la remplacer effacerait ce qui vient d'être tapé.
    if (h.getText() !== before) return toast("info", "Le texte a changé pendant la mise en forme : rien n'a été modifié, relancez-la.");
    h.replaceAll(after);
    toast("success", "Code mis en forme (Ctrl+Z pour annuler)");
  } catch (e) {
    toast("error", errMsg(e));
  }
}

/** « Tout remplacer » (panneau Rechercher). La frappe est enregistrée d'abord : les fichiers modifiés sont relus ensuite. */
export async function replaceInProject(root: string, options: SearchOptions, withText: string): Promise<boolean> {
  if (!(await saveAll(root))) { toast("error", "Certains fichiers n'ont pas pu être enregistrés : rien n'a été remplacé."); return false; }
  const done = await guard(() => api.replaceProject(root, options, withText));
  if (!done) return false;
  await reloadAll(root);
  toast("success", `${done.reduce((a, d) => a + d[1], 0)} remplacement(s) dans ${done.length} fichier(s)`);
  return true;
}

/** Renomme une étiquette <nom> et toutes les références @nom du projet. */
export async function renameLabel(root: string, old: string) {
  if (refuseIfReadOnly(root)) return;
  const to = await askText({ title: `Renommer l'étiquette <${old}>`, label: "Nouveau nom (toutes les références @" + old + " seront mises à jour)", initial: old, confirm: "Renommer" });
  const name = to?.trim().replace(/^[<@]|>$/g, "");
  if (!name || name === old) return;
  // Les fichiers sont réécrits sur le disque puis relus : une frappe pas encore enregistrée serait écrasée.
  if (!(await saveAll(root))) return toast("error", "Certains fichiers n'ont pas pu être enregistrés : l'étiquette n'a pas été renommée.");
  const files = await guard(() => api.renameLabel(root, old, name));
  if (!files) return;
  await reloadAll(root);
  toast("success", files.length ? `Étiquette renommée dans ${files.length} fichier(s)` : "Aucune référence trouvée à mettre à jour");
}
