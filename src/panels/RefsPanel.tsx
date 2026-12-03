import { useEffect, useMemo, useState } from "react";
import { api, errMsg, type RefReport } from "../api";
import { followJump, guard, loadRefs, openFile, refreshTree, reloadAll, saveAll, renameLabel } from "../actions";
import { Btn, Field } from "../components/ui";
import { editors } from "../lib/bridge";
import { toast, useStore, type Project } from "../store";

const TEMPLATE = (k: string) => `@book{${k || "cle"},\n  author = {Nom, Prénom},\n  title = {Titre},\n  year = {2024},\n  publisher = {Éditeur},\n}`;

export function RefsPanel({ project }: { project: Project }) {
  const root = project.root;
  const online = useStore((s) => s.online);
  const [rep, setRep] = useState<RefReport | null>(null);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [file, setFile] = useState("refs.bib");
  const [entry, setEntry] = useState(TEMPLATE(""));
  const [doi, setDoi] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => { await saveAll(root); setRep((await loadRefs(root, true)) ?? null); };
  useEffect(() => { void load(); }, [root, project.compile.pages.length]);
  // Zotero (Better BibTeX) ou un collègue peuvent modifier le .bib en dehors de Typhive : on relit en revenant sur la fenêtre.
  useEffect(() => {
    const onFocus = () => { void reloadAll(root).then(load); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);
  // Fichier de destination par défaut : celui que #bibliography(...) utilise vraiment
  useEffect(() => { if (rep?.used_bibs[0]) setFile((f) => (f === "refs.bib" || !f ? rep.used_bibs[0]! : f)); }, [rep]);

  const bibs = useMemo(() => [...new Set((rep?.entries ?? []).map((e) => e.file).filter((f) => f.endsWith(".bib")))], [rep]);
  const list = (rep?.entries ?? []).filter((e) => (e.key + e.title + e.authors + e.year).toLowerCase().includes(q.toLowerCase()));

  const add = async () => {
    await saveAll(root); // le fichier .bib ouvert dans l'éditeur ne doit pas écraser l'ajout ensuite
    const key = await guard(() => api.bibAdd(root, file, entry));
    if (key) {
      toast("success", `« ${key} » ajoutée à ${file}. Cite-la avec @${key}`);
      setAdding(false); setEntry(TEMPLATE("")); await refreshTree(root); await reloadAll(root); await load();
    }
  };
  const fromDoi = async () => {
    setBusy(true);
    try { setEntry((await api.bibDoi(doi)).trim()); setAdding(true); }
    catch (e) { toast("error", errMsg(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-2 px-3 pb-4">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher une référence…" className="w-full px-2 py-1.5 text-[12px]" />
      <div className="flex gap-1"><Btn onClick={() => setAdding(!adding)}>＋ Ajouter</Btn><Btn onClick={() => void load()} title="Relire">↻</Btn></div>
      <p className="text-[11px] text-dim">Dans le texte, tape <span className="font-mono">@</span> pour choisir une référence ou une étiquette.</p>

      {adding && (
        <div className="space-y-2 rounded border border-line p-2">
          <Field label={rep?.used_bibs.length ? "Ajouter à ce fichier .bib (celui utilisé par ton document est proposé)" : "Ajouter à ce fichier .bib"}>
            <input list="bibfiles" value={file} onChange={(e) => setFile(e.target.value)} className="w-full px-2 py-1 font-mono text-[12px]" />
            <datalist id="bibfiles">{bibs.map((b) => <option key={b} value={b} />)}</datalist>
          </Field>
          <textarea value={entry} onChange={(e) => setEntry(e.target.value)} rows={8} spellCheck={false} className="w-full px-2 py-1 font-mono text-[11px]" />
          <div className="flex gap-1">
            <input value={doi} onChange={(e) => setDoi(e.target.value)} placeholder="ou un DOI : 10.1000/xyz" className="min-w-0 flex-1 px-2 py-1 text-[12px]" />
            <Btn disabled={!doi || !online || busy} title={online ? "Récupère l'entrée sur doi.org" : "Demande internet"} onClick={() => void fromDoi()}>{busy ? "…" : "Chercher"}</Btn>
          </div>
          <Btn kind="primary" onClick={() => void add()}>Ajouter la référence</Btn>
        </div>
      )}

      {rep && rep.missing.length > 0 && (
        <div className="rounded border border-bad/50 p-2">
          <div className="text-[12px] font-medium text-bad">Références introuvables ({rep.missing.length})</div>
          {rep.missing.map(([k, f, l], i) => (
            <button key={i} className="flex w-full gap-2 text-left text-[12px] hover:bg-raise" onClick={() => void followJump(root, { kind: "file", file: f, line: l, column: 1, url: null, page: 0, x: 0, y: 0 })}>
              <span className="font-mono">@{k}</span><span className="ml-auto font-mono text-dim">{f}:{l}</span>
            </button>
          ))}
        </div>
      )}
      {rep && rep.glossary.length > 0 && (
        <details className="rounded border border-line p-2">
          <summary className="cursor-pointer text-[12px] font-medium text-dim">Abréviations / glossaire ({rep.glossary.length})</summary>
          <div className="mt-1 text-[11px] text-dim">Ces @mots ne sont pas des références bibliographiques : ils sont définis comme texte dans ton projet, ce n'est donc pas une erreur.</div>
          <div className="mt-1 font-mono text-[11px] text-dim" data-no-i18n>{rep.glossary.map((g) => "@" + g).join(", ")}</div>
        </details>
      )}
      {rep && rep.labels.length > 0 && (
        <details className="rounded border border-line p-2">
          <summary className="cursor-pointer text-[12px] font-medium">Étiquettes du document ({rep.labels.length})</summary>
          <div className="mt-1 text-[11px] text-dim">Les {"<étiquettes>"} permettent de renvoyer à un titre ou une figure avec @nom. Renommer une étiquette met à jour toutes ses références.</div>
          <div className="mt-1 max-h-48 overflow-auto">
            {rep.labels.map(([name, file, line]) => (
              <div key={name + file + line} className="group flex items-center gap-1 py-0.5 font-mono text-[12px]" data-no-i18n>
                <button className="min-w-0 flex-1 truncate text-left hover:text-acc" title={`${file}:${line}`} onClick={() => { void openFile(root, file); setTimeout(() => editors[root]?.goTo(line, 1), 60); }}>&lt;{name}&gt;</button>
                <button className="text-dim opacity-0 hover:text-fg group-hover:opacity-100" title="Renommer partout" onClick={() => void renameLabel(root, name)}>✎</button>
              </div>
            ))}
          </div>
        </details>
      )}
      {rep && rep.unused.length > 0 && (
        <details className="rounded border border-line p-2">
          <summary className="cursor-pointer text-[12px] font-medium text-warn">Jamais citées ({rep.unused.length})</summary>
          <div className="mt-1 font-mono text-[11px] text-dim">{rep.unused.join(", ")}</div>
        </details>
      )}

      {rep && list.length === 0 && <p className="text-[12px] text-dim">{rep.entries.length ? "Aucun résultat." : "Aucune bibliographie trouvée. Ajoutes-en une avec « Ajouter », puis écris #bibliography(\"refs.bib\") dans ton document."}</p>}
      {list.map((e) => (
        <div key={e.key + e.file} className="group rounded px-1.5 py-1 hover:bg-raise">
          <div className="flex gap-2">
            <button className="font-mono text-[12px] text-acc" title="Insérer @clé au curseur" onClick={() => editors[root]?.insert(`@${e.key}`)}>@{e.key}</button>
            <button className="ml-auto text-[11px] text-dim hover:text-fg" title="Voir dans le fichier" onClick={() => { void openFile(root, e.file); setTimeout(() => editors[root]?.goTo(e.line, 1), 60); }}>{e.file}</button>
          </div>
          <div className="text-[12px]">{e.title || <i className="text-dim">(sans titre)</i>}</div>
          <div className="text-[11px] text-dim">{[e.authors, e.year].filter(Boolean).join(" · ")}</div>
        </div>
      ))}
    </div>
  );
}
