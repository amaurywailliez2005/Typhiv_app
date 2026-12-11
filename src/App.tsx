import { lazy, Suspense, useEffect } from "react";
import { LocalBoundary } from "./components/ErrorBoundary";
import { allSnippets, closePages, init, insertSnippet, pickAndOpenProject } from "./actions";
import { Modals } from "./components/Modals";
import { ActivityBar, Banners, CommandPalette, NoticesPanel, ProblemsPanel, SpellMenu, StatusBar, Toasts, Welcome } from "./components/Shell";
import { cx } from "./components/ui";
import { combo } from "./lib/shortcuts";
import { blockPageZoom } from "./lib/pinch";
import { findAction, readOverrides } from "./lib/keymap";
import { panelAllowed } from "./lib/readonly";
import { runAction } from "./lib/run-action";
import { FilesPanel } from "./panels/FilesPanel";
import { GitPanel } from "./panels/GitPanel";
import { OutlinePanel } from "./panels/OutlinePanel";
import { SearchPanel } from "./panels/SearchPanel";
import { SharePanel } from "./panels/SharePanel";
import { CommentsPanel } from "./panels/CommentsPanel";
import { RefsPanel } from "./panels/RefsPanel";
import { SpellPanel } from "./panels/SpellPanel";
import { QuickOpen } from "./components/QuickOpen";
import { FormatPanel } from "./panels/FormatPanel";
import { AiPanel } from "./panels/AiPanel";
import { SymbolsPanel } from "./panels/SymbolsPanel";
import { SnippetsPanel } from "./panels/SnippetsPanel";
import { dismissModal, useStore } from "./store";

// Chargés à la demande : l'éditeur (CodeMirror), la présentation et la visite guidée ne servent pas à afficher la page d'accueil.
const Pane = lazy(() => import("./components/Pane").then((m) => ({ default: m.Pane })));
const Presentation = lazy(() => import("./components/Presentation").then((m) => ({ default: m.Presentation })));
const ContactsPage = lazy(() => import("./components/Contacts").then((m) => ({ default: m.ContactsPage })));
const TeamsPage = lazy(() => import("./components/TeamsPage").then((m) => ({ default: m.TeamsPage })));
const Tour = lazy(() => import("./components/Tour").then((m) => ({ default: m.Tour })));

const TITLES = { files: "Fichiers", search: "Recherche", git: "Git", snippets: "Snippets", symbols: "Symboles et formules", refs: "Bibliographie et références", comments: "Commentaires de relecture", spell: "Orthographe", outline: "Plan du document", format: "Mise en forme", share: "Partage", ai: "Assistant IA" } as const;

/** Durée minimale d'affichage du mot d'accueil, mesurée depuis le début du chargement de la page. */
const SPLASH_MIN_MS = 450;

