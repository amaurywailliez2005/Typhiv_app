import { useEffect, useMemo, useRef, useState } from "react";
import { dirtyPaths } from "../store";
import {
  changeReminder, closePages, copyToEdit, openContacts, openTeams, renameBlocked, openMention, openPinnedFile, togglePinFolder, exportDoc, goHome, exportPdf, formatCurrent, githubLogout, saveSettingsPatch, switchAccount, setPref, openProjectAt, pickAndOpenProject, revealFolder, moveProject, renameProject, requestCompile, saveAll, toggleTheme, openExternal, setView, setCompileMode,
} from "../actions";
import { dismissToast, holdToast, releaseToast, useStore, type Panel } from "../store";
import { api, type GitStatus, type TemplateInfo } from "../api";
import { gitSignal } from "../lib/git-signal";
import { MineTemplates, OfficialTemplates, Section } from "./TemplateBrowser";
import { TeamSections } from "./TeamSection";
import { PinnedSection } from "./PinnedMenu";
import { PINNED_FILES_PREF, PINNED_PREF, isPinned, pinnedFileLabel, pinnedFiles, pinnedFolders, pinnedLabels } from "../lib/pinned";
import { RailButton } from "./Rail";
import { Avatar, Btn, cx } from "./ui";
import { panelAllowed } from "../lib/readonly";
import { currentLang, t, type UiLang } from "../i18n";
import { answerInvitation, dismissNotice, fetchNewVersions, pollNotifications } from "../notifications";
import { translateDiag, translateHint } from "../lib/typst-errors";

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-8 right-4 z-[60] flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} onMouseEnter={() => holdToast(t.id)} onMouseLeave={() => releaseToast(t.id)} className={cx("pointer-events-auto rounded border bg-raise px-3 py-2 shadow-lg", t.kind === "error" ? "border-bad" : t.kind === "success" ? "border-ok" : "border-line")}>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{t.text}</div>
            <button aria-label="Fermer" className="text-dim hover:text-fg" onClick={() => dismissToast(t.id)}>✕</button>
          </div>
          {t.action && <button className="mt-1.5 rounded bg-acc px-2.5 py-1 text-[12px] font-medium text-[var(--on-acc)]" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}
          {t.details && (
            <details className="mt-1.5 text-[11px] text-dim">
              <summary className="cursor-pointer">Détail technique</summary>
              <div className="mt-1 select-text break-words font-mono">{t.details}</div>
            </details>
          )}
        </div>
      ))}
    </div>
  );
}

const PANELS: [Panel, string][] = [["files", "Fichiers"], ["search", "Recherche"], ["git", "Git"], ["snippets", "Snippets"], ["symbols", "Symboles"], ["refs", "Bibliographie"], ["comments", "Commentaires"], ["spell", "Orthographe"], ["outline", "Plan"], ["format", "Mise en forme"], ["share", "Partage"], ["ai", "Assistant IA"]];

/** Ordre des panneaux choisi par l'utilisateur (préférence `panelOrder`), complété par les nouveaux panneaux. */
export function orderedPanels(prefs: Record<string, unknown>): [Panel, string][] {
  const saved = Array.isArray(prefs["panelOrder"]) ? (prefs["panelOrder"] as string[]) : [];
  const byKey = new Map(PANELS);
  const out: [Panel, string][] = [];
  for (const k of saved) { const l = byKey.get(k as Panel); if (l && !out.some((o) => o[0] === k)) out.push([k as Panel, l]); }
  for (const p of PANELS) if (!out.some((o) => o[0] === p[0])) out.push(p);
  return out;
}

