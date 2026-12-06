// Compilation, aperçu (mémoire des pages), export, et liens aperçu ⇄ code.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, errMsg, type CompileRequest, type JumpTarget } from "../api";
import { editors, previews } from "../lib/bridge";
import { basename, isTypst } from "../lib/tree";
import { t } from "../i18n";
import { dirtyPaths, getProject, toast, updateProject, useStore, type CompileMode, type PageData, type Project, type View } from "../store";
import { guard, setPref } from "./base";
import { saveAll, openFile } from "./files";
import { loadRefs } from "./editing";

// ───────────────────────── compilation ─────────────────────────

export function compileTarget(p: Project): string | null {
  if (p.compileMode === "current") return p.active && isTypst(p.active) ? p.active : p.main;
  return p.main;
}

const compileTimers = new Map<string, ReturnType<typeof setTimeout>>();
const compileSeq = new Map<string, number>();

export function requestCompile(root: string, immediate = false) {
  clearTimeout(compileTimers.get(root));
  compileTimers.set(root, setTimeout(() => void runCompile(root), immediate ? 0 : 250));
}

function overlayOf(p: Project): Record<string, string> {
  return Object.fromEntries(dirtyPaths(p).filter((f) => isTypst(f) || f.endsWith(".bib") || f.endsWith(".yml")).map((f) => [f, p.buffers[f]]));
}

async function runCompile(root: string) {
  const p = getProject(root);
  if (!p) return;
  const main = compileTarget(p);
  if (!main) {
    updateProject(root, { compile: { ...p.compile, pages: [], diagnostics: [], done: false, busy: false } });
    return;
  }
  const seq = (compileSeq.get(root) ?? 0) + 1;
  compileSeq.set(root, seq);
  updateProject(root, (q) => ({ compile: { ...q.compile, busy: true } }));
  const request: CompileRequest = { root, main, overlay: overlayOf(p) };
  let out;
  try {
    out = await api.compile(request);
  } catch (e) {
    out = { ok: false, superseded: false, pages: [], ms: 0, words: 0, diagnostics: [{ severity: "error" as const, file: null, line: 1, column: 1, end_line: 1, end_column: 1, message: errMsg(e), hints: [] }] };
  }
  if (compileSeq.get(root) !== seq || out.superseded) return; // une compilation plus récente est en cours
  const cur = getProject(root);
  if (!cur) return;
  if (!out.ok) {
    updateProject(root, { compile: { ...cur.compile, ok: false, busy: false, ms: out.ms, diagnostics: out.diagnostics, done: true } });
    return;
  }
  // Une page dont le contenu n'a pas changé garde son image ; les autres seront redessinées quand elles seront visibles.
  const old = new Map(cur.compile.pages.map((pg) => [pg.hash, pg]));
  const pages: PageData[] = out.pages.map((pg) => {
    const reused = old.get(pg.hash);
    return reused ? { ...reused, index: pg.index } : { index: pg.index, width: pg.width, height: pg.height, hash: pg.hash, url: null };
  });
  const keep = new Set(pages.map((pg) => pg.url).filter(Boolean));
  cur.compile.pages.filter((pg) => pg.url && !keep.has(pg.url)).forEach((pg) => releaseUrl(pg.url));
  updateProject(root, { compile: { ok: true, busy: false, ms: out.ms, words: out.words, diagnostics: out.diagnostics, pages, done: true } });
  void loadRefs(root);
}

// ───────────────────────── mémoire de l'aperçu ─────────────────────────
// Seules les pages proches de l'écran gardent leur image ; les autres sont libérées (plafond en octets).
// C'est ce qui évite de saturer la mémoire du moteur web sur un document de 300 pages avec photos.

const PAGE_BUDGET_BYTES = 60 * 1024 * 1024;
export const near = new Map<string, Set<string>>();
const lastUsed = new Map<string, number>();
const rendering = new Set<string>();

/** Signale qu'une page est (ou n'est plus) proche de la zone visible. */
export function setNear(root: string, hash: string, isNear: boolean) {
  let set = near.get(root);
  if (!set) near.set(root, (set = new Set()));
  if (isNear) {
    set.add(hash);
    lastUsed.set(root + "\0" + hash, Date.now());
  } else {
    set.delete(hash);
  }
}

