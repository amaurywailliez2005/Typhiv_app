import { t } from "../i18n";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { sideBySide, type Row } from "../lib/linediff";
import {
  afterLogin, rememberAccount, createFromTemplate, createProjectNamed, gitCreateTag, guard, loadTeams, openExternal, openProjectAt, publishToTeam, refreshGit, saveAsTemplate, saveSettingsPatch, setIdentity,
} from "../actions";
import { repoNameFrom } from "../lib/team";
import { api, errMsg, type DeviceCode, type ExtraAccess, type LoginEvent, type Repo, type TemplateInfo } from "../api";
import { toast, useStore } from "../store";
import { Btn, Field, cx, timeAgo } from "./ui";
import { isUniId, prettyName, uniId } from "../lib/universe";
import { PasteImageModal } from "./PasteImageModal";
import { TemplateMenu } from "./TemplateMenu";
import { CleanCommentsModal } from "../panels/CommentsPanel";
import { SettingsModal } from "./SettingsModal";
import { HelpModal } from "./HelpModal";
import { MyTemplates } from "./MyTemplates";
import { ToolsModal } from "./ToolsModal";
import { ReadyModal } from "./ReadyModal";
import { GitManageModal } from "./GitManage";
import { Dialog, closeModal } from "./Dialog";
import { DiscussionModal } from "./Discussion";
import { SubteamModal } from "./TeamAdmin";
import { TeamTemplateModal } from "./TeamTemplates";
import { canEnter } from "../lib/team-tree";
import { subLabel } from "../lib/discussions";

const close = closeModal;

export function Modals() {
  const modal = useStore((s) => s.modal);
  if (!modal) return null;
  switch (modal.type) {
    case "prompt": return <PromptModal m={modal} />;
    case "confirm": return <ConfirmModal m={modal} />;
    case "choice": return <ChoiceModal m={modal} />;
    case "login": return <LoginModal extra={modal.extra} thenDelete={modal.thenDelete} />;
    case "git-manage": return <GitManageModal pendingDelete={modal.pendingDelete} />;
    case "welcome-new": return <NewProjectModal initialTpl={modal.tpl} team={modal.team} sub={modal.sub} />;
    case "clone": return <CloneModal initial={modal.url} />;
    case "identity": return <IdentityModal then={modal.then} />;
    case "compare": return <CompareModal root={modal.root} a={modal.a} b={modal.b} />;
    case "diff": return <DiffModal root={modal.root} path={modal.path} staged={modal.staged} />;
    case "settings": return <SettingsModal onClose={close} />;
    case "paste-image": return <PasteImageModal m={modal} onClose={close} />;
    case "clean-comments": return <CleanCommentsModal root={modal.root} onClose={close} />;
    case "team-template": return <TeamTemplateModal org={modal.org} sub={modal.sub} tpl={modal.tpl} />;
    case "subteam": return <SubteamModal org={modal.org} sub={modal.sub} parent={modal.parent} />;
    case "help": return <HelpModal onClose={close} />;
    case "my-templates": return <MyTemplates />;
    case "save-template": return <SaveTemplateModal root={modal.root} />;
    case "tools": return <ToolsModal root={modal.root} onClose={close} />;
    case "ready": return <ReadyModal root={modal.root} onClose={close} />;
    case "tag": return <TagModal root={modal.root} commit={modal.commit} />;
    case "publish": return <PublishModal root={modal.root} owner={modal.owner} sub={modal.sub} />;
    case "discussion": return <DiscussionModal org={modal.org} sub={modal.sub} number={modal.number} />;
  }
}

function PromptModal({ m }: { m: Extract<NonNullable<ReturnType<typeof useStore.getState>["modal"]>, { type: "prompt" }> }) {
  const [v, setV] = useState(m.initial);
  const done = (r: string | null) => { close(); m.resolve(r); };
  return (
    <Dialog title={m.title} onClose={() => done(null)}>
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) done(v.trim()); }} className="space-y-3">
        <Field label={m.label}><input autoFocus value={v} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setV(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <div className="flex justify-end gap-2"><Btn type="button" kind="ghost" onClick={() => done(null)}>Annuler</Btn><Btn type="submit" kind="primary" disabled={!v.trim()}>{m.confirm}</Btn></div>
      </form>
    </Dialog>
  );
}