export function ActivityBar() {
  const prefs = useStore((s) => s.settings.prefs);
  const order = useMemo(() => orderedPanels(prefs), [prefs]);
  const [drag, setDrag] = useState<{ key: Panel; y: number; to: number } | null>(null);
  const suppress = useRef(false);
  const startDrag = (e: React.MouseEvent, key: Panel) => {
    if (e.button !== 0) return;
    const y0 = e.clientY;
    let moved = false;
    const target = (y: number) => {
      const els = Array.from(document.querySelectorAll<HTMLElement>("[data-panel-btn]"));
      let to = els.length;
      for (let i = 0; i < els.length; i++) { const r = els[i]!.getBoundingClientRect(); if (y < r.top + r.height / 2) { to = i; break; } }
      return to;
    };
    const move = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientY - y0) < 6) return;
      moved = true;
      setDrag({ key, y: ev.clientY, to: target(ev.clientY) });
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setDrag(null);
      if (!moved) return;
      suppress.current = true;
      setTimeout(() => (suppress.current = false), 0);
      const visible = Array.from(document.querySelectorAll<HTMLElement>("[data-panel-btn]")).map((el) => el.dataset.panelBtn as Panel);
      const to = target(ev.clientY);
      const without = visible.filter((k) => k !== key);
      const from = visible.indexOf(key);
      without.splice(to > from ? to - 1 : to, 0, key);
      const hidden = order.map((o) => o[0]).filter((k) => !visible.includes(k));
      void setPref("panelOrder", [...without, ...hidden]);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const readOnly = useStore((s) => !!s.readOnly[s.panes[s.focus] ?? s.panes[0] ?? ""]);
  const wanted = useStore((s) => s.panel);
  const panel = panelAllowed(wanted, readOnly) ? wanted : "files";
  const open = useStore((s) => s.sidebarOpen);
  const theme = useStore((s) => s.theme);
  const git = useStore((s) => { const r = s.panes[s.focus]; return r ? s.projects[r]?.git : null; });
  const changes = git && !readOnly ? git.files.length : 0;
  const local = useStore((s) => s.settings.prefs["localMode"] === true);
  const aiOn = useStore((s) => s.settings.prefs["aiEnabled"] === true);
  const hasProject = useStore((s) => s.panes.length > 0);
  const isHome = useStore((s) => s.home);
  const teamsOpen = useStore((s) => s.teamsPage.open);
  const contactsOpen = useStore((s) => s.contactsOpen);
  const pageOpen = teamsOpen || contactsOpen;
  const signedIn = useStore((s) => !!s.user);
  const unread = useStore((s) => s.notices.reduce((k, n) => k + (n.kind === "topic" ? 1 : 0), 0));
  const names = prefs["barNames"] !== false;
  const mark = (k: Panel, i: number) => cx(drag?.key === k && "opacity-40", drag && drag.to === i && drag.key !== k && "border-t-2 border-acc", drag && drag.to === order.length && i === order.length - 1 && "border-b-2 border-acc");
  return (
    <nav className={cx("rail", names && "has-names")}>
      <RailButton k="home" data-tour="home" title="Fermer le projet et revenir à la page de démarrage" active={hasProject ? isHome : !pageOpen && !open} onClick={() => void goHome()} />
      {/* Pendant qu'on écrit, la barre ne montre que les outils du projet : équipes et contacts sont sur la page d'accueil. */}
      {signedIn && !local && (!hasProject || teamsOpen) && (
        <RailButton k="teams" data-tour="teams" title="Équipes : organigramme, projets, rappels et discussions" active={teamsOpen} badge={unread} onClick={() => (teamsOpen ? closePages() : openTeams())} />
      )}
      {!local && (!hasProject || contactsOpen) && (
        <RailButton k="contacts" data-tour="contacts" title="Mes contacts : donner un surnom à vos collègues" active={contactsOpen} onClick={() => (contactsOpen ? closePages() : openContacts())} />
      )}
      <div className="rail-tools">
        {order.filter(([k]) => (k !== "ai" || aiOn) && panelAllowed(k, readOnly) && (hasProject ? !(local && (k === "git" || k === "share")) : k === "snippets")).map(([k, label], i) => (
          <RailButton key={k} k={k} data-tour={k} data-panel-btn={k} title={t(k === "git" ? "Versions et synchronisation (Git)" : label) + t(" (glisser pour changer l'ordre)")} onMouseDown={(e) => startDrag(e, k)}
            active={open && panel === k && !pageOpen} badge={k === "git" ? changes : 0} className={mark(k, i)}
            onClick={() => { if (suppress.current) return; closePages(); useStore.setState(open && panel === k && !isHome && !pageOpen ? { sidebarOpen: false } : { panel: k, sidebarOpen: true, home: false }); }} />
        ))}
      </div>
      <div className="rail-end">
        <NoticeBell />
        <RailButton k="theme" small title="Thème clair/sombre" onClick={toggleTheme} icon={<span aria-hidden className="text-[16px] leading-none">{theme === "dark" ? "☾" : "☀"}</span>} />
        <RailButton k="settings" small data-tour="settings" title="Réglages" onClick={() => useStore.setState({ modal: { type: "settings" } })} />
        <RailButton k="help" small title="Aide : comment ça marche (F1)" onClick={() => useStore.setState({ modal: { type: "help" } })} icon={<span aria-hidden className="text-[16px] font-semibold leading-none">?</span>} />
      </div>
    </nav>
  );
}