/** L'écran d'accueil vit dans index.html (visible avant React) : on ne fait ici que le retirer en fondu une fois l'application prête. */
function Splash({ ready }: { ready: boolean }) {
  useEffect(() => {
    if (!ready) return;
    const el = document.getElementById("splash");
    if (!el) return;
    const wait = Math.max(0, SPLASH_MIN_MS - performance.now());
    let t2: ReturnType<typeof setTimeout>;
    const t1 = setTimeout(() => { el.classList.add("leaving"); t2 = setTimeout(() => el.remove(), 300); }, wait);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [ready]);
  return null;
}

export default function App() {
  const ready = useStore((s) => s.ready);
  return <><AppMain /><Splash ready={ready} /></>;
}

function AppMain() {
  const ready = useStore((s) => s.ready);
  const panes = useStore((s) => s.panes);
  const wanted = useStore((s) => s.panel);
  const sidebarOpen = useStore((s) => s.sidebarOpen);
  const drop = useStore((s) => s.dropActive);
  const home = useStore((s) => s.home);
  const teamsOpen = useStore((s) => s.teamsPage.open);
  const contactsOpen = useStore((s) => s.contactsOpen);
  const covered = home || teamsOpen || contactsOpen;
  const focusRoot = useStore((s) => s.panes[s.focus] ?? s.panes[0]);
  const project = useStore((s) => (focusRoot ? s.projects[focusRoot] : undefined));
  const readOnly = useStore((s) => !!(focusRoot && s.readOnly[focusRoot]));
  // Projet en lecture seule : un panneau qui ne sert qu'à modifier laisse la place à la liste des fichiers.
  const panel = panelAllowed(wanted, readOnly) ? wanted : "files";

  useEffect(() => { void init(); }, []);

  // Seuls l'aperçu et le code zooment (pincement, Ctrl + molette, Ctrl + « + » / « - ») : jamais toute la fenêtre.
  useEffect(() => blockPageZoom(window), []);

  // Filet : la fenêtre elle-même ne défile jamais (seuls l'éditeur, l'aperçu et les panneaux ont leur propre défilement).
  useEffect(() => {
    const h = (e: Event) => {
      const t = e.target;
      if (t === document || t === document.documentElement || t === document.body) { window.scrollTo(0, 0); return; }
      if (t instanceof HTMLElement && (t.scrollTop || t.scrollLeft)) {
        const cs = getComputedStyle(t);
        if (cs.overflowX !== "auto" && cs.overflowX !== "scroll" && cs.overflowY !== "auto" && cs.overflowY !== "scroll") { t.scrollTop = 0; t.scrollLeft = 0; }
        // Défilement horizontal interdit (panneaux latéraux) : un texte trop long ne doit jamais décaler le panneau.
        else if (t.scrollLeft && (cs.overflowX === "hidden" || cs.overflowX === "clip")) t.scrollLeft = 0;
      }
    };
    window.addEventListener("scroll", h, true);
    return () => window.removeEventListener("scroll", h, true);
  }, []);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const c = combo(e);
      if (!c) return;
      const st = useStore.getState();
      const root = st.panes[st.focus] ?? st.panes[0];
      const act = findAction(c, readOverrides(st.settings.prefs));
      if (act) { e.preventDefault(); runAction(act.id); }
      else if (!st.modal) {
        const s = allSnippets(root).find((x) => x.shortcut && x.shortcut === c);
        if (s) { e.preventDefault(); insertSnippet(s); }
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  if (!ready) return null;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <Banners />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ActivityBar />
        {sidebarOpen && !covered && (project || panel === "snippets") && (
          <aside className="flex w-[300px] shrink-0 flex-col border-r border-line bg-pane">
            <div className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-dim">
              {TITLES[panel]}{project && panes.length > 1 && <span className="ml-1 normal-case">· {project.name}</span>}
            </div>
            {/* pt-1 : laisse la place au contour de sélection (3 px) d'un champ placé tout en haut, sinon il est coupé. */}
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden pt-1">
              <LocalBoundary label={`panneau ${panel}`} resetKey={panel + "|" + (focusRoot ?? "")}>
              {project ? (
                panel === "files" ? <FilesPanel project={project} /> :
                panel === "search" ? <SearchPanel project={project} /> :
                panel === "git" ? <GitPanel project={project} /> :
                panel === "outline" ? <OutlinePanel project={project} /> :
                panel === "share" ? <SharePanel project={project} /> :
                panel === "format" ? <FormatPanel project={project} /> :
                panel === "ai" ? <AiPanel project={project} /> :
                panel === "symbols" ? <SymbolsPanel project={project} /> :
                panel === "refs" ? <RefsPanel project={project} /> :
                panel === "comments" ? <CommentsPanel project={project} /> :
                panel === "spell" ? <SpellPanel project={project} /> :
                <SnippetsPanel />
              ) : panel === "snippets" ? <SnippetsPanel /> : (
                <div className="space-y-2 px-3 text-dim">
                  <p>Aucun projet ouvert.</p>
                  <button className="text-acc hover:underline" onClick={() => void pickAndOpenProject()}>Ouvrir un dossier…</button>
                </div>
              )}
              </LocalBoundary>
            </div>
          </aside>
        )}
        <main className={cx("relative flex min-h-0 min-w-0 flex-1 overflow-hidden", drop && "ring-2 ring-inset ring-acc")}>
          {/* La vue de démarrage recouvre les dossiers sans les fermer : leur éditeur et leur aperçu restent tels quels. */}
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden" ref={(el) => { if (el) { if (covered) el.setAttribute("inert", ""); else el.removeAttribute("inert"); } }}>
            <Suspense fallback={null}>{panes.map((r, i) => <LocalBoundary key={r} label="dossier ouvert"><Pane index={i} root={r} /></LocalBoundary>)}</Suspense>
          </div>
          {(panes.length === 0 || home) && <div className="absolute inset-0 z-10 flex bg-bg"><Welcome /></div>}
          {teamsOpen && <div className="absolute inset-0 z-20 flex bg-bg"><LocalBoundary label="équipes" onClose={closePages}><Suspense fallback={null}><TeamsPage /></Suspense></LocalBoundary></div>}
          {contactsOpen && <div className="absolute inset-0 z-20 flex bg-bg"><LocalBoundary label="contacts" onClose={closePages}><Suspense fallback={null}><ContactsPage /></Suspense></LocalBoundary></div>}
          {drop && <div className="pointer-events-none absolute inset-0 grid place-items-center bg-acc/10 text-lg">Déposez pour importer dans le dossier sélectionné</div>}
        </main>
      </div>
      <ProblemsPanel />
      <StatusBar />
      <Toasts />
      <LocalBoundary label="fenêtre" onClose={dismissModal}><Modals /></LocalBoundary>
      <SpellMenu />
      <NoticesPanel />
      <Suspense fallback={null}><Tour /></Suspense>
      <CommandPalette />
      <QuickOpen />
      <LocalBoundary label="présentation" onClose={() => useStore.setState({ presenting: false })}><Suspense fallback={null}><Presentation /></Suspense></LocalBoundary>
    </div>
  );
}