function ConfirmModal({ m }: { m: Extract<NonNullable<ReturnType<typeof useStore.getState>["modal"]>, { type: "confirm" }> }) {
  const done = (r: boolean) => { close(); m.resolve(r); };
  return (
    <Dialog title={m.title} onClose={() => done(false)}>
      <p className="mb-4 text-dim">{m.message}</p>
      <div className="flex justify-end gap-2"><Btn kind="ghost" onClick={() => done(false)}>{m.cancel ?? "Annuler"}</Btn><Btn autoFocus kind={m.danger ? "danger" : "primary"} onClick={() => done(true)}>{m.confirm}</Btn></div>
    </Dialog>
  );
}

function ChoiceModal({ m }: { m: Extract<NonNullable<ReturnType<typeof useStore.getState>["modal"]>, { type: "choice" }> }) {
  const done = (r: string | null) => { close(); m.resolve(r); };
  return (
    <Dialog title={m.title} onClose={() => done(null)}>
      <p className="mb-4 whitespace-pre-line text-dim">{m.message}</p>
      <div className="flex flex-wrap justify-end gap-2">
        {m.options.map((o, i) => (
          <Btn key={o.id} autoFocus={i === m.options.length - 1} kind={o.kind ?? "ghost"} onClick={() => done(o.id)}>{o.label}</Btn>
        ))}
      </div>
    </Dialog>
  );
}

function LoginModal({ extra, thenDelete }: { extra?: ExtraAccess; thenDelete?: string }) {
  const settings = useStore((s) => s.settings);
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [clientId, setClientId] = useState(settings.github_client_id ?? "");
  const [token, setToken] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"device" | "token">("device");
  const builtin = useStore((st) => st.info?.client_id_builtin ?? false);

  useEffect(() => {
    const un = listen<LoginEvent>("github-login", (e) => {
      const p = e.payload;
      if (p.status === "done" && p.user) { useStore.setState({ user: p.user, modal: extra === "delete_repo" ? { type: "git-manage", pendingDelete: thenDelete } : null }); toast("success", extra === "admin:org" ? "C'est autorisé : vous pouvez maintenant gérer l'équipe." : `Connecté en tant que ${p.user.login}`); void afterLogin(); }
      else if (p.status !== "cancelled") { setCode(null); setErr(p.status === "expired" ? "Le code a expiré, recommencez." : p.error ?? "Échec de la connexion"); }
    });
    return () => { void un.then((f) => f()); void api.githubLoginCancel().catch(() => {}); };
  }, []);

  const start = async () => {
    setErr(null);
    if (!useStore.getState().online) return setErr("Vous êtes hors ligne : la connexion à GitHub a besoin d'internet.");
    try {
      if (clientId.trim() !== (settings.github_client_id ?? "")) await saveSettingsPatch({ github_client_id: clientId.trim() || null });
      const c = await api.githubLoginStart(extra);
      setCode(c);
      void openExternal(c.verification_uri);
    } catch (e) { setErr(errMsg(e)); }
  };
  const tokenLogin = async () => {
    setErr(null);
    try { const u = await api.githubTokenLogin(token.trim()); useStore.setState({ user: u, modal: null }); toast("success", `Connecté en tant que ${u.login}`); void afterLogin(); }
    catch (e) { setErr(errMsg(e)); }
  };

  return (
    <Dialog title="Se connecter à GitHub">
      <div className="mb-3 flex gap-3 text-[12px]">
        {(["device", "token"] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={cx("border-b-2 pb-1", tab === t ? "border-acc text-fg" : "border-transparent text-dim")}>{t === "device" ? "Par le navigateur" : "Jeton d'accès"}</button>)}
      </div>
      {tab === "device" ? (
        code ? (
          <div className="space-y-3 text-center">
            <p className="text-dim">Saisissez ce code sur la page GitHub qui vient de s'ouvrir :</p>
            <div className="select-all rounded bg-raise py-3 font-mono text-2xl tracking-widest" data-no-i18n>{code.user_code}</div>
            <Btn onClick={() => { void navigator.clipboard?.writeText(code.user_code).then(() => toast("success", "Code copié")).catch(() => toast("error", "Copie impossible : sélectionnez le code et faites Ctrl+C")); }}>Copier le code</Btn>
            <button className="text-acc hover:underline" onClick={() => void openExternal(code.verification_uri)}>{code.verification_uri}</button>
            <p className="text-[11px] text-dim">En attente de votre validation…</p>
            <Btn kind="ghost" onClick={() => { void api.githubLoginCancel(); setCode(null); }}>Annuler</Btn>
          </div>
        ) : (
          <div className="space-y-3">
            {builtin ? (
              <p className="text-[12px] text-dim">Un navigateur va s'ouvrir : GitHub vous demandera de confirmer un code. Aucun mot de passe n'est saisi dans Typhive.</p>
            ) : (
              <>
                <Field label="Client ID de votre OAuth App GitHub (Device Flow activé)">
                  <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Ov23li…" className="w-full px-2 py-1.5 font-mono" />
                </Field>
                <p className="text-[11px] text-dim">À créer une fois sur github.com → Settings → Developer settings → OAuth Apps (cochez « Enable Device Flow »). Il n'y a aucun secret à renseigner.</p>
              </>
            )}
            <Btn kind="primary" disabled={!builtin && !clientId.trim() && !settings.github_client_id} onClick={() => void start()}>Continuer avec GitHub</Btn>
          </div>
        )
      ) : (
        <div className="space-y-3">
          <Field label="Personal Access Token (droit « repo »)"><input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="ghp_… ou github_pat_…" className="w-full px-2 py-1.5 font-mono" /></Field>
          <Btn kind="primary" disabled={!token.trim()} onClick={() => void tokenLogin()}>Se connecter</Btn>
          <p className="text-[11px] text-dim">Le jeton est gardé dans le trousseau de votre système.</p>
        </div>
      )}
      {err && <p className="mt-3 text-bad">{err}</p>}
    </Dialog>
  );
}