export function releaseUrl(url: string | null) {
  if (url && url.startsWith("blob:")) URL.revokeObjectURL(url);
}

function evictPages(root: string) {
  const p = getProject(root);
  if (!p) return;
  let total = p.compile.pages.reduce((n, pg) => n + (pg.url ? pg.bytes ?? 0 : 0), 0);
  if (total <= PAGE_BUDGET_BYTES) return;
  const nearSet = near.get(root) ?? new Set<string>();
  const candidates = p.compile.pages
    .filter((pg) => pg.url && !nearSet.has(pg.hash))
    .sort((a, b) => (lastUsed.get(root + "\0" + a.hash) ?? 0) - (lastUsed.get(root + "\0" + b.hash) ?? 0));
  const drop = new Set<string>();
  for (const c of candidates) {
    if (total <= PAGE_BUDGET_BYTES) break;
    total -= c.bytes ?? 0;
    drop.add(c.hash);
    releaseUrl(c.url);
  }
  if (drop.size) {
    updateProject(root, (q) => ({
      compile: { ...q.compile, pages: q.compile.pages.map((pg) => (drop.has(pg.hash) ? { ...pg, url: null, bytes: 0 } : pg)) },
    }));
  }
}

/** Dessine une page de l'aperçu (appelé quand elle approche de l'écran). `widthPx` sert aux pages lourdes (images). */
export async function ensurePage(root: string, hash: string, widthPx: number) {
  const page = getProject(root)?.compile.pages.find((pg) => pg.hash === hash);
  if (!page) return;
  const stale = page.url && page.kind === "png" && page.px !== widthPx;
  if (page.url && !stale) return;
  const key = `${root}\0${hash}\0${widthPx}`;
  if (rendering.has(key)) return;
  rendering.add(key);
  try {
    const r = await api.renderPage(root, page.index, hash, widthPx);
    if (r === null) return; // le document a changé entre-temps : la compilation suivante redemandera
    const url = r.kind === "svg" ? URL.createObjectURL(new Blob([r.data], { type: "image/svg+xml" })) : r.data;
    const cur = getProject(root)?.compile.pages.find((pg) => pg.hash === hash);
    if (!cur) return releaseUrl(url);
    releaseUrl(cur.url);
    updateProject(root, (q) => ({
      compile: { ...q.compile, pages: q.compile.pages.map((pg) => (pg.hash === hash ? { ...pg, url, kind: r.kind, bytes: r.bytes, px: widthPx } : pg)) },
    }));
    lastUsed.set(root + "\0" + hash, Date.now());
    evictPages(root);
  } catch (e) {
    void api.logEvent("ERREUR-APERCU", errMsg(e));
  } finally {
    rendering.delete(key);
  }
}

export function setCompileMode(root: string, mode: CompileMode) {
  updateProject(root, { compileMode: mode });
  requestCompile(root, true);
}

export function setView(root: string, view: View) {
  updateProject(root, { view });
}

/** pdfa : PDF/A-2b, la norme d'archivage (même rendu, métadonnées et polices vérifiées). */
export type ExportFormat = "pdf" | "pdfa" | "png" | "svg";

export async function exportDoc(root: string, format: ExportFormat, where: "ask" | "build", ppi = 150) {
  const p = getProject(root);
  if (!p) return;
  const main = compileTarget(p);
  if (!main) return toast("error", "Aucun fichier .typ à compiler.");
  await saveAll(root);
  const ext = format === "pdfa" ? "pdf" : format;
  const label = format === "pdfa" ? "PDF/A" : format.toUpperCase();
  const name = basename(main).replace(/\.typ$/i, "") + "." + ext;
  let dest: string | null;
  if (where === "ask") {
    dest = await saveDialog({ title: t("Enregistrer en {0}").replace("{0}", label), defaultPath: `${root}/${name}`, filters: [{ name: label, extensions: [ext] }] });
  } else {
    dest = `${root}/build/${name}`;
  }
  if (!dest) return;
  const target = dest;
  // Le texte en cours part aussi (même un fichier que le disque a refusé d'enregistrer) : l'export est identique à l'aperçu.
  const now = getProject(root);
  const overlay = now ? overlayOf(now) : {};
  const files = await guard(() => api.exportPages({ root, main, overlay }, target, format, ppi));
  if (files === undefined) {
    useStore.setState({ problemsOpen: true });
    return;
  }
  const what = format === "pdf" ? "PDF enregistré" : format === "pdfa" ? "PDF/A enregistré" : files.length > 1 ? `${files.length} images ${format.toUpperCase()} enregistrées` : `Image ${format.toUpperCase()} enregistrée`;
  toast("success", what, { label: "Afficher", run: () => void revealItemInDir(files[0] ?? target) });
}

