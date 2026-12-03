import { useCallback, useEffect, useState } from "react";
import { editTemplate } from "../actions";
import { api, errMsg, type TemplateInfo } from "../api";
import { toast, useStore } from "../store";
import { Armed, Btn, Field, cx } from "./ui";

const close = () => useStore.setState({ modal: null });

/** « Mes modèles » : aperçu, nom et description, duplication, suppression et modification du contenu des modèles personnels. */
export function MyTemplates() {
  const [list, setList] = useState<TemplateInfo[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [preview, setPreview] = useState<{ id: string; url: string | null; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (keep?: string) => {
    const all = (await api.templateList().catch(() => [])).filter((t) => t.id.startsWith("mine:"));
    setList(all);
    setSel((cur) => (keep && all.some((t) => t.id === keep) ? keep : cur && all.some((t) => t.id === cur) ? cur : all[0]?.id ?? null));
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const cur = list?.find((t) => t.id === sel) ?? null;
  useEffect(() => { setName(cur?.name ?? ""); setDesc(cur?.description ?? ""); }, [cur?.id, cur?.name, cur?.description]);
  useEffect(() => {
    if (!sel) return setPreview(null);
    let alive = true;
    setPreview({ id: sel, url: null });
    api.templatePreview(sel).then((url) => alive && setPreview({ id: sel, url })).catch((e) => alive && setPreview({ id: sel, url: null, error: errMsg(e) }));
    return () => { alive = false; };
  }, [sel]);

  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f(); } catch (e) { toast("error", errMsg(e)); } setBusy(false); };
  const dirty = !!cur && (name.trim() !== cur.name || desc.trim() !== cur.description.trim());
  const save = () => run(async () => {
    if (!cur) return;
    const id = await api.templateRename(cur.id, name, desc);
    toast("success", "Modèle mis à jour");
    await load(id);
  });
  const dup = () => run(async () => { if (!cur) return; const id = await api.templateDuplicate(cur.id); toast("success", "Copie créée"); await load(id); });
  const del = () => run(async () => { if (!cur) return; await api.templateDelete(cur.id); toast("success", `Modèle « ${cur.name} » supprimé`); setSel(null); await load(); });

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="flex h-[min(640px,88vh)] w-[860px] max-w-[96vw] flex-col rounded-lg border border-line bg-pane p-5 shadow-2xl" role="dialog" aria-label="Mes modèles">
        <div className="mb-3 flex items-center"><h2 className="text-[15px] font-semibold">Mes modèles</h2><Btn kind="ghost" className="ml-auto" onClick={close}>Fermer</Btn></div>
        {list && list.length === 0 && (
          <div className="grid flex-1 place-items-center text-center text-dim">
            <div className="max-w-sm space-y-2">
              <p>Vous n'avez pas encore de modèle personnel.</p>
              <p className="text-[12px]">Ouvrez un projet, puis Outils → « Enregistrer comme modèle… » : il apparaîtra ici, et vous pourrez le renommer, le modifier ou le dupliquer.</p>
            </div>
          </div>
        )}
        {list && list.length > 0 && (
          <div className="flex min-h-0 flex-1 gap-4">
            <nav className="w-56 shrink-0 space-y-0.5 overflow-auto" aria-label="Liste de vos modèles">
              {list.map((t) => (
                <button key={t.id} onClick={() => setSel(t.id)} className={cx("w-full rounded px-2 py-1.5 text-left", sel === t.id ? "bg-raise text-fg" : "text-dim hover:bg-raise/60 hover:text-fg")}>
                  <span className="block truncate text-[13px] font-medium" data-no-i18n>{t.name}</span>
                  {t.description ? <span className="block truncate text-[11px]" data-no-i18n>{t.description}</span> : <span className="block truncate text-[11px]">Sans description</span>}
                </button>
              ))}
            </nav>
            {cur && (
              <div className="flex min-w-0 flex-1 gap-4 overflow-auto">
                <div className="w-[230px] shrink-0">
                  <div className="grid min-h-[300px] place-items-center rounded border border-line bg-bg p-2" data-testid="template-preview">
                    {preview?.id === cur.id && preview.url ? <img src={preview.url} alt={`Aperçu de ${cur.name}`} className="max-h-[320px] w-full rounded object-contain" />
                      : preview?.error ? <p className="text-center text-[12px] text-bad" data-no-i18n>{preview.error}</p>
                      : <p className="text-[12px] text-dim">Création de l'aperçu…</p>}
                  </div>
                  <p className="mt-1 text-[11px] text-dim">Première page du modèle, avec le nom « Aperçu » comme titre.</p>
                </div>
                <div className="min-w-0 flex-1 space-y-3">
                  <Field label="Nom"><input value={name} onChange={(e) => setName(e.target.value)} className="w-full px-2 py-1.5" aria-label="Nom du modèle" /></Field>
                  <Field label="Description (affichée sous le nom, au démarrage)"><textarea rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} className="w-full px-2 py-1.5" aria-label="Description du modèle" /></Field>
                  <div className="flex flex-wrap gap-2">
                    <Btn kind="primary" disabled={busy || !dirty || !name.trim()} onClick={() => void save()}>Enregistrer le nom et la description</Btn>
                    {dirty && <Btn kind="ghost" onClick={() => { setName(cur.name); setDesc(cur.description); }}>Annuler</Btn>}
                  </div>
                  <div className="space-y-2 border-t border-line pt-3">
                    <div className="flex flex-wrap gap-2">
                      <Btn kind="primary" disabled={busy} onClick={() => { close(); useStore.setState({ modal: { type: "welcome-new", tpl: cur.id } }); }}>Créer un projet avec ce modèle</Btn>
                      <Btn disabled={busy} title="Ouvre les fichiers du modèle dans l'éditeur : ce que vous enregistrez change le modèle" onClick={() => void editTemplate(cur.id, cur.name)}>Modifier le contenu</Btn>
                      <Btn disabled={busy} onClick={() => void dup()}>Dupliquer</Btn>
                      <Armed danger disabled={busy} label="Supprimer…" armedLabel="Cliquer pour confirmer la suppression" onRun={del} />
                    </div>
                    <p className="text-[11px] text-dim">Modifier le contenu ouvre le modèle dans l'éditeur, avec un bandeau en haut ; « Enregistrer » le referme. Supprimer un modèle ne touche pas aux projets déjà créés avec lui.</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