export { SpellMenu } from "./SpellMenu";

function NoticeBell() {
  const n = useStore((s) => s.notices.length);
  return <RailButton k="bell" small data-tour="bell" title="Notifications" badge={n} onClick={() => useStore.setState((s) => ({ noticesOpen: !s.noticesOpen }))} />;
}

/** Bouton « Actualiser » : va chercher maintenant les invitations et les nouvelles versions des autres. */
export function RefreshBtn({ className }: { className?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button className={cx("rounded px-2 py-0.5 text-[12px] text-dim hover:bg-raise hover:text-fg disabled:opacity-50", className)} disabled={busy} title="Vérifier maintenant les invitations GitHub et les nouvelles versions de vos collaborateurs"
      onClick={() => { setBusy(true); void pollNotifications(true).finally(() => setBusy(false)); }}>{busy ? "Actualisation…" : "↻ Actualiser"}</button>
  );
}

export function NoticesPanel() {
  const open = useStore((s) => s.noticesOpen);
  const notices = useStore((s) => s.notices);
  if (!open) return null;
  return (
    <div className="fixed bottom-10 left-14 z-[65] max-h-[70vh] w-[360px] overflow-auto rounded-lg border border-line bg-pane p-2 shadow-2xl" role="dialog" aria-label="Notifications">
      <div className="flex items-center gap-2 px-2 py-1"><span className="text-[13px] font-semibold">Notifications</span><RefreshBtn className="ml-auto" /><button className="text-dim hover:text-fg" aria-label="Fermer" onClick={() => useStore.setState({ noticesOpen: false })}>✕</button></div>
      {notices.length === 0 && <div className="px-2 py-3 text-[12px] text-dim">Rien de nouveau. Typhive vérifie les invitations, les nouvelles versions et les fichiers réservés par vos collaborateurs toutes les 2 minutes et chaque fois que vous revenez sur la fenêtre. Ces annonces disparaissent une fois synchronisé. Le bouton « Actualiser » le fait tout de suite.</div>}
      {notices.map((n) => (
        <div key={n.id} className="mb-1 rounded bg-raise p-2">
          <div className="text-[12px] font-medium" data-no-i18n>{n.title}</div>
          <div className="whitespace-pre-line text-[11px] text-dim" data-no-i18n>{n.detail}</div>
          <div className="mt-1.5 flex gap-1">
            {n.kind === "invitation" ? (
              <>
                <Btn kind="primary" onClick={() => void answerInvitation(n, true)}>Accepter</Btn>
                <Btn onClick={() => void answerInvitation(n, false)}>Refuser</Btn>
              </>
            ) : n.kind === "reminder" ? (
              <>
                <Btn kind="primary" onClick={() => { const { org, reminderId } = n; if (org && reminderId) void changeReminder(org, n.sub ?? null, { kind: "set_done", id: reminderId, done: true }).then((ok) => ok && dismissNotice(n.id)); }}>✓ C'est fait</Btn>
                <Btn onClick={() => { openTeams(n.org, n.sub ?? null); }}>Voir les rappels</Btn>
              </>
            ) : n.kind === "mention" ? (
              <Btn kind="primary" onClick={() => { const { root } = n; if (!root) return; useStore.setState({ noticesOpen: false }); dismissNotice(n.id); void openMention(root, n.path, n.line); }}>Voir</Btn>
            ) : n.kind === "topic" ? (
              <Btn kind="primary" onClick={() => { const { org, topic } = n; if (org && topic) useStore.setState({ noticesOpen: false, modal: { type: "discussion", org, sub: n.sub ?? null, number: topic.number } }); }}>Lire</Btn>
            ) : n.kind === "claim" ? (
              <Btn kind="primary" onClick={() => { const { root, path } = n; if (root && path) void import("../actions").then((m) => m.openFile(root, path)); useStore.setState({ noticesOpen: false }); }}>Voir le fichier</Btn>
            ) : (
              <Btn kind="primary" onClick={() => void fetchNewVersions(n)}>Récupérer ces versions</Btn>
            )}
            <Btn kind="ghost" onClick={() => dismissNotice(n.id)}>Ignorer</Btn>
          </div>
        </div>
      ))}
    </div>
  );
}

