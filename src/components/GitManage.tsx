import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { guard, moveProject, openExternal, renameBlocked, renameProject, revealFolder, openProjectAt, refreshGit, rememberAccount, saveSettingsPatch } from "../actions";
import { api, errMsg, type Repo } from "../api";
import { toast, useStore } from "../store";
import { Armed, Btn, cx } from "./ui";

export const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} Mo` : n > 0 ? `${Math.max(1, Math.round(n / 1024))} Ko` : "0 Ko");
const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const close = () => useStore.setState({ modal: null });

interface Local { root: string; size: number | null; busy: boolean; untracked: string[] | null }

function LocalTab() {
  const recent = useStore((s) => s.settings.recent_projects);
  const teams = useStore((s) => s.teams);
  const readOnly = useStore((s) => s.readOnly);
  const open = useStore((s) => s.projects);
  const [rows, setRows] = useState<Record<string, Local>>({});
  const set = (root: string, patch: Partial<Local>) => setRows((r) => ({ ...r, [root]: { ...(r[root] ?? { root, size: null, busy: false, untracked: null }), ...patch } }));
  const loadSize = useCallback((root: string) => api.gitRepoSize(root).then((n) => set(root, { size: n })).catch(() => set(root, { size: -1 })), []);
  useEffect(() => { for (const r of recent) void loadSize(r); }, [recent, loadSize]);

  const run = async (root: string, f: () => Promise<void>) => {
    set(root, { busy: true });
    try { await f(); } catch (e) { toast("error", errMsg(e)); }
    set(root, { busy: false });
    void loadSize(root);
    if (open[root]) void refreshGit(root);
  };

  if (recent.length === 0) return <p className="text-dim">Aucun projet récent. Ouvrez un dossier : il apparaîtra ici avec ses outils Git.</p>;
  return (
    <div className="space-y-2">
      <p className="text-[12px] text-dim">Tout se fait ici, sans aller sur github.com. Aucune de ces actions ne supprime vos fichiers de travail, sauf « Supprimer les fichiers non suivis » (irréversible, avec aperçu).</p>
      {recent.map((root) => {
        const r = rows[root] ?? { root, size: null, busy: false, untracked: null };
        const isRepo = r.size !== null && r.size > 0;
        return (
          <div key={root} className="rounded border border-line p-2.5">
            <div className="flex items-baseline gap-2">
              <span className="font-medium" data-no-i18n>{baseName(root)}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-dim" data-no-i18n>{root}</span>
              <span className="text-[11px] text-dim">{r.size === null ? "…" : isRepo ? `Git : ${fmtSize(r.size)}` : r.size === -1 ? "Introuvable" : "Pas de Git"}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Btn onClick={() => { close(); void openProjectAt(root); }}>Ouvrir</Btn>
              <Btn kind="ghost" title="Montre ce dossier dans l'Explorateur de fichiers" onClick={() => void revealFolder(root)}>Ouvrir l'emplacement</Btn>
              {!renameBlocked({ teams, readOnly }, root) && <Btn kind="ghost" title="Change le nom du dossier sur l'ordinateur et, si vous le voulez, du projet sur GitHub" onClick={() => void renameProject(root)}>Renommer…</Btn>}
              <Btn kind="ghost" title="Le range ailleurs sur l'ordinateur ; rien ne change sur GitHub" onClick={() => void moveProject(root)}>Déplacer…</Btn>
              {isRepo && (
                <>
                  <Btn disabled={r.busy} title="Compacte l'historique et efface les restes inutiles. Vos fichiers et versions ne changent pas." onClick={() => void run(root, async () => { const [a, b] = await api.gitMaintenance(root); toast("success", a > b ? `Nettoyé : ${fmtSize(a - b)} gagnés` : "Déjà propre"); })}>Nettoyer l'historique</Btn>
                  <Btn disabled={r.busy} title="Liste les fichiers que Git ne suit pas" onClick={() => void run(root, async () => set(root, { untracked: await api.gitCleanPreview(root) }))}>Fichiers non suivis…</Btn>
                  <Armed disabled={r.busy} label="Débrancher GitHub" armedLabel="Cliquer pour confirmer" onRun={() => run(root, async () => { await api.gitRemoveRemote(root); toast("success", "Projet débranché de GitHub (les fichiers et versions locales restent)"); })} />
                  <Armed disabled={r.busy} danger label="Supprimer l'historique Git…" armedLabel="Supprimer tout l'historique ?" onRun={() => run(root, async () => { await api.gitRemoveRepo(root); toast("success", "Historique Git supprimé ; vos fichiers sont intacts"); })} />
                </>
              )}
              <Btn disabled={r.busy} kind="ghost" title="Retire seulement de la liste des projets récents" onClick={() => void saveSettingsPatch({ recent_projects: recent.filter((x) => x !== root) })}>Retirer de la liste</Btn>
            </div>
            {r.untracked && (
              <div className="mt-2 rounded bg-raise p-2 text-[12px]">
                {r.untracked.length === 0 ? <span className="text-dim">Aucun fichier non suivi : rien à nettoyer.</span> : (
                  <>
                    <div className="mb-1 text-dim">{r.untracked.length} élément(s) que Git ne connaît pas (jamais enregistrés dans une version) :</div>
                    <ul className="mb-2 max-h-24 overflow-auto font-mono text-[11px]" data-no-i18n>{r.untracked.slice(0, 50).map((f) => <li key={f}>{f}</li>)}</ul>
                    <Armed danger disabled={r.busy} label="Supprimer les fichiers non suivis" armedLabel="Irréversible : confirmer" onRun={() => run(root, async () => { await api.gitCleanUntracked(root); set(root, { untracked: [] }); toast("success", "Fichiers non suivis supprimés"); })} />
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function RemoteTab({ pendingDelete }: { pendingDelete?: string }) {
  const user = useStore((s) => s.user);
  const online = useStore((s) => s.online);
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [q, setQ] = useState("");
  const [del, setDel] = useState<{ repo: Repo; typed: string } | null>(null);
  const load = useCallback(() => { setRepos(null); api.githubListRepos().then(setRepos).catch((e) => { toast("error", errMsg(e)); setRepos([]); }); }, []);
  useEffect(() => { if (user && online) load(); }, [user, online, load]);
  // La connexion a-t-elle déjà le droit de supprimer ? (null = on ne sait pas encore : GitHub décidera)
  const [canDelete, setCanDelete] = useState<boolean | null>(null);
  useEffect(() => { if (user && online) api.githubCanDelete().then(setCanDelete).catch(() => setCanDelete(null)); }, [user, online]);
  // Retour de l’autorisation : la confirmation du dépôt choisi s’ouvre d’elle-même.
  const reopened = useRef(false);
  useEffect(() => {
    if (reopened.current || !pendingDelete || !repos) return;
    const r = repos.find((x) => x.full_name === pendingDelete);
    if (r) { reopened.current = true; setDel({ repo: r, typed: "" }); }
  }, [pendingDelete, repos]);
  const askDelete = (r: Repo) => canDelete === false
    ? useStore.setState({ modal: { type: "login", extra: "delete_repo", thenDelete: r.full_name } })
    : setDel({ repo: r, typed: "" });
  const list = useMemo(() => (repos ?? []).filter((r) => r.full_name.toLowerCase().includes(q.toLowerCase())), [repos, q]);

  if (!user) return <div className="space-y-2"><p className="text-dim">Connectez-vous pour voir et gérer vos dépôts GitHub sans quitter l'application.</p><Btn kind="primary" onClick={() => useStore.setState({ modal: { type: "login" } })}>Se connecter à GitHub</Btn></div>;
  if (!online) return <p className="text-dim">Vous êtes hors ligne : la liste de vos dépôts GitHub reviendra avec la connexion.</p>;
  return (
    <div className="space-y-2">
      <div className="flex gap-1.5">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer vos dépôts…" className="min-w-0 flex-1 px-2 py-1.5" />
        <Btn onClick={load}>Actualiser</Btn>
        {canDelete === false && <Btn title="GitHub demande un droit supplémentaire pour supprimer un dépôt : une nouvelle connexion est nécessaire (une seule fois)" onClick={() => useStore.setState({ modal: { type: "login", extra: "delete_repo" } })}>Autoriser la suppression</Btn>}
      </div>
      <div className="max-h-[46vh] overflow-auto">
        {repos === null && <div className="text-dim">Chargement…</div>}
        {repos?.length === 0 && <div className="text-dim">Aucun dépôt.</div>}
        {list.map((r) => (
          <div key={r.full_name} className="border-b border-line/60 py-1.5">
            <div className="flex items-center gap-2">
              <button className="min-w-0 flex-1 truncate text-left hover:text-acc" title="Ouvrir sur github.com" onClick={() => void openExternal(r.html_url)} data-no-i18n>{r.full_name}</button>
              <span className="text-[11px] text-dim">{r.private ? "privé" : "public"}</span>
              <Btn onClick={async () => {
                const parent = await import("@tauri-apps/plugin-dialog").then((m) => m.open({ directory: true, title: "Cloner dans quel dossier ?" }));
                if (typeof parent !== "string") return;
                const root = await guard(() => api.githubClone(r.clone_url, parent));
                if (root) { close(); await rememberAccount(root, user.login); await openProjectAt(root); }
              }}>Cloner</Btn>
              {r.full_name.split("/")[0]!.toLowerCase() === user.login.toLowerCase()
                ? <Btn kind="ghost" className="text-bad" title={canDelete === false ? "GitHub demandera une seule fois l'autorisation de supprimer, puis la confirmation s'ouvrira" : undefined} onClick={() => askDelete(r)}>Supprimer…</Btn>
                : <span className="px-2 text-[11px] text-dim" title="Seul le propriétaire d'un dépôt peut le supprimer">pas le vôtre</span>}
            </div>
            {del?.repo.full_name === r.full_name && (
              <div className="mt-1.5 space-y-1.5 rounded bg-bad/10 p-2 text-[12px]">
                <div>Cette suppression est <b>définitive</b> sur GitHub (code, historique, issues). Pour confirmer, écrivez le nom du dépôt : <b data-no-i18n>{r.name}</b></div>
                <div className="flex gap-1.5">
                  <input autoFocus value={del.typed} onChange={(e) => setDel({ ...del, typed: e.target.value })} className="min-w-0 flex-1 px-2 py-1" data-no-i18n />
                  <Btn disabled={del.typed !== r.name} className="!bg-bad !text-white" onClick={() => void (async () => {
                    try { await api.githubDeleteRepo(r.full_name); toast("success", "Dépôt supprimé sur GitHub"); setDel(null); load(); } catch (e) { if (/autorisez-la/.test(errMsg(e))) setCanDelete(false); toast("error", errMsg(e)); }
                  })()}>Supprimer définitivement</Btn>
                  <Btn kind="ghost" onClick={() => setDel(null)}>Annuler</Btn>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function GitManageModal({ pendingDelete }: { pendingDelete?: string } = {}) {
  const [tab, setTab] = useState<"local" | "remote">(pendingDelete ? "remote" : "local");
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="max-h-[85vh] w-[760px] max-w-[95vw] overflow-auto rounded-lg border border-line bg-pane p-5 shadow-2xl" role="dialog" aria-label="Gérer Git et GitHub">
        <div className="mb-3 flex items-center">
          <h2 className="flex-1 text-[15px] font-semibold">Gérer Git et GitHub</h2>
          <button aria-label="Fermer" className="text-dim hover:text-fg" onClick={close}>✕</button>
        </div>
        <div className="mb-3 flex gap-3 text-[12px]">
          {([["local", "Sur cet ordinateur"], ["remote", "Mes dépôts GitHub"]] as const).map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={cx("border-b-2 pb-1", tab === k ? "border-acc text-fg" : "border-transparent text-dim")}>{l}</button>)}
        </div>
        {tab === "local" ? <LocalTab /> : <RemoteTab pendingDelete={pendingDelete} />}
      </div>
    </div>
  );
}
