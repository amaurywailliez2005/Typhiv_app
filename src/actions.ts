// Toute la logique de l'application (ouvrir un projet, enregistrer, compiler, Git…).
// Les composants restent fins : ils lisent le store et appellent ces fonctions.
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  api, errMsg, type Choice, type CompileRequest, type JumpTarget, type Snippet,
} from "./api";
import { editors, previews, refsCache } from "./lib/bridge";
import { figSlug, renderImageTemplate, uniqueLabel } from "./lib/fig-label";
import { basename, dirname, isTypst } from "./lib/tree";
import { makeSerial } from "./lib/serial";
import { pathFrom } from "./lib/relpath";
import { personName } from "./lib/people";
import { loadSession, restorable, saveSession } from "./lib/session";
import { accountOfProject, accountToSwitchTo, withProjectAccount } from "./lib/accounts";
import { currentLang, detectLang, setLang, startI18n, t, type UiLang } from "./i18n";
import { withoutTeamNotices } from "./lib/notices";
import { deletesInstructions } from "./lib/instructions";
import { leaveQuestion } from "./lib/leave";
import { startNotifications } from "./notifications";
import { followSpellOffRename, loadProjectWords, warmSpelling } from "./spell-actions";
import { parseCodeSnippets, stringifyCodeSnippets } from "./lib/snippet-syntax";
import {
  askChoice, askConfirm, askText, dirtyPaths, emptyProject, focusedRoot, getProject, toast, updateProject, useStore,
  type ChoiceDraft, type CompileMode, type PageData, type Project, type View,
} from "./store";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Exécute une action et affiche l'erreur éventuelle sous forme de notification. */
export async function guard<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    toast("error", errMsg(e));
    return undefined;
  }
}

// ───────────────────────── fermeture, journal, hors ligne ─────────────────────────

/** La fenêtre se ferme pour de bon (après les questions). */
let closing = false;
/** Les questions de fermeture sont affichées : un 2e clic sur ✕ ne ferme pas sans réponse. */
let asking = false;

/**
 * Fermeture de l'application : tout est enregistré sur le disque, puis on dit où en est le travail. Si des modifications
 * ne sont pas encore sur GitHub (ou dans aucune version), on propose de les envoyer ; sinon on confirme simplement
 * « Vos fichiers sont enregistrés ». Rien ne se ferme sans réponse.
 */
async function quitSafely() {
  if (closing || asking) return;
  asking = true;
  try {
    const panes = [...new Set(useStore.getState().panes)];
    let answered = false;
    for (const root of panes) {
      const r = await leaveProjectDetailed(root, false);
      if (r === "stay") return;
      if (r === "answered") answered = true;
    }
    if (!answered) {
      const go = await askChoice({
        title: "Quitter Typhive",
        message: panes.length ? "✓ Vos fichiers sont enregistrés sur l'ordinateur. Voulez-vous quitter Typhive ?" : "Voulez-vous quitter Typhive ?",
        options: [
          { id: "stay", label: "Rester" },
          { id: "quit", label: "Quitter", kind: "primary" },
        ],
      });
      if (go !== "quit") return;
    }
    closing = true;
  } finally {
    asking = false;
  }
  const win = getCurrentWindow();
  try {
    await win.destroy();
  } catch {
    await win.close().catch(() => {});
  }
}

function watchEnvironment() {
  window.addEventListener("online", () => useStore.setState({ online: true }));
  window.addEventListener("offline", () => useStore.setState({ online: false }));
  window.addEventListener("error", (e) => void api.logEvent("ERREUR-INTERFACE", `${e.message} (${e.filename}:${e.lineno})`));
  window.addEventListener("unhandledrejection", (e) => void api.logEvent("ERREUR-INTERFACE", `Promesse rejetée : ${errMsg(e.reason)}`));
  getCurrentWindow().onCloseRequested((e) => {
    if (closing) return;
    e.preventDefault();
    void quitSafely();
  }).catch(() => {});
}

/** Retient les onglets et l'affichage de chaque projet ouvert, pour les retrouver à la réouverture. */
function watchSessions() {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const last = new Map<string, string>();
  useStore.subscribe((s) => {
    for (const [root, p] of Object.entries(s.projects)) {
      if (!p.tree.length && !p.tabs.length) continue; // pas encore chargé
      const snap = { tabs: p.tabs, active: p.active, compileMode: p.compileMode, view: p.view, collapsed: p.collapsed, selectedDir: p.selectedDir };
      const key = JSON.stringify(snap);
      if (last.get(root) === key) continue;
      last.set(root, key);
      clearTimeout(timers.get(root));
      timers.set(root, setTimeout(() => saveSession(root, snap), 400));
    }
  });
}

/**
 * Vérifie en arrière-plan que GitHub accepte toujours le jeton enregistré. Une panne de réseau ou de GitHub ne change
 * rien : on reste connecté (le jeton ne s'efface jamais tout seul). Seul un refus explicite de GitHub déconnecte.
 */
export async function verifyGithub(hadAccount: boolean) {
  const u = await api.githubUser().then((x) => ({ ok: true as const, x })).catch(() => ({ ok: false as const, x: null }));
  if (!u.ok) return; // erreur inattendue : on ne touche à rien
  if (u.x) {
    useStore.setState({ user: u.x });
    void loadAccounts();
  } else if (hadAccount) {
    // Le compte actif est refusé : si un autre compte enregistré marche encore, on passe dessus au lieu de tout couper.
    const book = await api.githubAccounts().catch(() => null);
    const dead = book?.active ?? null;
    for (const a of book?.accounts ?? []) {
      if (dead && a.login.toLowerCase() === dead.toLowerCase()) continue;
      const ok = await api.githubSwitch(a.login).catch(() => null);
      if (ok) {
        useStore.setState({ user: ok });
        void loadAccounts();
        toast("info", t("La connexion du compte GitHub « {dead} » a expiré : Typhive utilise maintenant « {ok} ».", { dead: dead ?? "?", ok: ok.login }),
          { label: "Se reconnecter", run: () => useStore.setState({ modal: { type: "login" } }) });
        return;
      }
    }
    if (dead) await api.githubSwitch(dead).catch(() => null); // aucun autre ne marche : on garde le compte d'origine
    useStore.setState({ user: null });
    toast("error", "GitHub ne reconnaît plus cette connexion (jeton révoqué ou expiré) : reconnectez-vous une fois, elle sera ensuite conservée.");
  }
}

/** Vérifie qu'on est en ligne avant une action GitHub ; sinon explique calmement. */
export function requireOnline(silent = false): boolean {
  if (useStore.getState().online) return true;
  if (!silent) toast("info", "Vous êtes hors ligne : cette action a besoin d'internet. Votre travail reste enregistré sur l'ordinateur.");
  return false;
}

// ───────────────────────── démarrage ─────────────────────────

export async function init() {
  applyTheme(useStore.getState().theme);
  // Seulement des lectures locales : l'interface s'affiche sans attendre le réseau ni le lancement de Git.
  const [settings, snippets, user, book] = await Promise.all([
    api.getSettings(),
    api.getSnippets(),
    api.githubUserCached().catch(() => null),
    api.githubAccounts().catch(() => null),
  ]);
  const saved = settings.prefs["uiLang"];
  const lang: UiLang = saved === "fr" || saved === "en" || saved === "de" ? saved : detectLang();
  startI18n(lang);
  rememberLang(lang);
  useStore.setState({ settings, snippets, user, accounts: book?.accounts ?? [], ready: true });
  void api.appInfo().then((info) => useStore.setState({ info })).catch(() => {});
  void verifyGithub(!!user);
  window.addEventListener("online", () => void verifyGithub(!!useStore.getState().user));
  api.checkTypstUpdate().then((u) => u.update_available && useStore.setState({ typstUpdate: u })).catch(() => {});
  const initial = await api.initialProject().catch(() => null);
  if (initial) await openProjectAt(initial);
  getCurrentWebview()
    .onDragDropEvent((e) => {
      const t = e.payload.type;
      if (t === "enter" || t === "over") useStore.setState({ dropActive: true });
      else if (t === "leave") useStore.setState({ dropActive: false });
      else if (t === "drop") {
        useStore.setState({ dropActive: false });
        void importDropped(e.payload.paths);
      }
    })
    .catch(() => {});
  watchEnvironment();
  setTimeout(warmSpelling, 1500);
  startNotifications();
  setTimeout(() => void checkAppUpdate(), 8000);
  setInterval(() => void checkAppUpdate(), 6 * 3_600_000);
  if (useStore.getState().settings.prefs["tourDone"] !== true) setTimeout(() => { if (!useStore.getState().modal) useStore.setState({ tour: 0 }); }, 1200);
  watchSessions();
  setInterval(autoSyncTick, 60_000);
  setInterval(() => void simpleTick(), 60_000);
  // Retour d'internet : en mode simple, les versions gardées hors ligne partent tout de suite.
  window.addEventListener("online", () => { if (simpleMode()) for (const r of useStore.getState().panes) if ((getProject(r)?.git?.ahead ?? 0) > 0) void syncNow(r, { silent: true }); });
  setInterval(() => void backupTick(), 60_000);
  setInterval(() => void autoVersionTick(), 60_000);
}

export function applyTheme(theme: "dark" | "light") {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("typhive-theme", theme); } catch { /* stockage indisponible */ }
}

export function toggleTheme() {
  const theme = useStore.getState().theme === "dark" ? "light" : "dark";
  useStore.setState({ theme });
  applyTheme(theme);
}