/** Choix « Où ? » : seulement sur cet ordinateur, ou dans une équipe (le projet y est envoyé, en privé). */
function TeamChoice({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const user = useStore((s) => s.user);
  const teamsData = useStore((s) => s.teams);
  const teams = teamsData?.teams ?? [];
  const online = useStore((s) => s.online);
  useEffect(() => { if (user) void loadTeams(false); }, [user]);
  if (!user || (!teams.length && !value)) return null;
  const names = teams.map((x) => x.login);
  if (value && !names.some((n) => n.toLowerCase() === value.toLowerCase())) names.push(value);
  return (
    <Field label="Où ?">
      <select value={value} onChange={(e) => onChange(e.target.value)} className="w-full px-2 py-1.5">
        <option value="">Sur cet ordinateur seulement</option>
        {names.map((n) => <option key={n} value={n} disabled={!online} data-no-i18n>{t("Dans l'équipe {org}", { org: n })}</option>)}
      </select>
      {value && <div className="mt-1 text-[11px] text-dim">{online ? t("Le projet est créé sur votre ordinateur puis envoyé dans l'équipe « {org} », en privé : tous ses membres le verront.", { org: value }) : "Hors ligne : le projet sera seulement créé sur cet ordinateur. Vous pourrez l'envoyer dans l'équipe plus tard (panneau Git → Publier sur GitHub)."}</div>}
    </Field>
  );
}

/** Sous-équipe à qui confier le projet (seulement si l'équipe en a dont on est membre). */
function SubChoice({ org, value, onChange }: { org: string; value: string; onChange: (v: string) => void }) {
  const teams = useStore((s) => s.teams);
  const team = teams?.teams.find((x) => x.login.toLowerCase() === org.toLowerCase());
  const subs = (team?.subteams ?? []).filter(canEnter);
  if (!subs.length && !value) return null;
  return (
    <Field label="Sous-équipe">
      <select value={value} onChange={(e) => onChange(e.target.value)} className="w-full px-2 py-1.5">
        <option value="">Aucune : toute l'équipe</option>
        {subs.map((s) => <option key={s.slug} value={s.slug} data-no-i18n>{subLabel(s)}</option>)}
        {value && !subs.some((s) => s.slug === value) && <option value={value} data-no-i18n>{value}</option>}
      </select>
      {value && <div className="mt-1 text-[11px] text-dim">{team?.everyone_sees_all === false ? "Seuls les membres de cette sous-équipe (et les administrateurs de l'équipe) verront ce projet et pourront le modifier." : "Les membres de cette sous-équipe pourront modifier ce projet. Selon les réglages de l'équipe sur GitHub, les autres membres peuvent aussi le voir."}</div>}
    </Field>
  );
}

function NewProjectModal({ initialTpl, team, sub: sub0 }: { initialTpl?: string; team?: string; sub?: string }) {
  const [name, setName] = useState("");
  const [where, setWhere] = useState(team ?? "");
  const [sub, setSub] = useState(sub0 ?? "");
  const [parent, setParent] = useState("");
  const [tpls, setTpls] = useState<TemplateInfo[]>([]);
  const [tpl, setTpl] = useState(initialTpl ?? "");
  const [menu, setMenu] = useState<{ x: number; y: number; t: TemplateInfo } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [extra, setExtra] = useState<TemplateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const online = useStore((s) => s.online);
  // Modèle du catalogue de Typst choisi depuis la page de démarrage : il n'est pas dans la liste locale, on ajoute sa carte.
  useEffect(() => {
    if (!initialTpl || !isUniId(initialTpl)) return;
    let alive = true;
    void api.universeList().then(async (c) => {
      const u = c.items.find((x) => uniId(x) === initialTpl);
      if (!u || !alive) return;
      setExtra({ id: initialTpl, name: prettyName(u.name), description: u.description, source: `Typst Universe · v${u.version}`, preview: null, author: null });
      const img = await api.universeThumb(u.name, u.version).catch(() => null);
      if (img && alive) setExtra((e) => (e ? { ...e, preview: img } : e));
    }).catch(() => {});
    return () => { alive = false; };
  }, [initialTpl]);
  useEffect(() => {
    void api.defaultProjectsDir().then(setParent).catch(() => {});
    void api.templateList().then(setTpls).catch(() => {});
    if (online) {
      setRefreshing(true);
      const ofTeams = useStore.getState().user ? api.teamTemplatesRefresh().catch(() => {}) : null;
      void Promise.all([api.templateRefresh().catch(() => {}), ofTeams]).then(() => api.templateList().then(setTpls)).catch(() => {}).finally(() => setRefreshing(false));
    }
  }, [online]);
  const pick = async () => { const d = await openDialog({ directory: true, title: t("Dossier parent") }); if (typeof d === "string") setParent(d); };
  const cards: TemplateInfo[] = [{ id: "", name: "Projet vide", description: "Une page A4 et un titre, rien d'autre.", source: "", preview: null, author: null }, ...(extra ? [extra] : []), ...tpls];
  const remove = async (id: string) => { await api.templateDelete(id).catch((e) => toast("error", errMsg(e))); setTpls(await api.templateList()); if (tpl === id) setTpl(""); };
  return (
    <Dialog title="Nouveau projet" wide>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void (async () => {
        setBusy(true);
        try {
          const root = await (tpl ? createFromTemplate(tpl, parent, name.trim()) : createProjectNamed(parent, name.trim()));
          if (!root) return;
          close();
          if (where && useStore.getState().online) await publishToTeam(root, where, name.trim(), sub || null);
        } finally { setBusy(false); }
      })(); }}>
        <Field label="Nom du projet"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <TeamChoice value={where} onChange={(v) => { setWhere(v); setSub(""); }} />
        {where && <SubChoice org={where} value={sub} onChange={setSub} />}
        {where && name.trim() && repoNameFrom(name.trim()) !== name.trim() && <div className="-mt-2 text-[11px] text-dim" data-no-i18n>{t("Nom sur GitHub : {name}", { name: repoNameFrom(name.trim()) })}</div>}
        <div>
          <div className="mb-1 flex items-center text-[12px] text-dim">Modèle{refreshing && <span className="ml-2">· mise à jour de la liste…</span>}</div>
          <div className="grid max-h-56 grid-cols-2 gap-2 overflow-auto sm:grid-cols-3" role="radiogroup" aria-label="Modèle">
            {cards.map((c) => (
              <div key={c.id} role="radio" onContextMenu={(e) => { if (!c.id) return; e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, t: c }); }} aria-checked={tpl === c.id} tabIndex={0} onClick={() => setTpl(c.id)} onKeyDown={(e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), setTpl(c.id))}
                className={cx("group relative cursor-pointer rounded border p-2 text-left", tpl === c.id ? "border-acc bg-acc/10" : "border-line hover:bg-raise")}>
                {c.preview && <img src={c.preview} alt="" className="mb-1 h-20 w-full rounded bg-white object-contain" />}
                <div className="text-[12px] font-medium" data-no-i18n={c.id && !c.id.startsWith("bundled:") ? "" : undefined}>{c.name}</div>
                <div className="line-clamp-2 text-[11px] text-dim" data-no-i18n={c.id && !c.id.startsWith("bundled:") ? "" : undefined}>{c.description}</div>
                {c.id && c.source && <div className="mt-0.5 text-[10px] text-dim" data-no-i18n>{c.source === "Inclus" || c.source === "Mes modèles" ? t(c.source) : c.source}</div>}
                {c.id.startsWith("mine:") && <button type="button" title="Supprimer ce modèle" className="absolute right-1 top-1 hidden text-dim hover:text-bad group-hover:block" onClick={(e) => { e.stopPropagation(); void remove(c.id); }}>✕</button>}
              </div>
            ))}
          </div>
        </div>
        <Field label="Emplacement"><div className="flex gap-1"><input value={parent} onChange={(e) => setParent(e.target.value)} className="min-w-0 flex-1 px-2 py-1.5 font-mono text-[12px]" /><Btn type="button" onClick={() => void pick()}>Parcourir…</Btn></div></Field>
        <div className="flex justify-end gap-2"><Btn type="button" kind="ghost" onClick={close}>Annuler</Btn><Btn type="submit" kind="primary" disabled={!name.trim() || !parent || busy}>{busy ? (isUniId(tpl) ? "Téléchargement du modèle…" : "Création…") : "Créer"}</Btn></div>
      </form>
      {menu && <TemplateMenu menu={menu} onClose={() => setMenu(null)} onUse={(t) => setTpl(t.id)} onChanged={() => { void api.templateList().then(setTpls); if (menu.t.id === tpl) setTpl(""); }} />}
    </Dialog>
  );
}

