// Carte « Modèles » d'une équipe ou d'une sous-équipe : en utiliser un, en ajouter (depuis ses modèles ou un projet),
// changer ou supprimer ceux qu'on a ajoutés (les administrateurs : tous).
import { useEffect, useMemo, useState } from "react";
import { copyTeamTemplate, loadTeamTemplates, removeTeamTemplate, saveTeamTemplate, templatesKey } from "../actions";
import { api, type TemplateInfo } from "../api";
import { t } from "../i18n";
import { personName } from "../lib/people";
import { basename } from "../lib/tree";
import { useStore } from "../store";
import { Dialog, closeModal } from "./Dialog";
import { Btn, Field } from "./ui";

/** Les mêmes règles que le moteur (team_templates.rs::may_change), qui les vérifie de nouveau. */
export const mayChange = (tpl: TemplateInfo, me: string | undefined, owner: boolean) => owner || (!!me && tpl.author?.toLowerCase() === me.toLowerCase());

export function TeamTemplates({ org, sub, owner }: { org: string; sub: string | null; owner: boolean }) {
  const list = useStore((s) => s.teamTemplates[templatesKey(org, sub)]);
  const online = useStore((s) => s.online);
  const me = useStore((s) => s.user?.login);
  const prefs = useStore((s) => s.settings.prefs);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void loadTeamTemplates(org, sub).then((e) => { if (alive) setError(e); });
    return () => { alive = false; };
  }, [org, sub, online]);
  const open = (tpl?: TemplateInfo) => useStore.setState({ modal: { type: "team-template", org, sub, tpl } });
  const use = (tpl: TemplateInfo) => useStore.setState({ modal: { type: "welcome-new", tpl: tpl.id, team: org, ...(sub ? { sub } : {}) } });
  const small = "text-[11px] text-dim hover:text-fg disabled:opacity-40";
  return (
    <div data-testid="team-templates">
      <div className="mb-2 flex items-center gap-2 text-[12px] font-medium">
        <span>{sub ? "📐 Modèles de la sous-équipe" : "📐 Modèles de l'équipe"}</span>
        <button className="ml-auto text-[11px] font-normal text-dim hover:text-fg disabled:opacity-40" disabled={!online} title={online ? undefined : "Il faut internet pour ajouter un modèle"} onClick={() => open()}>+ Ajouter un modèle</button>
      </div>
      {error && <p className="mb-2 text-[11px] text-warn" data-no-i18n>{t("Modèles pas relus sur GitHub : {error}", { error })}</p>}
      {!list ? <p className="text-[12px] text-dim">Lecture…</p> : !list.length ? (
        <p className="text-[12px] text-dim">Aucun modèle partagé. Ajoutez un de vos modèles ou un projet : tous les membres pourront créer leurs documents avec la même mise en page.</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 min-[1200px]:grid-cols-3">
          {list.map((tpl) => (
            <div key={tpl.id} className="flex flex-col rounded-lg border border-line bg-bg p-2">
              <button className="text-left" title={t("Créer un projet avec « {name} »", { name: tpl.name })} onClick={() => use(tpl)}>
                <span className="grid h-28 place-items-center overflow-hidden rounded bg-raise">
                  {tpl.preview ? <img src={tpl.preview} alt="" className="h-full w-full bg-white object-contain" /> : <span className="text-[22px] text-dim" aria-hidden>📄</span>}
                </span>
                <span className="mt-1.5 block truncate text-[13px] font-medium" data-no-i18n>{tpl.name}</span>
              </button>
              {tpl.description && <span className="line-clamp-2 text-[11px] text-dim" data-no-i18n>{tpl.description}</span>}
              {tpl.author && <span className="text-[11px] text-dim" data-no-i18n>{t("par {who}", { who: personName(prefs, `@${tpl.author}`, null, tpl.author) })}</span>}
              <div className="mt-auto flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-2">
                <Btn kind="primary" onClick={() => use(tpl)}>Utiliser</Btn>
                <button className={small} title="Pour en faire votre propre version, sans toucher à celui de l'équipe" onClick={() => void copyTeamTemplate(tpl)}>Copier</button>
                {mayChange(tpl, me, owner) && <button className={small} disabled={!online} onClick={() => open(tpl)}>Modifier</button>}
                {mayChange(tpl, me, owner) && <button className="text-[11px] text-dim hover:text-bad disabled:opacity-40" disabled={!online} onClick={() => void removeTeamTemplate(org, sub, tpl)}>Supprimer</button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Fenêtre « Ajouter un modèle » / « Modifier le modèle » de l'équipe. */
export function TeamTemplateModal({ org, sub, tpl }: { org: string; sub: string | null; tpl?: TemplateInfo }) {
  const recent = useStore((s) => s.settings.recent_projects);
  const [mine, setMine] = useState<TemplateInfo[]>([]);
  const [source, setSource] = useState("");
  const [name, setName] = useState(tpl?.name ?? "");
  const [description, setDescription] = useState(tpl?.description ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void api.templateList().then((l) => setMine(l.filter((x) => x.id.startsWith("mine:")))).catch(() => {}); }, []);
  const projects = useMemo(() => recent.map((path) => ({ path, name: basename(path.replace(/\\/g, "/").replace(/\/+$/, "")) })), [recent]);
  const choose = (v: string) => {
    setSource(v);
    if (tpl) return; // on garde le nom et la description du modèle de l'équipe
    const m = mine.find((x) => x.id === v);
    setName(m?.name ?? projects.find((p) => p.path === v)?.name ?? "");
    setDescription(m?.description ?? "");
  };
  const ready = !!name.trim() && (!!tpl || !!source) && !busy;
  const save = () => {
    setBusy(true);
    void saveTeamTemplate(org, sub, tpl?.id ?? null, { name, description, source: source || null })
      .then((ok) => { if (ok && useStore.getState().modal?.type === "team-template") closeModal(); })
      .finally(() => setBusy(false));
  };
  return (
    <Dialog title={tpl ? "Modifier le modèle de l'équipe" : "Ajouter un modèle à l'équipe"}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ready) save(); }}>
        <Field label={tpl ? "Contenu" : "À partir de"}>
          <select autoFocus={!tpl} value={source} onChange={(e) => choose(e.target.value)} className="w-full px-2 py-1.5">
            <option value="">{tpl ? "Garder le contenu actuel" : "Choisir…"}</option>
            {mine.length > 0 && <optgroup label={t("Mes modèles")}>{mine.map((m) => <option key={m.id} value={m.id} data-no-i18n>{m.name}</option>)}</optgroup>}
            {projects.length > 0 && <optgroup label={t("Projets récents")}>{projects.map((p) => <option key={p.path} value={p.path} data-no-i18n>{p.name}</option>)}</optgroup>}
          </select>
        </Field>
        <Field label="Nom du modèle"><input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <Field label="Description (facultatif)"><input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} className="w-full px-2 py-1.5" /></Field>
        <p className="text-[11px] text-dim">
          {sub ? "Les membres de la sous-équipe verront tous ses fichiers et pourront s'en servir." : "Tous les membres de l'équipe verront tous ses fichiers et pourront s'en servir."}{" "}
          <span>Vous seul et les administrateurs pourrez le changer.</span>
        </p>
        <div className="flex justify-end gap-2">
          <Btn type="button" kind="ghost" onClick={closeModal}>Annuler</Btn>
          <Btn type="submit" kind="primary" disabled={!ready}>{busy ? "Envoi…" : tpl ? "Enregistrer" : "Partager avec l'équipe"}</Btn>
        </div>
      </form>
    </Dialog>
  );
}