export async function saveSettingsPatch(patch: Partial<ReturnType<typeof useStore.getState>["settings"]>) {
  const settings = { ...useStore.getState().settings, ...patch };
  useStore.setState({ settings });
  await guard(() => api.saveSettings(settings));
}

// ───────────────────────── projets ─────────────────────────

export async function openProjectAt(root: string, pane?: number, opts?: { remember?: boolean }) {
  const main = await guard(() => api.openProject(root, opts?.remember !== false));
  if (main === undefined) return;
  useStore.setState({ home: false });
  void loadProjectSnippets(root);
  void loadProjectWords(root);
  {
    // Ce projet a son compte GitHub : on bascule dessus automatiquement.
    const st = useStore.getState();
    const target = accountToSwitchTo(st.settings.prefs, root, st.user?.login ?? null, st.accounts.map((a) => a.login));
    if (target) await switchAccount(target, true);
  }
  const s = useStore.getState();
  const existing = s.panes.indexOf(root);
  if (existing >= 0) {
    useStore.setState({ focus: existing });
    return;
  }
  const target = pane ?? (s.panes.length === 0 ? 0 : s.focus);
  const panes = [...s.panes];
  const replaced = panes[target];
  if (replaced && replaced !== root && !(await saveAll(replaced))) {
    const go = await askConfirm({ title: "Fichiers non enregistrés", message: "Certaines modifications de ce dossier n'ont pas pu être enregistrées. Fermer quand même ?", confirm: "Fermer quand même", danger: true });
    if (!go) return;
  }
  panes[target] = root;
  useStore.setState((st) => ({
    panes,
    focus: target,
    projects: { ...st.projects, [root]: { ...emptyProject(root), main: main || null } },
  }));
  if (replaced && replaced !== root && !panes.includes(replaced)) disposeProject(replaced);
  await refreshTree(root);
  const p = getProject(root);
  if (p) {
    // On retrouve ce qui était ouvert la dernière fois dans ce dossier.
    const saved = loadSession(root);
    const mem = saved ? restorable(saved, new Set(p.tree.map((e) => e.path))) : null;
    if (mem) updateProject(root, { compileMode: mem.compileMode, view: mem.view, collapsed: mem.collapsed, selectedDir: mem.selectedDir });
    const toOpen = mem && mem.tabs.length ? mem.tabs : p.main ? [p.main] : [];
    for (const f of toOpen) await openFile(root, f);
    if (mem?.active) setActive(root, mem.active);
    requestCompile(root, true);
  }
  void refreshGit(root);
  void loadClaims(root);
  void loadTemplateFlag(root);
  api.getSettings().then((settings) => useStore.setState({ settings })).catch(() => {});
}

function disposeProject(root: string) {
  const p = getProject(root);
  p?.compile.pages.forEach((pg) => releaseUrl(pg.url));
  near.delete(root);
  delete editors[root];
  delete previews[root];
  useStore.setState((s) => {
    const projects = { ...s.projects };
    delete projects[root];
    return { projects };
  });
}

export async function pickAndOpenProject(pane?: number) {
  const dir = await openDialog({ directory: true, multiple: false, title: t("Ouvrir un dossier de projet") });
  if (typeof dir === "string") await openProjectAt(dir, pane);
}

export async function createProjectNamed(parent: string, name: string) {
  const root = await guard(() => api.createProject(parent, name));
  if (root) await openProjectAt(root);
  return root;
}

/** Cherche une nouvelle version de Typhive (si les mises à jour automatiques sont incluses dans cette version). */
export async function checkAppUpdate(manual = false) {
  const st = useStore.getState();
  if (!st.info?.updater) return;
  if (!manual && st.settings.prefs["autoUpdate"] === false) return;
  if (!requireOnline(!manual)) return;
  try {
    const u = await api.updaterCheck();
    if (!u) { if (manual) toast("success", "Typhive est à jour"); return; }
    toast("info", `Typhive ${u.version} est disponible`, {
      label: "Mettre à jour et redémarrer",
      run: () => {
        toast("info", "Téléchargement de la mise à jour…");
        void api.updaterInstall().catch((e) => toast("error", errMsg(e)));
      },
    });
  } catch (e) { if (manual) toast("error", errMsg(e)); }
}

export async function createFromTemplate(id: string, parent: string, name: string) {
  const root = await guard(() => api.templateCreate(id, parent, name));
  if (root) await openProjectAt(root);
  return root;
}

export async function saveAsTemplate(root: string, name: string, description: string) {
  if (!(await saveAll(root))) return toast("error", "Certains fichiers n'ont pas pu être enregistrés.");
  try {
    await api.templateSave(root, name, description);
    toast("success", `Modèle « ${name} » enregistré : il apparaît dans « Nouveau projet »`);
  } catch (e) { toast("error", errMsg(e)); }
}

/** Ouvre un modèle personnel dans l'éditeur, sur place : ce qui est enregistré modifie le modèle. */
export async function editTemplate(id: string, name: string) {
  const path = await guard(() => api.templatePath(id));
  if (!path) return;
  useStore.setState((s) => ({ templateEdit: { ...s.templateEdit, [path]: { id, name } }, modal: null }));
  await openProjectAt(path, undefined, { remember: false });
}

/** « Enregistrer » dans le bandeau d'édition d'un modèle : enregistre les fichiers puis referme le modèle. */
export async function finishTemplateEdit(root: string) {
  const e = useStore.getState().templateEdit[root];
  if (!e) return;
  if (!(await saveAll(root))) return toast("error", "Certaines modifications n'ont pas pu être enregistrées : le modèle reste ouvert.");
  const i = useStore.getState().panes.indexOf(root);
  if (i >= 0) closePane(i); // closePane met à jour l'aperçu du modèle
  toast("success", `Modèle « ${e.name} » enregistré`);
}

export function closePane(index: number) {
  const s = useStore.getState();
  const root = s.panes[index];
  const editing = root ? s.templateEdit[root] : undefined;
  if (root && editing && !s.panes.some((p, i) => i !== index && p === root)) {
    // Le modèle a été modifié sur place : son aperçu enregistré n'est plus à jour.
    useStore.setState((st) => { const t = { ...st.templateEdit }; delete t[root]; return { templateEdit: t }; });
    void api.templateTouch(editing.id).catch(() => {});
  }
  const panes = s.panes.filter((_, i) => i !== index);
  useStore.setState({ panes, focus: Math.max(0, Math.min(s.focus, panes.length - 1)) });
  if (root && !panes.includes(root)) {
    void saveAll(root);
    disposeProject(root);
  }
}

/** Date lisible pour un titre de version (« 4 décembre 2026, 10:41 »). */
const versionDate = () => new Date().toLocaleString(currentLang(), { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });


/**
 * Avant de fermer un projet : tout est enregistré sur le disque, puis on propose d'enregistrer une version et de
 * l'envoyer sur GitHub (ou de la garder pour plus tard hors ligne). Renvoie `false` si l'utilisateur veut rester.
 */
export async function leaveProject(root: string): Promise<boolean> {
  return (await leaveProjectDetailed(root, true)) !== "stay";
}

/**
 * stay : l'utilisateur reste ; answered : il a répondu à une question (envoi, version, fichiers non enregistrés) ;
 * clean : rien en attente (et `askWhenClean` faux : aucune question posée).
 */
async function leaveProjectDetailed(root: string, askWhenClean: boolean): Promise<"stay" | "answered" | "clean"> {
  const r = await leaveSteps(root, askWhenClean);
  return r === false ? "stay" : r;
}

async function leaveSteps(root: string, askWhenClean: boolean): Promise<false | "answered" | "clean"> {
  const name = getProject(root)?.name ?? root;
  let forced = false;
  if (!(await saveAll(root))) {
    const go = await askConfirm({ title: "Fichiers non enregistrés", message: "Certaines modifications n'ont pas pu être enregistrées sur le disque. Fermer quand même ?", confirm: "Fermer quand même", danger: true });
    if (!go) return false;
    forced = true;
  }
  // Rien à envoyer : on demande quand même (bouton Accueil), pour qu'un clic par erreur ne ferme pas le dossier.
  const justAsk = async (): Promise<false | "answered" | "clean"> => {
    if (forced) return "answered";
    if (!askWhenClean) return "clean";
    return (await askChoice({
    title: "Fermer le projet",
    message: t("Voulez-vous vraiment quitter le dossier « {name} » ?", { name }),
    options: [
      { id: "stay", label: "Rester" },
      { id: "close", label: "Quitter", kind: "primary" },
    ],
  })) === "close" ? "answered" : false;
  };
  const g = await api.gitStatus(root).catch(() => null);
  if (!g || isLocalMode()) return justAsk();
  const changed = g.files.filter((f) => !f.conflicted).length;
  const q = leaveQuestion({ isRepo: g.is_repo, hasRemote: g.has_remote, inMerge: g.in_merge, changed, ahead: g.ahead, online: useStore.getState().online });
  if (q === "none") return justAsk();
  const message =
    q === "send" ? t("Les dernières modifications de « {name} » ne sont pas encore sur GitHub. Voulez-vous les envoyer avant de fermer ?", { name })
    : q === "send-later" ? t("Vous êtes hors ligne. Voulez-vous enregistrer une version de « {name} » ? Elle sera envoyée sur GitHub au retour d'internet.", { name })
    : t("« {name} » a des modifications qui ne sont dans aucune version. Voulez-vous enregistrer une version avant de fermer ?", { name });
  const answer = await askChoice({
    title: "Fermer le projet",
    message,
    options: [
      { id: "stay", label: "Rester" },
      { id: "close", label: "Fermer sans rien faire", kind: "plain" },
      { id: "go", label: q === "send" ? "Envoyer et fermer" : "Enregistrer et fermer", kind: "primary" },
    ],
  });
  if (answer === null || answer === "stay") return false;
  if (answer === "close") return "answered";
  const ok = await syncNow(root, { push: q === "send", subject: changed ? `${t("Modifications du")} ${versionDate()}` : undefined });
  if (ok) return "answered";
  return (await askConfirm({ title: "Fermer le projet", message: "L'envoi n'a pas abouti (voir le message). Votre travail reste enregistré sur l'ordinateur. Fermer quand même ?", confirm: "Fermer quand même" })) ? "answered" : false;
}