const GIT_LOGO = "M23.546 10.93L13.067.452c-.604-.603-1.582-.603-2.188 0L8.708 2.627l2.76 2.76c.645-.215 1.379-.07 1.889.441.516.515.658 1.258.438 1.9l2.658 2.66c.645-.223 1.387-.078 1.9.435.721.72.721 1.884 0 2.604-.719.719-1.881.719-2.6 0-.539-.541-.674-1.337-.404-1.996L12.86 8.955v6.525c.176.086.342.203.488.348.713.721.713 1.883 0 2.6-.719.721-1.889.721-2.609 0-.719-.719-.719-1.879 0-2.598.182-.18.387-.316.605-.406V8.835c-.217-.091-.424-.222-.6-.401-.545-.545-.676-1.342-.396-2.009L7.636 3.7.45 10.881c-.6.605-.6 1.584 0 2.189l10.48 10.477c.604.604 1.582.604 2.186 0l10.43-10.43c.605-.603.605-1.582 0-2.187";
const SIGNAL_COLOR = { ok: "text-ok", send: "text-warn", receive: "text-bad", none: "text-dim" } as const;

/** Logo de Git en bas à droite : vert = à jour, orange = à enregistrer ou à envoyer, rouge = à recevoir. Un clic ouvre le panneau Git et revérifie. */
function GitBadge({ git, className }: { git: GitStatus; className?: string }) {
  const readOnly = useStore((s) => !!s.readOnly[s.panes[s.focus] ?? s.panes[0] ?? ""]);
  const sig = gitSignal(git, readOnly);
  const [busy, setBusy] = useState(false);
  return (
    <button className={cx("flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-raise", SIGNAL_COLOR[sig.level], className)} data-testid="git-signal" data-level={sig.level}
      title={`${t(sig.detail)} ${t("Cliquer pour ouvrir le panneau Git et revérifier.")}`}
      onClick={() => { useStore.setState({ panel: "git", sidebarOpen: true, home: false }); setBusy(true); void pollNotifications(true).finally(() => setBusy(false)); }}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden className={busy ? "animate-pulse" : ""}><path d={GIT_LOGO} /></svg>
      <span className="font-medium">{busy ? t("Vérification…") : t(sig.label)}</span>
    </button>
  );
}

export function StatusBar() {
  const root = useStore((s) => s.panes[s.focus] ?? s.panes[0]);
  const p = useStore((s) => (root ? s.projects[root] : undefined));
  const user = useStore((s) => s.user);
  const info = useStore((s) => s.info);
  const online = useStore((s) => s.online);
  const unsaved = p ? dirtyPaths(p).length : 0;
  const diags = p?.compile.diagnostics ?? [];
  const errors = diags.filter((d) => d.severity === "error").length;
  return (
    <footer className="flex items-center gap-4 border-t border-line bg-pane px-3 py-1 text-[11px] text-dim">
      {p && <>
        <button onClick={() => useStore.setState((s) => ({ problemsOpen: !s.problemsOpen }))} className={errors ? "text-bad" : diags.length ? "text-warn" : "text-ok"}>
          {errors ? `✖ ${errors} erreur(s)` : diags.length ? `⚠ ${diags.length} avertissement(s)` : "✔ Aucune erreur"}
        </button>
        <span>{p.compile.busy ? "Compilation…" : p.compile.done ? `Compilé en ${p.compile.ms} ms` : ""}</span>
        {p.compile.done && p.compile.pages.length > 0 && <span title="Mots du texte affiché (le code n'est pas compté) et pages">{p.compile.words.toLocaleString()} mots · {p.compile.pages.length} page{p.compile.pages.length > 1 ? "s" : ""}</span>}
        <span className={unsaved ? "text-warn" : ""} title={unsaved ? "Ctrl+S pour enregistrer tout de suite" : "Tous les fichiers sont sur le disque"}>
          {unsaved ? `● ${unsaved} fichier${unsaved > 1 ? "s" : ""} non enregistré${unsaved > 1 ? "s" : ""}` : "✓ Enregistré"}
        </span>
        {p.git?.is_repo && <span>⎇ {p.git.branch}{p.git.ahead ? ` ↑${p.git.ahead}` : ""}{p.git.behind ? ` ↓${p.git.behind}` : ""}</span>}
      </>}
      {!online && <span className="ml-auto text-warn" title="Les actions GitHub attendent le retour d'internet. Tout le reste fonctionne.">Hors ligne</span>}
      {p?.git?.is_repo && <GitBadge git={p.git} className={online ? "ml-auto" : ""} />}
      <span className={online || p?.git?.is_repo ? "" : "ml-auto"}>{user ? `GitHub : @${user.login}` : "GitHub : non connecté"}</span>
      <span>Typst {info?.typst}</span>
    </footer>
  );
}