function SaveTemplateModal({ root }: { root: string }) {
  const [name, setName] = useState(useStore.getState().projects[root]?.name ?? "");
  const [desc, setDesc] = useState("");
  return (
    <Dialog title="Enregistrer comme modèle">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); close(); void saveAsTemplate(root, name.trim(), desc); }}>
        <p className="text-[12px] text-dim">Les fichiers du projet (sans l'historique Git) serviront de point de départ aux futurs projets. Dans les fichiers .typ, écrivez {"{{name}}"} là où le nom du projet doit apparaître.</p>
        <Field label="Nom du modèle"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <Field label="Description (facultatif)"><input value={desc} onChange={(e) => setDesc(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <div className="flex justify-end gap-2"><Btn type="button" kind="ghost" onClick={close}>Annuler</Btn><Btn type="submit" kind="primary" disabled={!name.trim()}>Enregistrer</Btn></div>
      </form>
    </Dialog>
  );
}

function CloneModal({ initial }: { initial?: string }) {
  const user = useStore((s) => s.user);
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [q, setQ] = useState("");
  const [url, setUrl] = useState(initial ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (user) api.githubListRepos().then(setRepos).catch((e) => { toast("error", errMsg(e)); setRepos([]); }); }, [user]);
  const clone = async (cloneUrl: string) => {
    const parent = await openDialog({ directory: true, title: t("Cloner dans quel dossier ?") });
    if (typeof parent !== "string") return;
    setBusy(true);
    const root = await guard(() => api.githubClone(cloneUrl, parent));
    setBusy(false);
    if (root) { close(); const u = useStore.getState().user; if (u) await rememberAccount(root, u.login); await openProjectAt(root); }
  };
  const list = (repos ?? []).filter((r) => r.full_name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Dialog title="Cloner un dépôt GitHub" wide>
      <div className="space-y-3">
        <div className="flex gap-1"><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/utilisateur/projet.git" className="min-w-0 flex-1 px-2 py-1.5" /><Btn kind="primary" disabled={!url.trim() || busy} onClick={() => void clone(url.trim())}>Cloner</Btn></div>
        {user ? (
          <>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer vos dépôts…" className="w-full px-2 py-1.5" />
            <div className="max-h-72 overflow-auto">
              {repos === null && <div className="text-dim">Chargement…</div>}
              {list.map((r) => (
                <button key={r.full_name} disabled={busy} onClick={() => void clone(r.clone_url)} className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-raise">
                  <span>{r.full_name}</span><span className="text-[11px] text-dim">{r.private ? "privé" : "public"}</span>
                </button>
              ))}
            </div>
          </>
        ) : <p className="text-dim">Connectez-vous à GitHub pour lister vos dépôts, ou collez une adresse ci-dessus (dépôts publics).</p>}
        {busy && <p className="text-dim">Clonage en cours…</p>}
      </div>
    </Dialog>
  );
}