/** Bouton « Accueil » : ferme les projets ouverts (après les questions de `leaveProject`) et revient à la page de démarrage. */
export async function goHome() {
  const { panes } = useStore.getState();
  for (const root of [...new Set(panes)]) {
    if (!(await leaveProject(root))) return;
  }
  for (let i = useStore.getState().panes.length - 1; i >= 0; i--) closePane(i);
  useStore.setState({ home: false });
}

// ───────────────────────── Git en mode simple ─────────────────────────

/** Mode simple : Typhive enregistre les versions et les envoie tout seul, toutes les N minutes. */
export const simpleMode = () => useStore.getState().settings.prefs["gitSimple"] === true;
export const simpleMinutes = () => { const n = Number(useStore.getState().settings.prefs["gitSimpleMin"] ?? 10); return n > 0 ? n : 10; };
export const SIMPLE_SUBJECT = "Version automatique";

/** Identité Git manquante : prise du compte GitHub connecté (adresse « noreply », l'e-mail réel n'est jamais publié). */
async function ensureIdentity(root: string): Promise<boolean> {
  const u = useStore.getState().user;
  if (!u) {
    useStore.setState({ modal: { type: "identity", then: () => void syncNow(root) } });
    return false;
  }
  const email = u.noreply_email || `${u.id}+${u.login}@users.noreply.github.com`;
  return !!(await guard(async () => { await api.gitSetIdentity(root, u.name?.trim() || u.login, email); return true; }));
}

const syncing = new Set<string>();
const lastSimple = new Map<string, number>();
/** Projets pour lesquels « pas connecté à GitHub » a déjà été dit pendant cette session (synchronisation automatique). */
const warnedSignedOut = new Set<string>();
/** Même phrase que le cœur Rust (git.rs, NOT_SIGNED_IN) : une seule traduction pour les deux. */
export const NOT_SIGNED_IN = "Vous n'êtes pas connecté à GitHub dans Typhive : connectez-vous pour envoyer et récupérer votre travail. Rien n'est perdu, votre travail reste enregistré sur l'ordinateur.";

/**
 * Synchronisation en un clic : enregistre les fichiers, crée une version s'il y a des modifications, récupère celles des
 * autres puis envoie. Hors ligne, la version reste sur l'ordinateur et partira à la prochaine synchronisation.
 * `silent` : appel automatique (pas de message quand tout va bien). Renvoie `true` si tout ce qui était possible a réussi.
 */
export async function syncNow(root: string, opts: { silent?: boolean; push?: boolean; subject?: string; confirmErrors?: boolean } = {}): Promise<boolean> {
  if (syncing.has(root)) return true;
  if (opts.confirmErrors && !(await okDespiteErrors(root, "send"))) return false;
  syncing.add(root);
  lastSimple.set(root, Date.now());
  const say = (kind: "info" | "success" | "error", text: string) => { if (!opts.silent || kind === "error") toast(kind, text); };
  try {
    if (!(await saveAll(root))) return false;
    let g = await api.gitStatus(root);
    if (!g.is_repo) {
      await api.gitInit(root);
      g = await api.gitStatus(root);
    }
    if (g.in_merge || g.files.some((f) => f.conflicted)) {
      await loadConflicts(root);
      say("error", "Un conflit attend votre choix dans le panneau Git avant de pouvoir synchroniser.");
      return false;
    }
    if (g.identity_missing && !(await ensureIdentity(root))) return false;
    let made = false;
    if (g.files.length) {
      await api.gitStageAll(root);
      await api.gitCommit(root, opts.subject ?? SIMPLE_SUBJECT, "Version enregistrée automatiquement par Typhive.");
      made = true;
    }
    const online = useStore.getState().online;
    // Personne n'est connecté à GitHub : Git ne pourrait pas envoyer. On garde la version sur l'ordinateur et on le dit simplement.
    if (g.has_remote && opts.push !== false && online && !useStore.getState().user) {
      if (!opts.silent || !warnedSignedOut.has(root)) {
        warnedSignedOut.add(root);
        toast("info", NOT_SIGNED_IN, { label: "Se connecter à GitHub", run: () => useStore.setState({ modal: { type: "login" } }) });
      }
      return true;
    }
    if (g.has_remote && opts.push !== false && online) {
      const pulled = await api.gitPull(root);
      if (pulled.conflicts.length) {
        toast("error", pulled.message);
        await loadConflicts(root, pulled.conflicts);
        return false;
      }
      if (!pulled.up_to_date) await reloadAll(root);
      const after = await api.gitStatus(root);
      if (after.ahead > 0 || !after.upstream) await api.gitPush(root);
      say("success", pulled.up_to_date ? "Synchronisé avec GitHub" : "Synchronisé : les changements des autres ont été récupérés");
      useStore.setState((st) => ({ notices: withoutTeamNotices(st.notices, root) })); // synchronisé : annonces lues
    } else if (g.has_remote && !online) {
      if (made) say("info", "Hors ligne : version enregistrée sur l'ordinateur. Elle sera envoyée sur GitHub au retour d'internet.");
    } else if (made) {
      say("success", "Version enregistrée");
    }
    return true;
  } catch (e) {
    // En automatique, une coupure de réseau n'est pas une erreur à afficher : on réessaiera.
    if (!opts.silent || !/connexion|internet|réseau|temporaire/i.test(errMsg(e))) toast("error", errMsg(e));
    else void api.logEvent("INFO", `Synchronisation automatique reportée : ${errMsg(e)}`);
    return false;
  } finally {
    syncing.delete(root);
    await refreshGit(root);
  }
}

/** Chaque minute : en mode simple, synchronise les projets ouverts dont le délai est écoulé. */
async function simpleTick() {
  if (!simpleMode() || isLocalMode()) return;
  const every = simpleMinutes() * 60_000;
  for (const root of useStore.getState().panes) {
    if (Date.now() - (lastSimple.get(root) ?? 0) < every) continue;
    const g = getProject(root)?.git;
    if (!g?.is_repo) continue;
    await syncNow(root, { silent: true });
  }
}

export async function setSimpleMode(on: boolean) {
  await setPref("gitSimple", on);
  if (on) {
    // On repart du moment présent : la première synchronisation automatique a lieu après le délai choisi.
    for (const root of useStore.getState().panes) lastSimple.set(root, Date.now());
    toast("success", t("Mode simple activé : Typhive enregistre et envoie votre travail toutes les {n} minutes.", { n: simpleMinutes() }));
  }
}

export async function openSecondPane() {
  const dir = await openDialog({ directory: true, multiple: false, title: t("Ouvrir un second dossier à comparer") });
  if (typeof dir === "string") await openProjectAt(dir, 1);
}

export async function refreshTree(root: string) {
  const [tree, main] = await Promise.all([api.listTree(root), api.getMainFile(root)]).catch((e) => {
    toast("error", errMsg(e));
    return [undefined, undefined] as const;
  });
  if (tree) updateProject(root, { tree, main: main ?? null });
}

// ───────────────────────── fichiers et onglets ─────────────────────────

const kindOf = (p: Project, path: string) => p.tree.find((e) => e.path === path)?.kind;
export const isTextKind = (k: string | undefined) => k === "typst" || k === "text" || k === "bib" || k === "other";

export async function openFile(root: string, path: string) {
  const p = getProject(root);
  if (!p) return;
  const kind = kindOf(p, path);
  if (isTextKind(kind) && p.buffers[path] === undefined) {
    const text = await guard(() => api.readText(root, path));
    if (text === undefined) return;
    updateProject(root, (q) => ({ buffers: { ...q.buffers, [path]: text }, saved: { ...q.saved, [path]: text } }));
  }
  updateProject(root, (q) => ({ tabs: q.tabs.includes(path) ? q.tabs : [...q.tabs, path], active: path }));
  const q = getProject(root)!;
  if (q.compileMode === "current" && isTypst(path)) requestCompile(root);
  else if (!q.compile.done) requestCompile(root, true);
}

export async function closeTab(root: string, path: string) {
  const p = getProject(root);
  if (!p) return;
  if (p.buffers[path] !== undefined && p.buffers[path] !== p.saved[path] && !(await saveFile(root, path))) {
    const go = await askConfirm({ title: "Fichier non enregistré", message: `« ${path} » n'a pas pu être enregistré. Fermer l'onglet fait perdre ses dernières modifications.`, confirm: "Fermer quand même", danger: true });
    if (!go) return;
  }
  updateProject(root, (q) => {
    const tabs = q.tabs.filter((t) => t !== path);
    const buffers = { ...q.buffers };
    const saved = { ...q.saved };
    delete buffers[path];
    delete saved[path];
    const idx = q.tabs.indexOf(path);
    return { tabs, buffers, saved, active: q.active === path ? tabs[Math.min(idx, tabs.length - 1)] ?? null : q.active };
  });
}