function useDiagText() {
  const pref = useStore((s) => s.settings.prefs["uiLang"]);
  const lang = (pref === "en" || pref === "de" || pref === "fr" ? pref : currentLang()) as UiLang;
  return { diag: (m: string) => translateDiag(m, lang), hint: (m: string) => translateHint(m, lang), lang };
}

export function ProblemsPanel() {
  const ui = useDiagText();
  const root = useStore((s) => s.panes[s.focus] ?? s.panes[0]);
  const p = useStore((s) => (root ? s.projects[root] : undefined));
  const open = useStore((s) => s.problemsOpen);
  if (!open || !p || !root) return null;
  const go = async (file: string | null, line: number, column: number) => {
    const { openFile } = await import("../actions");
    const { editors } = await import("../lib/bridge");
    if (!file) return;
    await openFile(root, file);
    setTimeout(() => editors[root]?.goTo(line, column), 50);
  };
  return (
    <div className="max-h-48 overflow-auto border-t border-line bg-pane">
      {p.compile.diagnostics.length === 0 && <div className="px-3 py-2 text-dim">Aucun problème.</div>}
      {p.compile.diagnostics.map((d, i) => (
        <button key={i} onClick={() => void go(d.file, d.line, d.column)} className="flex w-full gap-2 px-3 py-1 text-left hover:bg-raise">
          <span className={d.severity === "error" ? "text-bad" : "text-warn"}>{d.severity === "error" ? "✖" : "⚠"}</span>
          <span className="min-w-0 flex-1" data-no-i18n>
            {ui.diag(d.message).text}
            {ui.diag(d.message).original && <span className="block text-[10px] text-dim opacity-70">{d.message}</span>}
            {d.hints.map((h) => <span key={h} className="block text-[11px] text-dim">{ui.hint(h).text}{ui.hint(h).original && <span className="block text-[10px] opacity-70">{h}</span>}</span>)}
          </span>
          <span className="font-mono text-[11px] text-dim">{d.file}:{d.line}</span>
        </button>
      ))}
    </div>
  );
}

export function Banners() {
  const up = useStore((s) => s.typstUpdate);
  const info = useStore((s) => s.info);
  const [hidden, setHidden] = useState(false);
  return (
    <>
      {info && !info.git && <div className="bg-bad/15 px-3 py-1.5 text-bad">Git est introuvable : l'historique et le partage sont désactivés. Installez Git puis relancez Typhive.</div>}
      {up && !hidden && (
        <div className="flex items-center gap-2 bg-warn/15 px-3 py-1.5 text-warn">
          Typst {up.latest} est sorti (vous avez {up.current}). Il sera inclus dans la prochaine mise à jour de Typhive.
          <button className="underline" onClick={() => void openExternal(up.url)}>Notes de version</button>
          <button className="ml-auto" onClick={() => setHidden(true)}>✕</button>
        </div>
      )}
    </>
  );
}

/** Carte de connexion GitHub de la page d'accueil : la session reste enregistrée sur cet ordinateur jusqu'à la déconnexion. */
function GithubCard() {
  const user = useStore((s) => s.user);
  const accounts = useStore((s) => s.accounts);
  if (!user) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-pane p-3" data-testid="welcome-github">
        <div className="min-w-0 flex-1">
          <div className="font-medium">Compte GitHub</div>
          <div className="text-[12px] text-dim">Connectez-vous une fois : vous restez connecté d'un lancement à l'autre, jusqu'à ce que vous vous déconnectiez.</div>
        </div>
        <Btn className="px-4 py-2" onClick={() => useStore.setState({ modal: { type: "login" } })}>Se connecter à GitHub</Btn>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-pane p-3" data-testid="welcome-github">
      <Avatar size={36} src={user.avatar_url} name={user.name} />
      <div className="min-w-0 flex-1">
        <div className="truncate" data-no-i18n>{user.name}</div>
        <div className="text-[11px] text-dim"><span data-no-i18n>@{user.login}</span> · Connecté à GitHub</div>
      </div>
      <select value={user.login} onChange={(e) => e.target.value === "__add" ? useStore.setState({ modal: { type: "login" } }) : void switchAccount(e.target.value)} className="max-w-[200px] px-1 py-1 text-[12px]" aria-label="Changer de compte GitHub">
        {accounts.map((a) => <option key={a.login} value={a.login} data-no-i18n>{a.name !== a.login ? `${a.name} (@${a.login})` : `@${a.login}`}</option>)}
        <option value="__add">Ajouter un autre compte…</option>
      </select>
      <Btn kind="ghost" title="Efface ce compte de cet ordinateur (les autres comptes restent connectés)" onClick={() => void githubLogout(user.login)}>Déconnexion</Btn>
    </div>
  );
}

