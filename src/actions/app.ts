// Démarrage et fermeture de l'application, thème, langue, mises à jour, signalement d'un problème.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { api, errMsg } from "../api";
import { saveSession } from "../lib/session";
import { detectLang, setLang, startI18n, t, type UiLang } from "../i18n";
import { startNotifications } from "../notifications";
import { warmSpelling } from "../spell-actions";
import { askChoice, dismissToast, getProject, setToastText, toast, useStore } from "../store";
import { watchAccess } from "./access";
import { requireOnline, guard, openExternal, saveSettingsPatch } from "./base";
import { leaveProjectDetailed, openProjectAt } from "./projects";
import { importDropped } from "./files";
import { autoSyncTick, simpleTick, simpleMode, syncNow, backupTick, autoVersionTick } from "./auto";
import { verifyGithub } from "./github";
import { sendOutbox } from "./team";

// ───────────────────────── fermeture, journal, hors ligne ─────────────────────────

/** La fenêtre se ferme pour de bon (après les questions). */
let closing = false;
/** Les questions de fermeture sont affichées : un 2e clic sur ✕ ne ferme pas sans réponse. */
let asking = false;
/** Une mise à jour de Typhive est en cours de téléchargement (voir installAppUpdate). */
let installing = false;

/**
 * Fermeture de l'application : tout est enregistré sur le disque, puis on dit où en est le travail. Si des modifications
 * ne sont pas encore sur GitHub (ou dans aucune version), ou si un fichier n'a pas pu être enregistré, on demande ;
 * sinon la fenêtre se ferme tout de suite, sans question.
 */
export async function quitSafely() {
  if (closing || asking) return;
  asking = true;
  try {
    // Mise à jour en cours de téléchargement : fermer l'annule sans rien abîmer (elle n'est installée qu'une fois
    // téléchargée en entier et sa signature vérifiée) ; on prévient quand même, pour ne pas la perdre par mégarde.
    if (installing) {
      const go = await askChoice({
        title: "Mise à jour en cours",
        message: "Typhive télécharge sa mise à jour. Si vous fermez maintenant, elle est simplement annulée : rien n'est abîmé, et elle vous sera reproposée au prochain démarrage.",
        options: [
          { id: "wait", label: "Attendre la fin", kind: "primary" },
          { id: "quit", label: "Fermer quand même" },
        ],
      });
      if (go !== "quit") return;
    }
    const panes = [...new Set(useStore.getState().panes)];
    // Tout est enregistré et rien n'attend d'être envoyé : la fenêtre se ferme sans question.
    for (const root of panes) {
      if ((await leaveProjectDetailed(root, false)) === "stay") return;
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
  // Typhive laissé ouvert plusieurs jours : la connexion est renouvelée, et la durée maximale choisie est respectée.
  setInterval(() => { const st = useStore.getState(); if (st.user && st.online) void verifyGithub(true); }, 3_600_000);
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
  watchAccess();
  setInterval(autoSyncTick, 60_000);
  setInterval(() => void simpleTick(), 60_000);
  // Retour d'internet : en mode simple, les versions gardées hors ligne partent tout de suite.
  window.addEventListener("online", () => { if (simpleMode()) for (const r of useStore.getState().panes) if ((getProject(r)?.git?.ahead ?? 0) > 0) void syncNow(r, { silent: true }); });
  // Retour d'internet : les rappels et messages d'équipe écrits hors ligne partent aussi (et toutes les minutes ensuite).
  window.addEventListener("online", () => void sendOutbox());
  setInterval(() => void sendOutbox(), 60_000);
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

/** Cherche une nouvelle version de Typhive (si les mises à jour automatiques sont incluses dans cette version). */
export async function checkAppUpdate(manual = false) {
  const st = useStore.getState();
  if (!st.info?.updater) return;
  if (!manual && st.settings.prefs["autoUpdate"] === false) return;
  if (!requireOnline(!manual)) return;
  try {
    const u = await api.updaterCheck();
    if (!u) { if (manual) toast("success", "Typhive est à jour"); return; }
    // Le message reste affiché jusqu'à ce qu'on clique (ou qu'on le ferme) : pas de course contre la montre.
    toast("info", t("Typhive {v} est disponible", { v: u.version }), { label: "Mettre à jour et redémarrer", run: () => void installAppUpdate() }, { sticky: true });
  } catch (e) { if (manual) toast("error", errMsg(e)); }
}


/**
 * Télécharge et installe la mise à jour, puis Typhive redémarre. L'avancement s'affiche (« … 42 % ») dans un message qui
 * reste visible ; en cas d'échec (réseau coupé…), un message clair propose de réessayer. Un 2e clic ne lance rien de plus.
 */
export async function installAppUpdate() {
  if (installing) return;
  installing = true;
  const id = toast("info", t("Téléchargement de la mise à jour…"), undefined, { sticky: true });
  let stop: (() => void) | undefined;
  try {
    stop = await listen<{ percent: number | null }>("update-progress", (e) => {
      if (typeof e.payload?.percent === "number") setToastText(id, t("Téléchargement de la mise à jour… {p} %", { p: e.payload.percent }));
    }).catch(() => undefined);
    await api.updaterInstall(); // en cas de réussite, Typhive redémarre et on n'arrive jamais ici
    dismissToast(id);
    toast("success", "Typhive est à jour");
  } catch (e) {
    dismissToast(id);
    toast("error", errMsg(e), { label: "Réessayer", run: () => void installAppUpdate() }, { sticky: true });
  } finally {
    installing = false;
    stop?.();
  }
}

export async function openLog() {
  const path = useStore.getState().info?.log_path;
  if (!path) return toast("info", "Le journal n'est pas disponible.");
  await guard(() => revealItemInDir(path));
}

/**
 * « Ouvrir l'emplacement » : l'Explorateur de fichiers s'ouvre sur le dossier qui contient le projet, avec le
 * projet sélectionné (cloné depuis GitHub ou non). Dossier déplacé ou supprimé : un message clair.
 */
export async function revealFolder(root: string) {
  try {
    await revealItemInDir(root);
  } catch {
    toast("error", t("Le dossier « {root} » est introuvable : il a peut-être été déplacé ou supprimé.", { root }));
  }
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
