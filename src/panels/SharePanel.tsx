import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errMsg, type Collaborator, type RepoInfo } from "../api";
import { deleteEntry, githubLogout, openExternal, rememberAccount, setPref, switchAccount } from "../actions";
import { accountOfProject } from "../lib/accounts";
import { askConfirm, toast, useStore, type Project } from "../store";
import { Avatar, Btn, Seg } from "../components/ui";

import { contactsOf, loginFromEmail, personName } from "../lib/people";
export { contactsOf };
/** Surnom d'un contact s'il existe, sinon l'identifiant. */
export const nickOf = (prefs: Record<string, unknown>, login: string) => personName(prefs, login, null, login);

const ROLE: Record<string, string> = { read: "Lecture", write: "Écriture", admin: "Admin" };

export function SharePanel({ project }: { project: Project }) {
  const root = project.root;
  const user = useStore((s) => s.user);
  const [info, setInfo] = useState<RepoInfo | null | undefined>(undefined);
  const [collabs, setCollabs] = useState<Collaborator[]>([]);
  const [inv, setInv] = useState({ name: "", role: "write" });
  const [error, setError] = useState<string | null>(null);
  const remote = project.git?.has_remote;
  const gitInfo = useStore((s) => s.info);
  const online = useStore((s) => s.online);
  const prefs = useStore((s) => s.settings.prefs);
  const accounts = useStore((s) => s.accounts);
  const projectLogin = accountOfProject(prefs, root);
  const contacts = contactsOf(prefs);
  const [newC, setNewC] = useState({ login: "", nick: "" });

  const load = useCallback(async () => {
    setError(null);
    if (!user || !remote || !online) { setInfo(null); setCollabs([]); return; }
    try {
      const i = await api.githubRepoInfo(root);
      setInfo(i);
      setCollabs(i ? await api.githubCollaborators(root) : []);
    } catch (e) { setInfo(null); setError(errMsg(e)); }
  }, [root, user, remote, online]);
  useEffect(() => { void load(); }, [load]);

  const act = async (f: () => Promise<unknown>, ok?: string) => {
    try { await f(); if (ok) toast("success", ok); await load(); } catch (e) { toast("error", errMsg(e)); }
  };

  if (gitInfo && !gitInfo.git) {
    return <div className="px-3 text-dim">Le partage a besoin de Git, introuvable sur cet ordinateur. Le reste de l'application fonctionne normalement en local.</div>;
  }
  if (!online) {
    return <div className="px-3 text-dim">Vous êtes hors ligne. Le partage reprendra dès que la connexion reviendra ; en attendant, tout reste enregistré sur votre ordinateur.</div>;
  }
  if (!user) {
    return (
      <div className="space-y-3 px-3">
        <p className="text-dim">Connectez-vous à GitHub pour publier ce projet, voir qui y a accès et inviter des collaborateurs.</p>
        <Btn kind="primary" onClick={() => useStore.setState({ modal: { type: "login" } })}>Se connecter à GitHub</Btn>
        <p className="text-[11px] text-dim">Sans compte, le projet reste 100 % local et privé sur votre ordinateur.</p>
      </div>
    );
  }
  return (
    <div className="space-y-4 px-3 pb-6">
      <div className="space-y-2 rounded-lg bg-raise p-3">
        <div className="flex items-center gap-3">
          <Avatar size={36} src={user.avatar_url} name={user.name} />
          <div className="min-w-0 flex-1"><div className="truncate" data-no-i18n>{user.name}</div><div className="text-[11px] text-dim" data-no-i18n>@{user.login}</div></div>
          <Btn kind="ghost" title="Efface ce compte de cet ordinateur (les autres comptes restent connectés)" onClick={() => void githubLogout(user.login)}>Déconnexion</Btn>
        </div>
        <div className="flex gap-1.5">
          <select value={user.login} onChange={(e) => e.target.value === "__add" ? useStore.setState({ modal: { type: "login" } }) : void switchAccount(e.target.value)} className="min-w-0 flex-1 px-1 py-1 text-[12px]" aria-label="Changer de compte GitHub">
            {accounts.map((a) => <option key={a.login} value={a.login} data-no-i18n>{a.name !== a.login ? `${a.name} (@${a.login})` : `@${a.login}`}</option>)}
            <option value="__add">Ajouter un autre compte…</option>
          </select>
        </div>
        <label className="flex items-center gap-2 text-[12px]" title="À chaque ouverture de ce projet, Typhive passera automatiquement sur ce compte">
          <input type="checkbox" checked={projectLogin?.toLowerCase() === user.login.toLowerCase()} onChange={(e) => void rememberAccount(root, e.target.checked ? user.login : null)} />
          Utiliser ce compte pour ce projet
        </label>
        {projectLogin && projectLogin.toLowerCase() !== user.login.toLowerCase() && <div className="text-[11px] text-warn">Ce projet est associé à <span data-no-i18n>@{projectLogin}</span> : <button className="underline" onClick={() => void switchAccount(projectLogin)}>passer sur ce compte</button></div>}
      </div>

      {!remote || info === null ? (
        <div className="space-y-2 rounded border border-line p-3">
          <div className="font-medium">Ce dossier n'est pas sur GitHub</div>
          <p className="text-dim">{error ?? "Publiez-le en privé (vous seul y accédez) ou en public, puis invitez qui vous voulez."}</p>
          <Btn kind="primary" onClick={() => useStore.setState({ modal: { type: "publish", root } })}>Publier sur GitHub…</Btn>
        </div>
      ) : info === undefined ? <div className="text-dim">Chargement…</div> : (
        <>
          <div className="space-y-2 rounded-lg bg-raise p-3">
            <div className="text-[11px] text-dim">Visibilité du dépôt</div>
            <Seg value={info.private ? "private" : "public"} onChange={(v) => {
              void (async () => {
                if (v === "public" && !(await askConfirm({ title: "Rendre public", message: "Tout le monde pourra lire ce dépôt, y compris son historique.", confirm: "Rendre public", danger: true }))) return;
                await act(() => api.githubSetVisibility(root, v === "private"), v === "private" ? "Dépôt privé : seuls les collaborateurs y accèdent" : "Dépôt public");
              })();
            }} options={[["private", "Privé"], ["public", "Public"]]} />
            <button className="block truncate text-[11px] text-acc hover:underline" onClick={() => void openExternal(info.html_url)}>{info.owner}/{info.name}</button>
            <div className="flex gap-1">
              <Btn onClick={() => { void navigator.clipboard?.writeText(info.html_url).then(() => toast("success", "Lien copié")); }}>Copier le lien du dépôt</Btn>
              <Btn kind="ghost" onClick={() => void openExternal(info.html_url)}>Ouvrir</Btn>
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] text-dim">Collaborateurs ({collabs.filter((c) => !c.pending).length})</div>
            {collabs.map((c) => (
              <div key={c.login + c.pending} className="flex items-center gap-2 border-b border-line/60 py-1.5">
                <Avatar src={c.avatar_url} name={c.login} />
                <div className="min-w-0 flex-1"><div className="truncate"><span data-no-i18n>{nickOf(prefs, c.login)}</span>{nickOf(prefs, c.login) !== c.login && <span className="text-[11px] text-dim" data-no-i18n> @{c.login}</span>}{c.login === user.login && <span className="text-dim"> (vous)</span>}</div>{c.pending && <div className="text-[11px] text-warn">Invitation en attente</div>}</div>
                {c.login === user.login ? <span className="text-[11px] text-dim">{ROLE[c.role]}</span> : (
                  <>
                    {info.personal ? <span className="text-[11px] text-dim" title="Sur un dépôt personnel, GitHub ne propose qu'un seul rôle : lecture et écriture.">Lecture et écriture</span> : <select value={c.role} disabled={c.pending} onChange={(e) => void act(() => api.githubInvite(root, c.login, e.target.value), "Rôle mis à jour")} className="py-0.5 text-[11px]">
                      {Object.entries(ROLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>}
                    <button title={c.pending ? "Annuler l'invitation" : "Retirer l'accès"} className="text-dim hover:text-bad"
                      onClick={() => void (async () => { if (await askConfirm({ title: c.pending ? "Annuler l'invitation" : "Retirer l'accès", message: `${c.login} n'aura plus accès à ce dépôt.`, confirm: "Retirer", danger: true })) await act(() => (c.pending && c.invitation_id ? api.githubCancelInvitation(root, c.invitation_id) : api.githubRemoveCollaborator(root, c.login)), "Accès retiré"); })()}>✕</button>
                  </>
                )}
              </div>
            ))}
          </div>

          <div className="space-y-2 rounded-lg border border-line p-3">
            <div className="text-[12px] font-medium">Inviter quelqu'un</div>
            {contacts.length > 0 && (
              <select value="" onChange={(e) => e.target.value && setInv({ ...inv, name: e.target.value })} className="w-full px-1 py-1 text-[12px]">
                <option value="">Choisir dans mes contacts…</option>
                {contacts.map((c) => <option key={c.login} value={c.login} data-no-i18n>{c.nick} (@{c.login})</option>)}
              </select>
            )}
            <input value={inv.name} onChange={(e) => setInv({ ...inv, name: e.target.value })} placeholder="Identifiant GitHub (ex. mbenali)" className="w-full px-2 py-1.5 text-[12px]" />
            <div className="flex flex-wrap gap-1.5">
              {!info.personal && <select value={inv.role} onChange={(e) => setInv({ ...inv, role: e.target.value })} className="px-1 text-[12px]">{Object.entries(ROLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
              <Btn kind="primary" className="min-w-0 flex-1" disabled={!inv.name.trim()} onClick={() => void act(async () => { const pending = await api.githubInvite(root, inv.name, info.personal ? "write" : inv.role); setInv({ ...inv, name: "" }); toast("success", pending ? "Invitation envoyée : la personne doit l'accepter" : "Accès mis à jour"); })}>Envoyer l'invitation</Btn>
            </div>
            <Btn kind="ghost" onClick={() => { void navigator.clipboard?.writeText(`Bonjour ! Je t'invite sur mon projet Typst « ${info.name} » : ${info.html_url}\nCrée un compte GitHub gratuit, envoie-moi ton identifiant, et je t'ajoute.`).then(() => toast("success", "Message d'invitation copié")); }}>Copier un message d'invitation (si la personne n'a pas encore de compte)</Btn>
            {info.personal
              ? <div className="text-[11px] text-dim">Ce dépôt appartient à votre compte personnel : GitHub n'y propose qu'un seul rôle, « lecture et écriture ». Pour choisir Lecture seule ou Admin, il faut placer le dépôt dans une organisation GitHub (gratuite).</div>
              : <div className="text-[11px] text-dim">Lecture : voir. Écriture : modifier et envoyer. Admin : gérer les accès.</div>}
          </div>

          <div className="space-y-2 rounded-lg border border-line p-3">
            <div className="text-[12px] font-medium">Mes contacts</div>
            {contacts.length === 0 && <div className="text-[11px] text-dim">Ajoutez vos collègues une fois : leur surnom s'affichera partout (collaborateurs, historique) et vous pourrez les inviter en un clic.</div>}
            {contacts.map((c) => (
              <div key={c.login} className="flex items-center gap-1.5">
                <input defaultValue={c.nick} data-no-i18n onBlur={(e) => void setPref("contacts", contacts.map((x) => (x.login === c.login ? { ...x, nick: e.target.value.trim() || x.login } : x)))} className="min-w-0 flex-1 px-2 py-1 text-[12px]" />
                <span className="text-[11px] text-dim" data-no-i18n>@{c.login}</span>
                <button title="Retirer des contacts" className="text-dim hover:text-bad" onClick={() => void setPref("contacts", contacts.filter((x) => x.login !== c.login))}>✕</button>
              </div>
            ))}
            <div className="flex gap-1.5">
              <input value={newC.nick} onChange={(e) => setNewC({ ...newC, nick: e.target.value })} placeholder="Surnom (ex. Léa)" className="min-w-0 flex-1 px-2 py-1 text-[12px]" />
              <input value={newC.login} onChange={(e) => setNewC({ ...newC, login: e.target.value })} placeholder="Identifiant GitHub" className="min-w-0 flex-1 px-2 py-1 text-[12px]" />
              <Btn disabled={!newC.login.trim()} onClick={() => { const login = newC.login.trim().replace(/^@/, ""); if (contacts.some((x) => x.login.toLowerCase() === login.toLowerCase())) return toast("error", "Ce contact existe déjà."); void setPref("contacts", [...contacts, { login, nick: newC.nick.trim() || login }]); setNewC({ login: "", nick: "" }); }}>Ajouter</Btn>
            </div>
          </div>
        </>
      )}
      <SharedFiles root={root} collabs={collabs} />
    </div>
  );
}

type Act = { path: string; status: string; author: string; email: string; date: string };
const FILT: [string, string][] = [["all", "Tous"], ["mine", "Modifiés par moi"], ["others", "Par d'autres"], ["new", "Nouveaux"], ["deleted", "Supprimés"]];

/** Fichiers du projet avec le dernier auteur : qui a ajouté, modifié ou supprimé quoi, et quand. */
function SharedFiles({ root, collabs }: { root: string; collabs: Collaborator[] }) {
  const [acts, setActs] = useState<Act[] | null>(null);
  const [filter, setFilter] = useState("all");
  const tree = useStore((s) => s.projects[root]?.tree);
  const files = useMemo(() => (tree ?? []).filter((e) => !e.is_dir).map((e) => e.path), [tree]);
  const gitFiles = useStore((s) => s.projects[root]?.git?.files);
  const prefs = useStore((s) => s.settings.prefs);
  const user = useStore((s) => s.user);
  useEffect(() => { void api.gitFileActivity(root, 300).then(setActs).catch(() => setActs([])); }, [root, gitFiles]);
  const rows = (() => {
    if (!acts) return [];
    const byPath = new Map<string, Act[]>();
    for (const a of acts) (byPath.get(a.path) ?? byPath.set(a.path, []).get(a.path)!).push(a);
    const exist = new Set(files);
    const out: { path: string; last: Act; first: Act; exists: boolean; dirty: boolean }[] = [];
    for (const [path, list] of byPath) out.push({ path, last: list[0]!, first: list[list.length - 1]!, exists: exist.has(path), dirty: !!gitFiles?.some((f) => f.path === path) });
    return out.sort((a, b) => b.last.date.localeCompare(a.last.date));
  })();
  const me = (a: Act) => a.author === user?.name || a.author === user?.login || (!!user && loginFromEmail(a.email)?.toLowerCase() === user.login.toLowerCase());
  const shown = rows.filter((r) => {
    if (filter === "mine") return r.exists && me(r.last);
    if (filter === "others") return r.exists && !me(r.last);
    if (filter === "new") return r.exists && r.first.status === "A" && Date.now() - Date.parse(r.first.date) < 7 * 864e5;
    if (filter === "deleted") return !r.exists || r.last.status === "D";
    return true;
  });
  const when = (d: string) => new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return (
    <div className="space-y-2 rounded-lg border border-line p-3">
      <div className="text-[12px] font-medium">Fichiers partagés ({collabs.filter((c) => !c.pending).length || 1} personne{collabs.length > 1 ? "s" : ""} avec accès)</div>
      <div className="flex flex-wrap gap-1">{FILT.map(([k, l]) => <button key={k} onClick={() => setFilter(k)} className={"rounded px-1.5 py-0.5 text-[11px] " + (filter === k ? "bg-acc/20 text-fg" : "text-dim hover:text-fg")}>{l}</button>)}</div>
      {acts === null ? <div className="text-dim">Chargement…</div> : shown.length === 0 ? <div className="text-[11px] text-dim">Rien à afficher pour ce filtre.</div> : shown.slice(0, 80).map((r) => (
        <div key={r.path} className="group flex items-center gap-1.5 border-b border-line/60 py-1">
          <div className="min-w-0 flex-1">
            <div className={"truncate " + (r.exists ? "" : "line-through text-dim")} data-no-i18n>{r.path}</div>
            <div className="text-[11px] text-dim">{!r.exists || r.last.status === "D" ? "Supprimé" : r.last.status === "A" ? "Ajouté" : "Modifié"} par <span data-no-i18n>{me(r.last) ? "moi" : personName(prefs, r.last.author, r.last.email)}</span> · {when(r.last.date)}{r.dirty ? " · modifications locales non envoyées" : ""}</div>
          </div>
          {r.exists && <button title="Supprimer pour tout le monde" className="text-dim opacity-0 hover:text-bad group-hover:opacity-100" onClick={() => void deleteEntry(root, r.path)}>✕</button>}
        </div>
      ))}
      <div className="text-[11px] text-dim">Un fichier supprimé reste récupérable dans l'historique des versions. La suppression est envoyée aux autres à la prochaine synchronisation.</div>
    </div>
  );
}