export function Welcome() {
  const recent = useStore((s) => s.settings.recent_projects);
  const teams = useStore((s) => s.teams);
  const readOnly = useStore((s) => s.readOnly);
  const pinnedRaw = useStore((s) => s.settings.prefs[PINNED_PREF]);
  const pinned = pinnedFolders({ [PINNED_PREF]: pinnedRaw });
  const [tpls, setTpls] = useState<TemplateInfo[]>([]);
  const online = useStore((s) => s.online);
  const load = () => api.templateList().then(setTpls).catch(() => {});
  useEffect(() => {
    let alive = true;
    api.templateList().then((l) => alive && setTpls(l)).catch(() => {});
    if (online) void api.templateRefresh().then(() => api.templateList()).then((l) => alive && setTpls(l)).catch(() => {});
    return () => { alive = false; };
  }, [online]);
  return (
    <div className="flex-1 overflow-auto p-8">
      <div className="mx-auto w-full max-w-3xl space-y-5">
        <div>
          <h1 className="text-3xl font-semibold">Typhive</h1>
          <p className="mt-1 text-dim">Éditeur Typst local, avec Git et GitHub intégrés. Vos fichiers restent sur votre ordinateur.</p>
        </div>
        <GithubCard />
        <div className="flex flex-wrap gap-2">
          <Btn kind="primary" className="px-4 py-2" onClick={() => useStore.setState({ modal: { type: "welcome-new" } })}>Nouveau projet</Btn>
          <Btn className="px-4 py-2" onClick={() => void pickAndOpenProject()}>Ouvrir un dossier…</Btn>
          <Btn className="px-4 py-2" onClick={() => useStore.setState({ modal: { type: "clone" } })}>Cloner depuis GitHub…</Btn>
          <Btn className="px-4 py-2" title="Nettoyer, débrancher ou supprimer vos dépôts Git et GitHub, sans ouvrir github.com" onClick={() => useStore.setState({ modal: { type: "git-manage" } })}>Gérer Git et GitHub…</Btn>
        </div>
        <TeamSections />
        <PinnedSection />
        <Section prefKey="welcomeRecentOpen" title="Récents" count={recent.length}
          right={recent.length > 0 ? <button className="text-[11px] text-dim hover:text-bad" title="Vide la liste ; vos dossiers ne sont pas touchés" onClick={() => void saveSettingsPatch({ recent_projects: [] })}>Tout effacer</button> : undefined}>
          {recent.length === 0 ? <div className="text-dim">Aucun projet récent. Créez un projet ou ouvrez un dossier : il apparaîtra ici.</div> : recent.map((r) => (
            <div key={r} className="group flex items-center rounded hover:bg-raise">
              <button onClick={() => void openProjectAt(r)} className="min-w-0 flex-1 px-2 py-1.5 text-left">
                <span className="font-medium" data-no-i18n>{r.split(/[\\/]/).filter(Boolean).pop()}</span> <span className="font-mono text-[11px] text-dim" data-no-i18n>{r}</span>
              </button>
              {isPinned(pinned, r)
                ? <button title="Désépingler (le dossier reste dans les récents)" aria-label="Désépingler" className="px-2 text-acc" onClick={() => void togglePinFolder(r)}>📌</button>
                : <button title="Épingler : ce dossier sera dans « Épinglés », juste au-dessus" aria-label="Épingler" className="px-2 text-dim opacity-0 grayscale hover:text-fg hover:grayscale-0 group-hover:opacity-100 focus:opacity-100" onClick={() => void togglePinFolder(r)}>📌</button>}
              {!renameBlocked({ teams, readOnly }, r) && <button title="Renommer ce projet (sur l'ordinateur, et sur GitHub si vous le voulez)" aria-label="Renommer le projet" className="px-2 text-dim opacity-0 hover:text-fg group-hover:opacity-100 focus:opacity-100" onClick={() => void renameProject(r)}>✏️</button>}
              <button title="Déplacer le dossier ailleurs sur l'ordinateur" aria-label="Déplacer le dossier" className="px-2 text-dim opacity-0 hover:text-fg group-hover:opacity-100 focus:opacity-100" onClick={() => void moveProject(r)}>📦</button>
              <button title="Montre ce dossier dans l'Explorateur de fichiers" aria-label="Ouvrir l'emplacement" className="px-2 text-dim opacity-0 hover:text-fg group-hover:opacity-100 focus:opacity-100" onClick={() => void revealFolder(r)}>📂</button>
              <button title="Retirer de la liste (le dossier n'est pas supprimé)" aria-label="Retirer de la liste" className="px-2 text-dim opacity-0 hover:text-bad group-hover:opacity-100 focus:opacity-100" onClick={() => void saveSettingsPatch({ recent_projects: recent.filter((x) => x !== r) })}>✕</button>
            </div>
          ))}
        </Section>
        <Section prefKey="welcomeOfficialOpen" title="Modèles officiels">
          <OfficialTemplates tpls={tpls} />
        </Section>
        <Section prefKey="welcomeMineOpen" title="Mes modèles" count={tpls.filter((x) => x.source === "Mes modèles").length}
          right={<button className="text-[11px] text-dim hover:text-fg" title="Renommer, modifier, dupliquer ou supprimer vos modèles personnels" onClick={() => useStore.setState({ modal: { type: "my-templates" } })}>Gérer…</button>}>
          <MineTemplates tpls={tpls} onChanged={() => void load()} />
        </Section>
      </div>
    </div>
  );
}