export const exportPdf = (root: string, where: "ask" | "build") => exportDoc(root, "pdf", where);

// ───────────────────────── aperçu ⇄ code ─────────────────────────

export async function followJump(root: string, t: JumpTarget) {
  if (t.kind === "url" && t.url) {
    if (/^https?:\/\//i.test(t.url)) await openUrl(t.url);
  } else if (t.kind === "file" && t.file) {
    if (t.file.startsWith("@")) return toast("info", `Code d'un paquet : ${t.file}`);
    await openFile(root, t.file);
    setTimeout(() => editors[root]?.goTo(t.line, t.column), 30);
  } else if (t.kind === "page") {
    previews[root]?.scrollTo(t.page, t.x, t.y);
  }
}

/** Bouton « Aperçu » (interrupteur) : l'activer va tout de suite à l'endroit du curseur (ou au début de la sélection),
 *  puis l'aperçu suit ce qu'on écrit ; le désactiver laisse l'aperçu fixe (on le fait défiler à la souris). */
export async function toggleFollow(root: string) {
  const on = !previewFollows();
  await setPref("previewFollow", on);
  if (!on) return;
  const p = getProject(root);
  const cur = editors[root]?.cursor();
  if (!p?.active || !cur || !isTypst(p.active)) return;
  const t = await api.previewLocate(root, p.active, cur.line, cur.column).catch(() => null);
  if (t && t.kind === "page") {
    previews[root]?.scrollTo(t.page, t.x, t.y);
    previews[root]?.flash(t.page, t.x, t.y);
  }
  editors[root]?.focus(); // on peut continuer à écrire tout de suite
}

export async function locateInPreview(root: string) {
  const p = getProject(root);
  const cur = editors[root]?.cursor();
  if (!p?.active || !cur || !isTypst(p.active)) return;
  if (p.view === "code") setView(root, "both");
  const t = await api.previewLocate(root, p.active, cur.line, cur.column).catch(() => null);
  if (t && t.kind === "page") {
    previews[root]?.scrollTo(t.page, t.x, t.y);
    previews[root]?.flash(t.page, t.x, t.y);
  } else {
    toast("info", "Cet endroit du code n'apparaît pas dans l'aperçu.");
  }
}

/** L'aperçu suit ce qu'on écrit (réglage « previewFollow ») : seulement après un clic sur « Aperçu ». Sinon il reste fixe. */
export const previewFollows = () => useStore.getState().settings.prefs["previewFollow"] === true;

const followTimers: Record<string, ReturnType<typeof setTimeout> | undefined> = {};
/**
 * Quand on écrit ou qu'on déplace le curseur, l'aperçu va à l'endroit correspondant, sans clignotement et
 * seulement s'il n'est pas déjà visible. Après une frappe, on attend la compilation (positions à jour).
 */
export function followCursor(root: string, file: string, typed: boolean) {
  clearTimeout(followTimers[root]);
  if (!previewFollows() || !isTypst(file)) return;
  followTimers[root] = setTimeout(async () => {
    const p = getProject(root);
    if (!p || p.view === "code" || p.active !== file || p.compile.busy || !previews[root]) return;
    const cur = editors[root]?.cursor();
    if (!cur) return;
    const t = await api.previewLocate(root, file, cur.line, cur.column).catch(() => null);
    if (t && t.kind === "page") previews[root]?.reveal(t.page, t.x, t.y);
  }, typed ? 1200 : 350);
}