export function setActive(root: string, path: string) {
  updateProject(root, { active: path });
  const p = getProject(root);
  if (p?.compileMode === "current" && isTypst(path)) requestCompile(root);
}

const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const gitTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function setBuffer(root: string, path: string, text: string) {
  updateProject(root, (p) => ({ buffers: { ...p.buffers, [path]: text } }));
  if (useStore.getState().settings.autosave) {
    const key = root + "\0" + path;
    clearTimeout(saveTimers.get(key));
    saveTimers.set(key, setTimeout(() => void saveFile(root, path), 800));
  }
  if (isTypst(path)) requestCompile(root);
}

/** Les écritures d'un même fichier passent l'une après l'autre (jamais une ancienne version écrite en dernier). */
const writeQueue = makeSerial();

/** Écrit le fichier sur le disque. Renvoie `false` si l'écriture a échoué (l'erreur est affichée). */
export function saveFile(root: string, path: string): Promise<boolean> {
  return writeQueue(root + "\0" + path, async () => {
    // Le texte est lu au moment d'écrire : c'est toujours la version la plus récente qui part sur le disque.
    const p = getProject(root);
    const text = p?.buffers[path];
    if (text === undefined || text === p?.saved[path]) return true;
    const ok = await guard(async () => { await api.writeText(root, path, text); return true; });
    if (ok) {
      updateProject(root, (q) => ({ saved: { ...q.saved, [path]: text } }));
      scheduleGitRefresh(root);
    }
    return !!ok;
  });
}

/** Enregistre tous les fichiers modifiés. Renvoie `true` si tout est bien sur le disque. */
export async function saveAll(root: string): Promise<boolean> {
  const p = getProject(root);
  if (!p) return true;
  const results = await Promise.all(dirtyPaths(p).map((f) => saveFile(root, f)));
  return results.every(Boolean);
}

function scheduleGitRefresh(root: string) {
  clearTimeout(gitTimers.get(root));
  gitTimers.set(root, setTimeout(() => void refreshGit(root), 600));
}

/** Relit le disque : arbre, onglets ouverts, état Git, puis recompile. */
export async function reloadAll(root: string) {
  await refreshTree(root);
  void loadClaims(root);
  const p = getProject(root);
  if (!p) return;
  const exists = new Set(p.tree.map((e) => e.path));
  const open = p.tabs.filter((t) => exists.has(t));
  const loaded = await Promise.all(
    open.filter((t) => isTextKind(kindOf(p, t))).map(async (t) => [t, await api.readText(root, t).catch(() => null)] as const),
  );
  updateProject(root, (q) => {
    const buffers = { ...q.buffers };
    const saved = { ...q.saved };
    const rev = { ...q.rev };
    for (const [t, text] of loaded) {
      if (text === null) continue;
      if (buffers[t] !== text) rev[t] = (rev[t] ?? 0) + 1;
      buffers[t] = text;
      saved[t] = text;
    }
    for (const t of Object.keys(buffers)) if (!exists.has(t)) { delete buffers[t]; delete saved[t]; }
    return { buffers, saved, rev, tabs: open, active: q.active && exists.has(q.active) ? q.active : open[0] ?? null };
  });
  await refreshGit(root);
  requestCompile(root, true);
}

export async function newFile(root: string, dir: string) {
  const name = await askText({ title: "Nouveau fichier", label: `Nom du fichier${dir ? ` dans ${dir}/` : ""}`, initial: "", confirm: "Créer" });
  if (!name?.trim()) return;
  let rel = (dir ? dir + "/" : "") + name.trim().replace(/^\/+/, "");
  if (!/\.[A-Za-z0-9]+$/.test(rel)) rel += ".typ";
  const ok = await guard(async () => { await api.createFile(root, rel, isTypst(rel) ? "= Nouveau fichier\n" : ""); return true; });
  if (!ok) return;
  await refreshTree(root);
  await openFile(root, rel);
  scheduleGitRefresh(root);
}

export async function newFolder(root: string, dir: string) {
  const name = await askText({ title: "Nouveau dossier", label: `Nom du dossier${dir ? ` dans ${dir}/` : ""}`, confirm: "Créer" });
  if (!name?.trim()) return;
  const rel = (dir ? dir + "/" : "") + name.trim().replace(/^\/+|\/+$/g, "");
  if (await guard(async () => { await api.createDir(root, rel); return true; })) {
    await refreshTree(root);
    updateProject(root, { selectedDir: rel });
  }
}

export async function renameEntry(root: string, path: string) {
  const to = await askText({
    title: "Renommer ou déplacer",
    label: "Nouveau chemin (les références dans le code sont mises à jour)",
    initial: path,
    confirm: "Renommer",
  });
  const target = to?.trim().replace(/^\/+|\/+$/g, "");
  if (!target || target === path) return;
  await doRename(root, path, target);
}

/** Déplace un fichier ou dossier (glisser-déposer) : `dir` = dossier de destination, "" = racine. */
export async function moveEntry(root: string, path: string, dir: string) {
  const name = path.split("/").pop()!;
  const target = dir ? `${dir}/${name}` : name;
  if (target === path || dir === path || dir.startsWith(path + "/")) return;
  await doRename(root, path, target);
}

async function doRename(root: string, path: string, target: string, undo = true) {
  await saveAll(root);
  const changed = await guard(() => api.renameEntry(root, path, target));
  if (!changed) return;
  const map = (x: string) => (x === path ? target : x.startsWith(path + "/") ? target + x.slice(path.length) : x);
  updateProject(root, (p) => {
    const remap = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [map(k), v]));
    return { tabs: p.tabs.map(map), active: p.active ? map(p.active) : null, buffers: remap(p.buffers), saved: remap(p.saved), rev: remap(p.rev), selectedDir: map(p.selectedDir), main: p.main ? map(p.main) : p.main };
  });
  await followSpellOffRename(root, path, target);
  await reloadAll(root);
  const msg = changed.length ? `Déplacé · références mises à jour dans ${changed.length} fichier(s)` : "Déplacé";
  if (undo) toast("success", msg, { label: "Annuler", run: () => void doRename(root, target, path, false) });
  else toast("success", "Remis comme avant");
}

/** Retire des onglets et des tampons tout ce qui se trouve sous `path` (après suppression sur le disque). */
function forgetEntry(root: string, path: string) {
  updateProject(root, (q) => {
    const inside = (x: string) => x === path || x.startsWith(path + "/");
    const tabs = q.tabs.filter((t) => !inside(t));
    const buffers = { ...q.buffers };
    const saved = { ...q.saved };
    Object.keys(buffers).filter(inside).forEach((k) => { delete buffers[k]; delete saved[k]; });
    return { tabs, buffers, saved, active: q.active && inside(q.active) ? tabs[0] ?? null : q.active, selectedDir: inside(q.selectedDir) ? "" : q.selectedDir };
  });
}

export async function deleteEntry(root: string, path: string) {
  const p = getProject(root);
  if (p?.main === path) return toast("error", "C'est le fichier principal : désignez-en un autre (★) avant de le supprimer.");
  if (deletesInstructions(path, (p?.tree ?? []).filter((e) => !e.is_dir).map((e) => e.path))) return toast("error", "Le fichier des consignes de l'IA ne peut pas être supprimé (vous pouvez le déplacer ou le renommer : l'IA le retrouve partout). Pour ne plus l'utiliser, videz-le.");
  const ok = await askConfirm({
    title: "Supprimer",
    message: `Supprimer « ${path} » ? Les fichiers déjà validés avec Git peuvent être retrouvés dans l'historique.`,
    confirm: "Supprimer",
    danger: true,
  });
  if (!ok) return;
  if (!(await guard(async () => { await api.deleteEntry(root, path); return true; }))) return;
  forgetEntry(root, path);
  await reloadAll(root);
}

/** Supprime plusieurs fichiers sans nouvelle boîte de confirmation (la confirmation a eu lieu dans la fenêtre appelante). Renvoie ceux qui ont été supprimés. */
export async function removeEntries(root: string, paths: string[]): Promise<string[]> {
  const main = getProject(root)?.main;
  const files = (getProject(root)?.tree ?? []).filter((e) => !e.is_dir).map((e) => e.path);
  const done: string[] = [];
  for (const path of paths) {
    if (deletesInstructions(path, files)) { toast("error", "Le fichier des consignes de l'IA ne peut pas être supprimé (vous pouvez le déplacer ou le renommer : l'IA le retrouve partout). Pour ne plus l'utiliser, videz-le."); continue; }
    if (path === main) { toast("error", "C'est le fichier principal : désignez-en un autre (★) avant de le supprimer."); continue; }
    try { await api.deleteEntry(root, path); done.push(path); forgetEntry(root, path); }
    catch (e) { toast("error", `${path} : ${errMsg(e)}`); }
  }
  if (done.length) await reloadAll(root);
  return done;
}

export async function setMainFile(root: string, path: string) {
  if (await guard(async () => { await api.setMainFile(root, path); return true; })) {
    await refreshTree(root);
    updateProject(root, { compileMode: "main" });
    requestCompile(root, true);
    toast("success", `« ${path} » est maintenant le fichier principal`);
    scheduleGitRefresh(root);
  }
}