interface Cmd { label: string; hint?: string; run: () => void }

export function CommandPalette() {
  const open = useStore((s) => s.paletteOpen);
  const root = useStore((s) => s.panes[s.focus] ?? s.panes[0]);
  const p = useStore((s) => (root ? s.projects[root] : undefined));
  const snippets = useStore((s) => s.snippets);
  const pinnedRaw = useStore((s) => s.settings.prefs[PINNED_PREF]);
  const pinnedFilesRaw = useStore((s) => s.settings.prefs[PINNED_FILES_PREF]);
  const signedIn = useStore((s) => !!s.user);
  const readOnly = useStore((s) => !!(root && s.readOnly[root]));
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  useEffect(() => { if (open) { setQ(""); setSel(0); } }, [open]);
  const cmds = useMemo<Cmd[]>(() => {
    const list: Cmd[] = [
      { label: "Nouveau projet", run: () => useStore.setState({ modal: { type: "welcome-new" } }) },
      { label: "Ouvrir un dossier…", run: () => void pickAndOpenProject() },
      { label: "Cloner depuis GitHub…", run: () => useStore.setState({ modal: { type: "clone" } }) },
      { label: "Mes modèles (renommer, modifier, dupliquer)…", run: () => useStore.setState({ modal: { type: "my-templates" } }) },
      { label: "Gérer Git et GitHub (nettoyer, débrancher, supprimer)…", run: () => useStore.setState({ modal: { type: "git-manage" } }) },
      ...(signedIn && !root ? [{ label: "Équipes (organigramme, projets, rappels, discussions)", run: () => openTeams() }] : []),
      ...(!root ? [{ label: "Mes contacts", run: openContacts }] : []),
      { label: "Basculer le thème", run: toggleTheme },
      { label: "Se connecter à GitHub", run: () => useStore.setState({ modal: { type: "login" } }) },
      { label: "Réglages", run: () => useStore.setState({ modal: { type: "settings" } }) },
    ];
    const pins = pinnedFolders({ [PINNED_PREF]: pinnedRaw });
    pinnedLabels(pins).forEach((name, i) => list.push({ label: t("Ouvrir le dossier épinglé : {name}", { name }), run: () => void openProjectAt(pins[i]!) }));
    for (const f of pinnedFiles({ [PINNED_FILES_PREF]: pinnedFilesRaw })) {
      const { name, project } = pinnedFileLabel(f);
      list.push({ label: t("Ouvrir le fichier épinglé : {name} ({project})", { name, project }), run: () => void openPinnedFile(f) });
    }
    if (root) list.push({ label: isPinned(pins, root) ? t("Désépingler ce dossier") : t("Épingler ce dossier"), run: () => void togglePinFolder(root) });
    for (const [k, l] of PANELS) if (panelAllowed(k, readOnly)) if (k !== "ai" || useStore.getState().settings.prefs["aiEnabled"] === true) list.push({ label: `Afficher : ${l}`, run: () => useStore.setState({ panel: k, sidebarOpen: true }) });
    if (root && p) {
      list.push(
        { label: "Mode présentation (plein écran)", hint: "F5", run: () => useStore.setState({ presenting: true }) },
        ...(readOnly ? [{ label: "Faire ma copie modifiable…", run: () => void copyToEdit(root) }] : [
          { label: "Mettre le code en forme", hint: "Ctrl+Alt+L", run: () => void formatCurrent() },
          { label: "Outils du projet (zip, polices, vérifier les fichiers…)", run: () => useStore.setState({ modal: { type: "tools", root } }) },
        ]),
        { label: "Ouverture rapide : fichier, titre, étiquette", hint: "Ctrl+P", run: () => useStore.setState({ quickOpen: true }) },
        { label: "Réinitialiser l'ordre des panneaux", run: () => void setPref("panelOrder", null) },
        { label: "Exporter en PDF…", run: () => void exportPdf(root, "ask") },
        { label: "Exporter en PDF/A (archivage)…", run: () => void exportDoc(root, "pdfa", "ask") },
        { label: "Prêt à rendre ? (vérifier avant d'envoyer)", run: () => useStore.setState({ modal: { type: "ready", root } }) },
        { label: "Enregistrer le projet comme modèle…", run: () => useStore.setState({ modal: { type: "save-template", root } }) },
        { label: "Exporter en images PNG…", run: () => void exportDoc(root, "png", "ask") },
        { label: "Exporter en images SVG…", run: () => void exportDoc(root, "svg", "ask") },
        { label: "Compiler maintenant", hint: "", run: () => requestCompile(root, true) },
        { label: "Enregistrer tout", hint: "Ctrl+S", run: () => void saveAll(root) },
        { label: "Compiler le fichier principal", run: () => setCompileMode(root, "main") },
        { label: "Compiler le fichier ouvert", run: () => setCompileMode(root, "current") },
        { label: "Afficher : code seul", run: () => setView(root, "code") },
        { label: "Afficher : aperçu seul", run: () => setView(root, "preview") },
        { label: "Afficher : code et aperçu", run: () => setView(root, "both") },
      );
    }
    return list;
  }, [root, p, pinnedRaw, pinnedFilesRaw, signedIn, readOnly]);
  void snippets;
  if (!open) return null;
  const shown = cmds.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()));
  const close = () => useStore.setState({ paletteOpen: false });
  const run = (c?: Cmd) => { close(); c?.run(); };
  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-black/40 pt-24" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="h-fit w-[520px] overflow-hidden rounded-lg border border-line bg-pane shadow-2xl">
        <input autoFocus value={q} placeholder="Tapez une commande…" onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
            else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, shown.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            else if (e.key === "Enter") run(shown[sel]);
          }} className="w-full border-b border-line px-4 py-3 text-[14px]" />
        <div className="max-h-80 overflow-auto py-1">
          {shown.map((c, i) => (
            <button key={c.label} onMouseEnter={() => setSel(i)} onClick={() => run(c)} className={cx("flex w-full justify-between px-4 py-1.5 text-left", i === sel && "bg-raise")}>
              {c.label}<span className="text-[11px] text-dim">{c.hint}</span>
            </button>
          ))}
          {!shown.length && <div className="px-4 py-2 text-dim">Aucune commande.</div>}
        </div>
      </div>
    </div>
  );
}