function IdentityModal({ then }: { then?: () => void }) {
  const user = useStore((s) => s.user);
  const root = useStore((s) => s.panes[s.focus] ?? s.panes[0]);
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.noreply_email ?? "");
  return (
    <Dialog title="Qui êtes-vous ?">
      <p className="mb-3 text-dim">Git signe chaque commit avec un nom et une adresse. Ils seront visibles dans l'historique.</p>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void (async () => { if (root && await setIdentity(root, name.trim(), email.trim())) { close(); then?.(); } })(); }}>
        <Field label="Nom"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <Field label="Adresse e-mail"><input value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <div className="flex justify-end gap-2"><Btn type="button" kind="ghost" onClick={close}>Annuler</Btn><Btn type="submit" kind="primary" disabled={!name.trim() || !email.includes("@")}>Enregistrer</Btn></div>
      </form>
    </Dialog>
  );
}

type Item = { kind: "row"; row: Row; i: number } | { kind: "fold"; id: number; rows: Row[]; i: number };

/** Regroupe les lignes : les longues zones identiques sont repliées (3 lignes de contexte gardées autour de chaque changement). */
function toItems(rows: Row[], open: Set<number>): { items: Item[]; marks: { at: number; kind: Row["kind"] }[] } {
  const near = new Array<boolean>(rows.length).fill(false);
  rows.forEach((r, k) => { if (r.kind !== "same") for (let d = -3; d <= 3; d++) if (rows[k + d]) near[k + d] = true; });
  const items: Item[] = [];
  const marks: { at: number; kind: Row["kind"] }[] = [];
  let k = 0, foldId = 0;
  while (k < rows.length) {
    if (near[k] || rows[k]!.kind !== "same") {
      if (rows[k]!.kind !== "same" && (k === 0 || rows[k - 1]!.kind === "same")) marks.push({ at: items.length, kind: rows[k]!.kind });
      items.push({ kind: "row", row: rows[k]!, i: items.length }); k++;
    } else {
      let e = k; while (e < rows.length && !near[e]) e++;
      const run = rows.slice(k, e);
      const id = foldId++;
      if (run.length < 4 || open.has(id)) run.forEach((r) => items.push({ kind: "row", row: r, i: items.length }));
      else items.push({ kind: "fold", id, rows: run, i: items.length });
      k = e;
    }
  }
  return { items, marks };
}