export async function importWithDialog(root: string) {
  const picked = await openDialog({ multiple: true, directory: false, title: t("Importer des fichiers (images, PDF, .typ…)") });
  if (!picked) return;
  await importInto(root, Array.isArray(picked) ? picked : [picked]);
}

async function importDropped(paths: string[]) {
  const root = focusedRoot();
  if (root && paths.length) await importInto(root, paths);
}

async function importInto(root: string, paths: string[]) {
  const p = getProject(root);
  if (!p) return;
  const allTypst = paths.every((x) => x.toLowerCase().endsWith(".typ"));
  const dest = p.selectedDir || (allTypst ? "" : "assets");
  const created = await guard(() => api.importPaths(root, dest, paths));
  if (!created) return;
  await refreshTree(root);
  scheduleGitRefresh(root);
  const first = created[0];
  const kind = first ? kindOf(getProject(root)!, first) : undefined;
  const insertable = created.length === 1 && (kind === "image" || kind === "pdf");
  toast(
    "success",
    `${created.length} fichier(s) importé(s)${dest ? ` dans ${dest}/` : ""}`,
    insertable ? { label: "Insérer dans le code", run: () => editors[root]?.insert(`#image("${first}", width: 80%)\n`) } : undefined,
  );
}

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
const near = new Map<string, Set<string>>();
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