/** Surligne, dans une ligne modifiée, la partie qui change (entre le début et la fin communs). */
function Inter({ a, b, side }: { a: string; b: string; side: "l" | "r" }) {
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const t = side === "l" ? a : b;
  const mid = t.slice(s, t.length - e);
  return <>{t.slice(0, s)}{mid && <span className={side === "l" ? "rounded-sm bg-bad/40" : "rounded-sm bg-ok/40"}>{mid}</span>}{t.slice(t.length - e)}</>;
}

function CompareModal({ root, a, b: b0 }: { root: string; a: string; b: string }) {
  const logRaw = useStore((s) => s.projects[root]?.log);
  const log = useMemo(() => logRaw ?? [], [logRaw]);
  const [b, setB] = useState(b0);
  const [files, setFiles] = useState<{ status: string; path: string }[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [texts, setTexts] = useState<{ l: string; r: string } | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [cur, setCur] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const label = (h: string) => { const c = log.find((x) => x.hash === h); return c ? `${c.subject} (${timeAgo(c.date)})` : "Version actuelle (avec vos modifications en cours)"; };
  useEffect(() => {
    setFiles(null); setSel(null);
    api.gitChangedBetween(root, a, b).then((f) => { setFiles(f); setSel(f[0]?.path ?? null); }).catch(() => setFiles([]));
  }, [root, a, b]);
  useEffect(() => {
    setOpen(new Set()); setCur(0);
    if (!sel) { setTexts(null); return; }
    const f = files?.find((x) => x.path === sel);
    const get = (h: string, missing: boolean) => missing ? Promise.resolve("") : (h ? api.gitFileAt(root, h, sel) : api.readText(root, sel)).catch(() => "");
    Promise.all([get(a, f?.status === "A"), get(b, f?.status === "D")]).then(([l, r]) => setTexts({ l, r }));
  }, [sel, files, root, a, b]);
  const rows = useMemo(() => (texts ? sideBySide(texts.l, texts.r) : []), [texts]);
  const { items, marks } = useMemo(() => toItems(rows, open), [rows, open]);
  const goTo = (n: number) => {
    if (!marks.length) return;
    const k = (n + marks.length) % marks.length;
    setCur(k);
    scroller.current?.querySelector(`[data-i="${marks[k]!.at}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const stColor = (s: string) => (s === "A" ? "text-ok" : s === "D" ? "text-bad" : "text-warn");
  const stName = (s: string) => (s === "A" ? "Ajouté" : s === "D" ? "Supprimé" : "Modifié");
  const cell = "whitespace-pre-wrap break-words px-1.5 [overflow-wrap:anywhere]";
  return (
    <Dialog title="Comparer deux versions" wide>
      <div className="mb-2 grid grid-cols-2 gap-2 text-[12px]">
        <div><span className="text-dim">Avant : </span><span data-no-i18n>{label(a)}</span></div>
        <div className="flex items-center gap-1"><span className="shrink-0 text-dim">Après : </span>
          <select value={b} onChange={(e) => setB(e.target.value)} className="min-w-0 flex-1 px-1 py-0.5" data-no-i18n>
            <option value="">Version actuelle (avec vos modifications en cours)</option>
            {log.filter((c) => c.hash !== a).map((c) => <option key={c.hash} value={c.hash}>{c.subject} ({timeAgo(c.date)})</option>)}
          </select></div>
      </div>
      <div className="mb-2 flex items-center gap-2 text-[12px]">
        <span className="rounded bg-bad/25 px-1.5">Rouge : retiré</span><span className="rounded bg-ok/25 px-1.5">Vert : ajouté</span>
        <span className="ml-auto text-dim">{marks.length ? `Différence ${cur + 1} sur ${marks.length}` : ""}</span>
        <Btn disabled={!marks.length} onClick={() => goTo(cur - 1)}>↑ Précédente</Btn>
        <Btn disabled={!marks.length} onClick={() => goTo(cur + 1)}>↓ Suivante</Btn>
      </div>
      <div className="flex gap-2">
        <div className="max-h-[60vh] w-52 shrink-0 overflow-auto rounded bg-bg p-1 text-[12px]">
          {files === null && <div className="p-1 text-dim">Chargement…</div>}
          {files?.length === 0 && <div className="p-1 text-dim">Aucune différence entre ces deux versions.</div>}
          {files?.map((f) => (
            <button key={f.path} onClick={() => setSel(f.path)} title={stName(f.status)} className={`flex w-full gap-1.5 rounded px-1.5 py-1 text-left ${sel === f.path ? "bg-raise" : "hover:bg-raise/60"}`}>
              <span className={`font-mono ${stColor(f.status)}`}>{f.status}</span><span className="truncate" data-no-i18n>{f.path}</span>
            </button>
          ))}
        </div>
        <div ref={scroller} className="max-h-[60vh] min-w-0 flex-1 overflow-auto rounded bg-bg font-mono text-[12px]" data-no-i18n>
          {sel && texts && rows.length === 0 && <div className="p-2 text-dim">(fichier vide)</div>}
          {items.map((it) => it.kind === "fold" ? (
            <button key={"f" + it.id} data-i={it.i} className="block w-full bg-raise/60 py-0.5 text-center text-[11px] text-dim hover:text-fg" onClick={() => setOpen(new Set(open).add(it.id))}>
              <span>⋯ </span>{it.rows.length} lignes identiques (cliquer pour afficher)
            </button>
          ) : (
            <div key={it.i} data-i={it.i} className="grid grid-cols-2">
              <div className={cx(cell, it.row.kind === "del" || it.row.kind === "mod" ? "bg-bad/15" : "")}><span className="mr-2 inline-block w-8 select-none text-right text-dim">{it.row.ln ?? ""}</span>{it.row.kind === "mod" ? <Inter a={it.row.left ?? ""} b={it.row.right ?? ""} side="l" /> : it.row.left ?? ""}</div>
              <div className={cx(cell, "border-l border-line", it.row.kind === "add" || it.row.kind === "mod" ? "bg-ok/15" : "")}><span className="mr-2 inline-block w-8 select-none text-right text-dim">{it.row.rn ?? ""}</span>{it.row.kind === "mod" ? <Inter a={it.row.left ?? ""} b={it.row.right ?? ""} side="r" /> : it.row.right ?? ""}</div>
            </div>
          ))}
        </div>
        {/* barre de navigation : où sont les différences dans le fichier */}
        <div className="relative max-h-[60vh] w-3 shrink-0 self-stretch rounded bg-raise" title="Carte du fichier : cliquez sur une marque pour aller à la différence">
          {marks.map((m, k) => (
            <button key={k} aria-label={`Différence ${k + 1}`} onClick={() => goTo(k)} className={cx("absolute left-0 right-0 h-1.5 rounded-sm", m.kind === "add" ? "bg-ok" : m.kind === "del" ? "bg-bad" : "bg-warn", k === cur && "ring-1 ring-fg")}
              style={{ top: `${(m.at / Math.max(1, items.length)) * 100}%` }} />
          ))}
        </div>
      </div>
      <div className="mt-3 flex justify-end"><Btn onClick={close}>Fermer</Btn></div>
    </Dialog>
  );
}

function DiffModal({ root, path, staged }: { root: string; path: string; staged: boolean }) {
  const [diff, setDiff] = useState<string | null>(null);
  useEffect(() => { api.gitDiff(root, path, staged).then(setDiff).catch((e) => setDiff(errMsg(e))); }, [root, path, staged]);
  return (
    <Dialog title={path} wide>
      <pre className="max-h-[60vh] overflow-auto rounded bg-bg p-2 font-mono text-[12px]">
        {diff === null ? "Chargement…" : diff.trim() === "" ? "(aucune différence textuelle)" : diff.split("\n").map((l, i) => (
          <div key={i} className={l.startsWith("+") && !l.startsWith("+++") ? "bg-ok/15 text-ok" : l.startsWith("-") && !l.startsWith("---") ? "bg-bad/15 text-bad" : l.startsWith("@@") ? "text-acc" : "text-dim"}>{l || " "}</div>
        ))}
      </pre>
      <div className="mt-3 flex justify-end"><Btn onClick={close}>Fermer</Btn></div>
    </Dialog>
  );
}

function TagModal({ root, commit }: { root: string; commit: string }) {
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  return (
    <Dialog title="Étiqueter cette version">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); close(); void gitCreateTag(root, commit, name.trim().replace(/\s+/g, "-"), msg); }}>
        <Field label="Nom (ex. v1.0, rendu-final)"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <Field label="Description (facultatif)"><input value={msg} onChange={(e) => setMsg(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <div className="flex justify-end gap-2"><Btn type="button" kind="ghost" onClick={close}>Annuler</Btn><Btn type="submit" kind="primary" disabled={!name.trim()}>Créer l'étiquette</Btn></div>
      </form>
    </Dialog>
  );
}

/** Propriétaire du dépôt publié : le compte personnel, ou une équipe (tous ses membres le verront). */
function OwnerChoice({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const user = useStore((s) => s.user);
  const teamsData = useStore((s) => s.teams);
  const teams = teamsData?.teams ?? [];
  useEffect(() => { if (user) void loadTeams(false); }, [user]);
  if (!user || (!teams.length && !value)) return null;
  const names = teams.map((x) => x.login);
  if (value && !names.some((n) => n.toLowerCase() === value.toLowerCase())) names.push(value);
  return (
    <Field label="Propriétaire">
      <select value={value} onChange={(e) => onChange(e.target.value)} className="w-full px-2 py-1.5">
        <option value="" data-no-i18n>{t("Mon compte (@{login})", { login: user.login })}</option>
        {names.map((n) => <option key={n} value={n} data-no-i18n>{t("Équipe {org}", { org: n })}</option>)}
      </select>
    </Field>
  );
}

function PublishModal({ root, owner, sub: sub0 }: { root: string; owner?: string; sub?: string }) {
  const [name, setName] = useState(repoNameFrom(root.split(/[\\/]/).filter(Boolean).pop() ?? ""));
  const [own, setOwn] = useState(owner ?? "");
  const [sub, setSub] = useState(sub0 ?? "");
  const [priv, setPriv] = useState(true);
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef(false);
  const go = async () => {
    if (ref.current) return;
    ref.current = true; setBusy(true);
    const r = await guard(() => api.githubPublish(root, name.trim(), priv, desc, own || null, (own && sub) || null));
    ref.current = false; setBusy(false);
    if (r) { close(); toast("success", r.note ?? `Publié : ${r.repo.full_name}`); await refreshGit(root); const u = useStore.getState().user; if (u) await rememberAccount(root, u.login); if (own) void loadTeams(true); }
  };
  return (
    <Dialog title="Publier sur GitHub">
      <div className="space-y-3">
        <Field label="Nom du dépôt"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <Field label="Description (facultatif)"><input value={desc} onChange={(e) => setDesc(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <OwnerChoice value={own} onChange={(v) => { setOwn(v); setSub(""); }} />
        {own && <SubChoice org={own} value={sub} onChange={setSub} />}
        <label className="flex items-center gap-2"><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> Dépôt privé (recommandé)</label>
        <div className="flex justify-end gap-2"><Btn kind="ghost" onClick={close}>Annuler</Btn><Btn kind="primary" disabled={!name.trim() || busy} onClick={() => void go()}>{busy ? "Publication…" : "Publier"}</Btn></div>
      </div>
    </Dialog>
  );
}