function releaseUrl(url: string | null) {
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
  const files = await guard(() => api.exportPages({ root, main, overlay: {} }, target, format, ppi));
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

// ───────────────────────── Git ─────────────────────────

export async function refreshGit(root: string) {
  const p = getProject(root);
  if (!p) return;
  try {
    const git = await api.gitStatus(root);
    const log = git.is_repo ? await api.gitLog(root, 100) : [];
    updateProject(root, { git, log });
    const conflicted = git.files.filter((f) => f.conflicted);
    if (git.in_merge && conflicted.length && !getProject(root)?.conflict) await loadConflicts(root);
  } catch (e) {
    updateProject(root, { git: null, log: [] });
    if (useStore.getState().info?.git) toast("error", errMsg(e));
  }
}

export async function gitInit(root: string) {
  if (await guard(async () => { await api.gitInit(root); return true; })) {
    await refreshGit(root);
    toast("success", "Dépôt Git créé");
  }
}

export async function gitStage(root: string, paths: string[]) {
  await saveAll(root);
  if (await guard(async () => { await api.gitStage(root, paths); return true; })) await refreshGit(root);
}
export async function gitStageAll(root: string) {
  await saveAll(root);
  if (await guard(async () => { await api.gitStageAll(root); return true; })) await refreshGit(root);
}
export async function gitUnstage(root: string, paths: string[]) {
  if (await guard(async () => { await api.gitUnstage(root, paths); return true; })) await refreshGit(root);
}
export async function gitDiscard(root: string, path: string) {
  const ok = await askConfirm({ title: "Annuler les modifications", message: `Les modifications de « ${path} » seront perdues définitivement.`, confirm: "Annuler les modifications", danger: true });
  if (!ok) return;
  await saveAll(root);
  if (await guard(async () => { await api.gitDiscard(root, path); return true; })) await reloadAll(root);
}

/** Nombre d'erreurs de compilation actuelles du projet (0 si pas encore compilé). */
export function compileErrorCount(root: string): number {
  const c = getProject(root)?.compile;
  return c ? c.diagnostics.filter((d) => d.severity === "error").length : 0;
}

/**
 * Avant d'enregistrer ou d'envoyer une version à la demande de l'utilisateur : si le document ne compile pas,
 * on demande s'il est sûr (les collègues récupéreraient un document cassé). Jamais pour les versions automatiques.
 */
export async function okDespiteErrors(root: string, what: "save" | "send"): Promise<boolean> {
  const n = compileErrorCount(root);
  if (!n) return true;
  return askConfirm({
    title: "Le document ne compile pas",
    message: what === "save"
      ? t("Le document contient {n} erreur(s) : le PDF ne peut pas être produit. Êtes-vous sûr de vouloir enregistrer cette version quand même ?", { n })
      : t("Le document contient {n} erreur(s) : le PDF ne peut pas être produit, et vos collègues récupéreront un document qui ne compile pas. Êtes-vous sûr de vouloir l'envoyer quand même ?", { n }),
    confirm: what === "save" ? "Enregistrer quand même" : "Envoyer quand même",
  });
}

export async function gitCommit(root: string, subject: string, body = "", exclude: string[] = [], confirmErrors = true): Promise<boolean> {
  if (confirmErrors && !(await okDespiteErrors(root, "save"))) return false;
  if (!(await saveAll(root))) {
    toast("error", "Certains fichiers n'ont pas pu être enregistrés : la version n'a pas été créée.");
    return false;
  }
  const g = getProject(root)?.git;
  if (g?.identity_missing) {
    useStore.setState({ modal: { type: "identity", then: () => void gitCommit(root, subject, body, exclude, false) } });
    return false;
  }
  const sha = await guard(async () => {
    // Tout ce qui a changé est inclus, sauf les fichiers que l'utilisateur a décochés.
    await api.gitStageAll(root);
    if (exclude.length) await api.gitUnstage(root, exclude);
    return api.gitCommit(root, subject, body);
  });
  if (!sha) return false;
  toast("success", `Version enregistrée (${sha})`);
  await refreshGit(root);
  return true;
}

export async function setIdentity(root: string, name: string, email: string) {
  return guard(async () => { await api.gitSetIdentity(root, name, email); await refreshGit(root); return true; });
}

export async function gitPull(root: string, silent = false) {
  if (!requireOnline(silent)) return;
  await saveAll(root);
  const out = await guard(() => api.gitPull(root));
  if (!out) return;
  if (out.conflicts.length) {
    toast("error", out.message);
    await loadConflicts(root, out.conflicts);
    return;
  }
  if (!silent || !out.up_to_date) toast("success", out.message);
  // Récupéré : les annonces « nouvelle version » et « nouvelle réservation » de ce projet ne servent plus.
  useStore.setState((s) => ({ notices: withoutTeamNotices(s.notices, root) }));
  if (!out.up_to_date) await reloadAll(root);
  else await refreshGit(root);
}

export async function gitPush(root: string) {
  if (!requireOnline()) return;
  if (!(await okDespiteErrors(root, "send"))) return;
  await saveAll(root);
  const g = getProject(root)?.git;
  if (g && !g.has_remote) {
    useStore.setState({ panel: "share" });
    return toast("info", "Ce dossier n'est pas encore relié à GitHub : publiez-le depuis le panneau Partage.");
  }
  const out = await guard(() => api.gitPush(root));
  if (out !== undefined) toast("success", "Envoyé vers le dépôt distant");
  await refreshGit(root);
}

export async function gitSync(root: string) {
  if (!requireOnline()) return;
  await gitPull(root, true);
  const p = getProject(root);
  if (p?.conflict) return;
  if ((p?.git?.ahead ?? 0) > 0) await gitPush(root);
}

export const isLocalMode = () => useStore.getState().settings.prefs["localMode"] === true;
export const autoBackupOn = () => { const p = useStore.getState().settings.prefs["autoBackup"]; return p === undefined ? isLocalMode() : p === true; };

/** Sauvegarde locale automatique : toutes les 10 minutes, seulement si quelque chose a changé. */
async function backupTick() {
  if (!autoBackupOn()) return;
  if (Math.floor(Date.now() / 60_000) % 10 !== 0) return;
  for (const root of useStore.getState().panes) {
    try { await api.backupNow(root); } catch { /* disque plein ou dossier absent : on réessaiera */ }
  }
}

export async function backupNow(root: string) {
  if (!(await saveAll(root))) return toast("error", "Certains fichiers n'ont pas pu être enregistrés.");
  try {
    const b = await api.backupNow(root);
    toast("success", b ? "Sauvegarde créée" : "Rien n'a changé depuis la dernière sauvegarde");
  } catch (e) { toast("error", errMsg(e)); }
}

export async function backupRestore(root: string, id: string, when: string) {
  const ok = await askConfirm({
    title: "Restaurer cette sauvegarde",
    message: `Le projet sera remis dans l'état du ${when}. L'état actuel est d'abord sauvegardé : vous pourrez revenir en arrière depuis cette même liste.`,
    confirm: "Restaurer",
  });
  if (!ok) return false;
  if (!(await saveAll(root))) { toast("error", "Certains fichiers n'ont pas pu être enregistrés : la restauration est annulée."); return false; }
  try {
    await api.backupRestore(root, id);
    await reloadAll(root);
    toast("success", "Sauvegarde restaurée");
    return true;
  } catch (e) { toast("error", errMsg(e)); return false; }
}

export async function setPref(key: string, value: unknown) {
  await saveSettingsPatch({ prefs: { ...useStore.getState().settings.prefs, [key]: value } });
  const p = useStore.getState().panel;
  if (key === "localMode" && value === true && (p === "git" || p === "share")) useStore.setState({ panel: "files" });
}

async function autoSyncTick() {
  const { settings, panes } = useStore.getState();
  const minutes = settings.auto_sync_minutes;
  if (!minutes || simpleMode()) return; // le mode simple a sa propre synchronisation
  const now = Math.floor(Date.now() / 60_000);
  if (now % minutes !== 0) return;
  for (const root of panes) {
    const g = getProject(root)?.git;
    if (g?.is_repo && g.has_remote && !g.in_merge && requireOnline(true)) await gitSync(root);
  }
}

export async function gitRestoreVersion(root: string, hash: string, short: string, subject: string) {
  const dirty = (getProject(root)?.git?.files.length ?? 0) > 0;
  const ok = await askConfirm({
    title: "Revenir à cette version",
    message:
      `Les fichiers seront remis dans l'état de « ${subject} » (${short}). L'historique n'est pas effacé : une nouvelle version « Retour à… » est créée, vous pourrez revenir en arrière.` +
      (dirty ? " Vos modifications en cours seront d'abord enregistrées dans une version de sauvegarde, rien ne sera perdu." : ""),
    confirm: "Revenir à cette version",
  });
  if (!ok) return;
  if (!(await saveAll(root))) return toast("error", "Certains fichiers n'ont pas pu être enregistrés : la restauration est annulée.");
  if (getProject(root)?.git?.identity_missing) {
    useStore.setState({ modal: { type: "identity", then: () => void gitRestoreVersion(root, hash, short, subject) } });
    return;
  }
  const done = await guard(async () => {
    if (dirty) {
      await api.gitStageAll(root);
      await api.gitCommit(root, "Sauvegarde avant retour en arrière", `Version enregistrée automatiquement avant de revenir à « ${subject} » (${short}).`);
    }
    await api.gitRestoreVersion(root, hash, false);
    await api.gitCommit(root, `Retour à « ${subject} »`, `Retour à la version ${short}.`);
    return true;
  });
  if (done) {
    toast("success", `Retour à la version ${short}`);
    await reloadAll(root);
  } else {
    await reloadAll(root);
  }
}

/** Le projet est relié à GitHub et on est en ligne : les étiquettes y sont envoyées (ou retirées) tout de suite. */
const tagsOnline = (root: string) => !!getProject(root)?.git?.has_remote && useStore.getState().online;

export async function gitCreateTag(root: string, commit: string, name: string, message: string) {
  if (!(await guard(async () => { await api.gitCreateTag(root, name, commit, message || null); return true; }))) return;
  await refreshGit(root);
  if (!tagsOnline(root)) {
    toast("success", getProject(root)?.git?.has_remote
      ? t("Étiquette « {name} » créée sur l'ordinateur (hors ligne) : elle partira sur GitHub avec votre prochain envoi.", { name })
      : t("Étiquette « {name} » créée", { name }));
    return;
  }
  try {
    await api.gitShareTag(root, name, false);
    toast("success", t("Étiquette « {name} » créée et envoyée sur GitHub : vos collègues la verront à leur prochaine récupération.", { name }));
  } catch (e) {
    toast("error", t("Étiquette « {name} » créée sur l'ordinateur, mais pas envoyée sur GitHub : {err}", { name, err: errMsg(e) }));
  }
}

export async function gitDeleteTag(root: string, name: string) {
  const online = tagsOnline(root);
  const ok = await askConfirm({
    title: "Supprimer l'étiquette",
    message: online
      ? t("Supprimer l'étiquette « {name} », ici et sur GitHub ? (Les versions ne sont pas touchées.)", { name })
      : t("Supprimer l'étiquette « {name} » ? (Les versions ne sont pas touchées.)", { name }),
    confirm: "Supprimer", danger: true,
  });
  if (!ok || !(await guard(async () => { await api.gitDeleteTag(root, name); return true; }))) return;
  await refreshGit(root);
  if (!online) return;
  try { await api.gitShareTag(root, name, true); }
  catch (e) { toast("error", t("Étiquette retirée de l'ordinateur, mais pas de GitHub : {err}", { err: errMsg(e) })); }
}

// ───────────────────────── conflits de fusion ─────────────────────────

export async function loadConflicts(root: string, files?: string[]) {
  const git = getProject(root)?.git ?? (await api.gitStatus(root));
  const list = files ?? git.files.filter((f) => f.conflicted).map((f) => f.path);
  if (!list.length) {
    updateProject(root, { conflict: { files: [], current: "", segments: [], binary: false, choices: [] } });
    return;
  }
  await selectConflictFile(root, list[0], list);
}

export async function selectConflictFile(root: string, path: string, files?: string[]) {
  const known = files ?? getProject(root)?.conflict?.files ?? [path];
  let segments: Awaited<ReturnType<typeof api.gitConflictSegments>> = [];
  let binary = false;
  try {
    segments = await api.gitConflictSegments(root, path);
  } catch {
    binary = true;
  }
  const n = segments.filter((s) => s.type === "conflict").length;
  updateProject(root, { conflict: { files: known, current: path, segments, binary, choices: binary ? [null] : Array(n).fill(null) } });
  useStore.setState({ panel: "git" });
}

export function setConflictChoice(root: string, index: number, choice: ChoiceDraft | null) {
  updateProject(root, (p) => (p.conflict ? { conflict: { ...p.conflict, choices: p.conflict.choices.map((c, i) => (i === index ? choice : c)) } } : {}));
}

export async function resolveConflictFile(root: string) {
  const c = getProject(root)?.conflict;
  if (!c || !c.current) return;
  const path = c.current;
  if (c.binary) {
    const ch = c.choices[0];
    if (!ch || ch.kind === "custom" || ch.kind === "both") return;
    if (!(await guard(async () => { await api.gitResolveSide(root, path, ch.kind === "ours"); return true; }))) return;
  } else {
    if (c.choices.some((x) => x === null)) return toast("error", "Choisissez une version pour chaque conflit.");
    const choices: Choice[] = c.choices.map((x) => (x!.kind === "custom" ? { choice: "custom", text: x!.text } : { choice: x!.kind }));
    if (!(await guard(async () => { await api.gitResolveConflicts(root, path, choices); return true; }))) return;
  }
  const status = await api.gitStatus(root);
  const left = status.files.filter((f) => f.conflicted).map((f) => f.path);
  updateProject(root, { git: status });
  await reloadAll(root);
  if (left.length) await loadConflicts(root, left);
  else updateProject(root, { conflict: { files: [], current: "", segments: [], binary: false, choices: [] } });
}

export async function finishMerge(root: string) {
  if (await guard(async () => { await api.gitFinishMerge(root, null); return true; })) {
    updateProject(root, { conflict: null });
    toast("success", "Fusion terminée. Vous pouvez maintenant envoyer vos changements.");
    await reloadAll(root);
  }
}

export async function abortMerge(root: string) {
  const ok = await askConfirm({ title: "Annuler la fusion", message: "Vos fichiers reviennent à l'état d'avant le Pull. Les changements distants ne sont pas appliqués.", confirm: "Annuler la fusion", danger: true });
  if (ok && (await guard(async () => { await api.gitAbortMerge(root); return true; }))) {
    updateProject(root, { conflict: null });
    await reloadAll(root);
  }
}

// ───────────────────────── snippets ─────────────────────────

const SNIPPET_FILE = ".vscode/typst.code-snippets";

/** Tous les snippets utilisables dans ce projet : ceux du projet passent avant ceux de l'application (même préfixe). */
export function allSnippets(root?: string | null): Snippet[] {
  const st = useStore.getState();
  const proj = root ? st.projectSnippets[root] ?? [] : [];
  const taken = new Set(proj.map((s) => s.prefix).filter(Boolean));
  return [...proj, ...st.snippets.filter((s) => !s.prefix || !taken.has(s.prefix))];
}

export function findByPrefix(root: string, word: string): Snippet | undefined {
  return allSnippets(root).find((s) => s.prefix && s.prefix === word);
}

export async function persistSnippets(list: Snippet[]) {
  useStore.setState({ snippets: list });
  await guard(() => api.saveSnippets(list));
}

function shortcutKey(root: string, name: string) {
  return `${root}::${name}`;
}

export async function loadProjectSnippets(root: string) {
  let list: Snippet[] = [];
  try {
    const shortcuts = (useStore.getState().settings.prefs["snippetShortcuts"] ?? {}) as Record<string, string>;
    list = parseCodeSnippets(await api.readText(root, SNIPPET_FILE)).map((v) => ({
      id: "p:" + v.name, name: v.name, category: "Projet", prefix: v.prefix, body: v.body, description: v.description,
      shortcut: shortcuts[shortcutKey(root, v.name)] ?? "", scope: "project" as const,
    }));
  } catch { /* pas de fichier : aucun snippet de projet */ }
  useStore.setState((s) => ({ projectSnippets: { ...s.projectSnippets, [root]: list } }));
}

export async function persistProjectSnippets(root: string, list: Snippet[]) {
  useStore.setState((s) => ({ projectSnippets: { ...s.projectSnippets, [root]: list } }));
  const prefs = { ...useStore.getState().settings.prefs };
  const shortcuts = { ...((prefs["snippetShortcuts"] ?? {}) as Record<string, string>) };
  for (const k of Object.keys(shortcuts)) if (k.startsWith(root + "::")) delete shortcuts[k];
  for (const s of list) if (s.shortcut) shortcuts[shortcutKey(root, s.name)] = s.shortcut;
  prefs["snippetShortcuts"] = shortcuts;
  await saveSettingsPatch({ prefs });
  if (!list.length) {
    // plus rien à stocker : on laisse un fichier vide plutôt que de le supprimer (il peut être partagé via Git)
    const exists = await api.readText(root, SNIPPET_FILE).then(() => true, () => false);
    if (!exists) return;
  }
  await guard(() => api.writeText(root, SNIPPET_FILE, stringifyCodeSnippets(list.map((s) => ({ name: s.name, prefix: s.prefix, body: s.body, description: s.description ?? "" })))));
  await refreshTree(root);
}

export async function moveSnippetScope(root: string, s: Snippet) {
  const toProject = s.scope !== "project";
  if (toProject) {
    const list = useStore.getState().projectSnippets[root] ?? [];
    if (list.some((x) => x.name === s.name)) return toast("error", `Le projet a déjà un snippet « ${s.name} ».`);
    await persistProjectSnippets(root, [...list, { ...s, id: "p:" + s.name, scope: "project", category: "Projet" }]);
    await persistSnippets(useStore.getState().snippets.filter((x) => x.id !== s.id));
    toast("success", "Snippet déplacé dans le projet (.vscode/typst.code-snippets) : il suivra le projet sur GitHub.");
  } else {
    const g = useStore.getState().snippets;
    await persistSnippets([...g, { ...s, id: crypto.randomUUID(), scope: "global", category: "Perso" }]);
    await persistProjectSnippets(root, (useStore.getState().projectSnippets[root] ?? []).filter((x) => x.id !== s.id));
    toast("success", "Snippet disponible dans tous tes projets.");
  }
}

export async function exportSnippets(scope: "global" | "project", root: string | null) {
  const list = scope === "project" && root ? useStore.getState().projectSnippets[root] ?? [] : useStore.getState().snippets;
  const dest = await saveDialog({ title: t("Exporter les snippets (format VS Code)"), defaultPath: "typst.code-snippets", filters: [{ name: "Snippets VS Code", extensions: ["code-snippets", "json"] }] });
  if (!dest) return;
  const text = stringifyCodeSnippets(list.map((s) => ({ name: s.name, prefix: s.prefix, body: s.body, description: s.description ?? "" })));
  const dir = dirname(dest), name = basename(dest);
  await guard(() => api.writeExternalText(dir, name, text));
  toast("success", `${list.length} snippet(s) exporté(s)`, { label: "Afficher", run: () => void revealItemInDir(dest) });
}

export async function importSnippets(scope: "global" | "project", root: string | null) {
  const f = await openDialog({ multiple: false, title: t("Importer des snippets (format VS Code)"), filters: [{ name: "Snippets", extensions: ["code-snippets", "json"] }] });
  if (typeof f !== "string") return;
  const text = await guard(() => api.readExternalText(f));
  if (text === undefined) return;
  let incoming;
  try { incoming = parseCodeSnippets(text); } catch (e) { return toast("error", `Fichier de snippets illisible : ${errMsg(e)}`); }
  if (!incoming.length) return toast("info", "Aucun snippet dans ce fichier.");
  if (scope === "project" && root) {
    const cur = useStore.getState().projectSnippets[root] ?? [];
    const names = new Set(cur.map((s) => s.name));
    const add = incoming.filter((v) => !names.has(v.name)).map((v) => ({ id: "p:" + v.name, name: v.name, category: "Projet", prefix: v.prefix, body: v.body, description: v.description, shortcut: "", scope: "project" as const }));
    await persistProjectSnippets(root, [...cur, ...add]);
    toast("success", `${add.length} snippet(s) importé(s) dans le projet${incoming.length > add.length ? ` (${incoming.length - add.length} déjà présent(s))` : ""}`);
  } else {
    const cur = useStore.getState().snippets;
    const names = new Set(cur.map((s) => s.name));
    const add = incoming.filter((v) => !names.has(v.name)).map((v) => ({ id: crypto.randomUUID(), name: v.name, category: "Importés", prefix: v.prefix, body: v.body, description: v.description, shortcut: "", scope: "global" as const }));
    await persistSnippets([...cur, ...add]);
    toast("success", `${add.length} snippet(s) importé(s)`);
  }
}

export function insertSnippet(s: Snippet) {
  const root = focusedRoot();
  const h = root ? editors[root] : undefined;
  if (!h) return toast("info", "Ouvrez un fichier .typ dans l'éditeur pour insérer un snippet.");
  h.insertSnippet(s.body);
}

// ───────────────────────── GitHub ─────────────────────────

export async function loadAccounts() {
  const book = await api.githubAccounts().catch(() => null);
  if (book) useStore.setState({ accounts: book.accounts });
}

/** Après une connexion réussie : la liste des comptes change et le nouveau compte est actif. */
export async function afterLogin() {
  await loadAccounts();
  const root = useStore.getState().panes[useStore.getState().focus];
  const u = useStore.getState().user;
  // Un projet publié ou ouvert sous ce compte s'en souvient pour la prochaine fois.
  if (root && u && !accountOfProject(useStore.getState().settings.prefs, root)) await rememberAccount(root, u.login);
}

export async function rememberAccount(root: string, login: string | null) {
  await setPref("projectAccounts", withProjectAccount(useStore.getState().settings.prefs, root, login));
}

export async function switchAccount(login: string, silent = false) {
  const before = useStore.getState().user?.login ?? null;
  const u = await guard(() => api.githubSwitch(login));
  if (u === undefined) return;
  // GitHub refuse la connexion de ce compte (expirée ou annulée) : on revient au compte qui marchait, et on le dit.
  if (u === null && before && before.toLowerCase() !== login.toLowerCase()) {
    const back = await api.githubSwitch(before).catch(() => null);
    if (back) {
      useStore.setState({ user: back });
      await loadAccounts();
      toast("error", t("La connexion du compte GitHub « {dead} » a expiré : Typhive reste sur « {ok} ». Pour utiliser « {dead} », reconnectez-le.", { dead: login, ok: back.login }),
        { label: "Se reconnecter", run: () => useStore.setState({ modal: { type: "login" } }) });
      return;
    }
  }
  useStore.setState({ user: u });
  await loadAccounts();
  if (u === null) toast("error", t("La connexion du compte GitHub « {dead} » a expiré : reconnectez-le.", { dead: login }), { label: "Se reconnecter", run: () => useStore.setState({ modal: { type: "login" } }) });
  else if (!silent) toast("success", `Compte GitHub : ${u.login}`);
}

/** Déconnecte un compte (le compte actif par défaut) ; s'il en reste un autre, on passe dessus. */
export async function githubLogout(login?: string) {
  const book = await guard(() => api.githubLogout(login));
  if (!book) return;
  const next = book.active ? await api.githubUser().catch(() => null) : null;
  useStore.setState({ user: next, accounts: book.accounts });
  toast("info", next ? `Déconnecté ; compte actif : ${next.login}` : "Déconnecté de GitHub");
}

export async function openLog() {
  const path = useStore.getState().info?.log_path;
  if (!path) return toast("info", "Le journal n'est pas disponible.");
  await guard(() => revealItemInDir(path));
}

export const SUPPORT_EMAIL = "amaury.wailliez@gmail.com";

/** Prépare un mail de signalement (version, système, dernières lignes du journal) et copie le rapport complet. */
export async function reportProblem(what = "") {
  const st = useStore.getState();
  const i = st.info;
  let tail = "";
  try { tail = await api.logTail(60); } catch { /* pas de journal */ }
  const report = [
    what ? `Problème : ${what}\n` : "Décrivez ici ce qui s'est passé :\n\n",
    `Typhive ${i?.version ?? "?"} · Typst ${i?.typst ?? "?"} · ${i?.os ?? navigator.platform} · Git : ${i?.git ?? "non trouvé"}`,
    `Hors ligne : ${st.online ? "non" : "oui"}`,
    "", "── Journal (dernières lignes) ──", tail || "(vide)",
  ].join("\n");
  try { await navigator.clipboard?.writeText(report); } catch { /* ignoré */ }
  const body = report.length > 1800 ? report.slice(0, 1800) + "\n[…] (rapport complet copié : collez-le ici avec Ctrl+V)" : report;
  await openExternal(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Typhive : un souci")}&body=${encodeURIComponent(body)}`);
  toast("info", "Rapport copié dans le presse-papiers : collez-le dans le mail avec Ctrl+V si besoin.");
}

export async function openExternal(url: string) {
  await guard(() => openUrl(url));
}

export { sleep, dirname };

// ───────────────────────── outils du projet : zip, polices, vérifications ─────────────────────────

export async function zipExport(root: string, withGit: boolean) {
  const name = basename(root) + (withGit ? "" : "-sans-git") + ".zip";
  const dest = await saveDialog({ title: t("Enregistrer l'archive du projet"), defaultPath: `${dirname(root)}/${name}`, filters: [{ name: "Zip", extensions: ["zip"] }] });
  if (!dest) return;
  await saveAll(root);
  const n = await guard(() => api.zipExport(root, dest, withGit));
  if (n !== undefined) toast("success", `Archive créée (${n} fichiers${withGit ? ", historique Git inclus" : ""})`, { label: "Afficher", run: () => void revealItemInDir(dest) });
}

export async function zipImport() {
  const zip = await openDialog({ multiple: false, title: t("Choisir une archive zip"), filters: [{ name: "Zip", extensions: ["zip"] }] });
  if (typeof zip !== "string") return;
  const parent = await openDialog({ directory: true, multiple: false, title: t("Dans quel dossier créer le projet ?") });
  if (typeof parent !== "string") return;
  const name = await askText({ title: "Importer une archive", label: "Nom du nouveau dossier", initial: basename(zip).replace(/\.zip$/i, ""), confirm: "Importer" });
  if (!name) return;
  const dest = `${parent}/${name}`;
  const n = await guard(() => api.zipImport(zip, dest));
  if (n !== undefined) {
    toast("success", `${n} fichiers importés`);
    await openProjectAt(dest);
  }
}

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

let refsAt = 0;
/** Relit la bibliographie et les étiquettes du projet (au plus une fois toutes les 3 s sauf `force`). */
export async function loadRefs(root: string, force = false) {
  if (!force && Date.now() - refsAt < 3000 && refsCache[root]) return refsCache[root];
  refsAt = Date.now();
  try {
    const r = await api.bibAnalyze(root);
    refsCache[root] = r;
    return r;
  } catch {
    return refsCache[root];
  }
}

/** Mémorise la langue pour que l'écran d'accueil de index.html la connaisse dès le premier affichage. */
function rememberLang(l: UiLang) {
  try { localStorage.setItem("typhive-lang", l); } catch { /* stockage indisponible */ }
}

export async function setUiLang(l: UiLang) {
  setLang(l);
  rememberLang(l);
  await saveSettingsPatch({ prefs: { ...useStore.getState().settings.prefs, uiLang: l } });
  useStore.setState((s) => ({ spellRev: s.spellRev + 1 }));
}

/** Met en forme le fichier Typst ouvert (typstyle) en gardant le curseur ; Ctrl+Alt+L. */
export async function formatCurrent() {
  const root = focusedRoot();
  const h = root ? editors[root] : undefined;
  const path = root ? getProject(root)?.active : null;
  if (!root || !h || !path || !/\.typ$/i.test(path)) return toast("info", "Ouvrez un fichier .typ pour le mettre en forme.");
  try {
    const before = h.getText();
    const after = await api.formatTypst(before);
    if (after === before) return toast("info", "Le code était déjà bien présenté.");
    h.replaceAll(after);
    toast("success", "Code mis en forme (Ctrl+Z pour annuler)");
  } catch (e) {
    toast("error", errMsg(e));
  }
}

/** Renomme une étiquette <nom> et toutes les références @nom du projet. */
export async function renameLabel(root: string, old: string) {
  const to = await askText({ title: `Renommer l'étiquette <${old}>`, label: "Nouveau nom (toutes les références @" + old + " seront mises à jour)", initial: old, confirm: "Renommer" });
  const name = to?.trim().replace(/^[<@]|>$/g, "");
  if (!name || name === old) return;
  await saveAll(root);
  const files = await guard(() => api.renameLabel(root, old, name));
  if (!files) return;
  await reloadAll(root);
  toast("success", files.length ? `Étiquette renommée dans ${files.length} fichier(s)` : "Aucune référence trouvée à mettre à jour");
}

// ───────────────────────── réservation douce des fichiers ─────────────────────────

export const myName = () => {
  const st = useStore.getState();
  return (st.user?.name?.trim() || st.user?.login || (st.settings.prefs["myName"] as string | undefined) || "Moi");
};

type ClaimInfo = { who: string; since: string; login?: string };
/** La réservation est-elle la mienne ? Par identifiant GitHub quand il est connu, sinon par nom (anciennes réservations). */
export const isMyClaim = (c: ClaimInfo | undefined): boolean => {
  if (!c) return false;
  const login = useStore.getState().user?.login;
  if (c.login && login) return c.login.toLowerCase() === login.toLowerCase();
  return c.who === myName();
};
/** Nom à afficher pour l'auteur d'une réservation : surnom du contact s'il existe. */
export const claimWho = (c: ClaimInfo): string => personName(useStore.getState().settings.prefs, c.who, null, c.login);

/** Relit les réservations (en ligne si possible) : elles viennent d'une branche à part, pas des fichiers du projet. */
export async function loadClaims(root: string) {
  try {
    const claims = await api.claimsLoad(root);
    useStore.setState((s) => ({ claims: { ...s.claims, [root]: claims } }));
  } catch { /* on garde les dernières réservations connues */ }
}

/**
 * Pose ou retire « Je travaille sur ce fichier ». La réservation est partagée aussitôt avec les autres,
 * sans commit ni envoi du travail en cours (branche technique `typhive-claims`).
 */
export async function toggleClaim(root: string, path: string) {
  if (!getProject(root)?.git?.is_repo) return toast("info", "Activez l'historique (Git) du projet pour partager vos réservations avec vos collègues.");
  // Rapide : on part des réservations déjà connues (relues toutes les 2 minutes) au lieu de relire GitHub d'abord.
  // Si elles ont changé entre-temps, GitHub refuse l'envoi et Typhive relit puis recommence ; une réservation d'une
  // autre personne n'est jamais écrasée sans le demander (keepOthers).
  const before = useStore.getState().claims[root] ?? {};
  const me = myName();
  const mine = isMyClaim(before[path]);
  const show = (m: Record<string, ClaimInfo>) => useStore.setState((s) => ({ claims: { ...s.claims, [root]: m } }));
  const askTake = (other: ClaimInfo) => askConfirm({ title: "Fichier déjà réservé", message: t("{who} a indiqué travailler sur « {path} ». Le réserver quand même à votre nom ?", { who: claimWho(other), path }), confirm: "Réserver" });
  let force = false;
  if (before[path] && !mine) {
    if (!(await askTake(before[path]))) return;
    force = true;
  }
  const claim = mine ? null : { who: me, since: new Date().toISOString(), login: useStore.getState().user?.login ?? "" };
  // Affiché tout de suite ; l'envoi à GitHub se fait pendant ce temps (quelques secondes).
  const optimistic = { ...before };
  if (claim) optimistic[path] = claim;
  else delete optimistic[path];
  show(optimistic);
  let next = await guard(() => api.claimsSet(root, path, claim, me, !force && !mine));
  if (next && claim && next[path] && !isMyClaim(next[path])) {
    // Quelqu'un d'autre l'a réservé juste avant nous.
    show(next);
    if (!(await askTake(next[path]))) return;
    next = await guard(() => api.claimsSet(root, path, claim, me, false));
  }
  if (!next) { void loadClaims(root); return; } // échec : on revient à l'état réel
  show(next);
  const shared = !!getProject(root)?.git?.has_remote;
  toast("success", mine ? "Réservation retirée" : shared ? "Réservé : vos collègues le voient dès leur prochaine vérification (2 minutes au plus)" : "Réservé (ce projet n'est pas encore sur GitHub : personne d'autre ne le voit)");
}

// ───────────────────────── versions automatiques ─────────────────────────

export const AUTO_VERSION_SUBJECT = "Version automatique";
const lastAuto = new Map<string, number>();
async function autoVersionTick() {
  const min = Number(useStore.getState().settings.prefs["autoVersionMin"] ?? 0);
  if (!min || simpleMode()) return;
  for (const root of useStore.getState().panes) {
    if (Date.now() - (lastAuto.get(root) ?? 0) < min * 60_000) continue;
    try {
      const g = await api.gitStatus(root);
      if (!g.is_repo || g.in_merge || g.identity_missing || g.files.length === 0) continue;
      if (!(await saveAll(root))) continue;
      await api.gitStageAll(root);
      await api.gitCommit(root, AUTO_VERSION_SUBJECT, "Version enregistrée automatiquement par Typhive.");
      lastAuto.set(root, Date.now());
      await refreshGit(root);
    } catch { /* conflit, dépôt verrouillé : on réessaiera */ }
  }
}

// ───────────────────────── dupliquer / modèle ─────────────────────────

export async function loadTemplateFlag(root: string) {
  const name = await api.projectTemplateGet(root).catch(() => null);
  useStore.setState((s) => ({ templateOf: { ...s.templateOf, [root]: name } }));
}

/** Copie le projet dans un nouveau dossier et l'ouvre. */
export async function duplicateProject(root: string) {
  const p = getProject(root);
  if (!p) return;
  const name = await askText({ title: "Dupliquer ce projet", label: "Nom de la copie", initial: p.name + " (copie)", confirm: "Choisir le dossier…" });
  if (!name?.trim()) return;
  const parent = await openDialog({ directory: true, title: "Où créer la copie ?" });
  if (typeof parent !== "string") return;
  const withGit = p.git?.is_repo
    ? await askConfirm({ title: "Copier aussi l'historique ?", message: "Oui : la copie garde toutes les versions (et le lien GitHub). Non : la copie repart de zéro avec les fichiers actuels, idéal pour un nouveau projet.", confirm: "Copier l'historique", cancel: "Repartir de zéro" })
    : false;
  if (!(await saveAll(root))) return toast("error", "Certains fichiers n'ont pas pu être enregistrés : la copie est annulée.");
  const dest = await guard(() => api.projectDuplicate(root, parent, name.trim(), withGit));
  if (dest) { toast("success", "Copie créée"); await openProjectAt(dest, undefined); }
}

/** Marque (ou démarque) le projet comme modèle. */
export async function toggleTemplateFlag(root: string) {
  const cur = useStore.getState().templateOf[root];
  if (cur) {
    await guard(() => api.projectTemplateSet(root, null));
    toast("success", "Ce dossier n'est plus marqué comme modèle");
  } else {
    const name = await askText({ title: "Ce projet est un modèle", label: "Nom du modèle", initial: getProject(root)?.name ?? "", confirm: "Marquer comme modèle" });
    if (!name?.trim()) return;
    await guard(() => api.projectTemplateSet(root, name.trim()));
    await saveAsTemplate(root, name.trim(), "");
  }
  await loadTemplateFlag(root);
}

/** Remplace le modèle enregistré par l'état actuel du projet. */
export async function updateTemplate(root: string) {
  const name = useStore.getState().templateOf[root];
  if (name) await saveAsTemplate(root, name, "");
}
