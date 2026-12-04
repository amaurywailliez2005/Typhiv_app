import { useMemo } from "react";
import { openFile } from "../actions";
import { Btn } from "../components/ui";
import { editors } from "../lib/bridge";
import { addWord, setSpellOff, spellEnabled } from "../spell-actions";
import { isSpellOff, offFolderOf, spellOffList } from "../lib/spell-scope";
import { useStore, type Project } from "../store";

export function SpellPanel({ project }: { project: Project }) {
  const root = project.root;
  const active = project.active;
  const faults = useStore((s) => (active ? s.faults[root + "\0" + active] : undefined)) ?? [];
  const enabled = useStore((s) => s.settings.prefs["spellEnabled"] !== false);
  // Texte joint (valeur simple) : un tableau neuf à chaque lecture ferait boucler l'affichage.
  const offJoined = useStore((s) => spellOffList(s.settings.prefs, root).join("\n"));
  const offList = useMemo(() => offJoined.split("\n").filter(Boolean), [offJoined]);
  const isTyp = !!active && /\.typ$/i.test(active);
  const fileOff = isTyp && offList.includes(active!);
  const folder = active && active.includes("/") ? active.slice(0, active.lastIndexOf("/")) : null;
  const inheritedFrom = isTyp ? offFolderOf(offList, active!) : null;
  const off = isTyp && isSpellOff(offList, active!);
  const groups = useMemo(() => {
    const m = new Map<string, { word: string; lang: string; items: number[] }>();
    for (const f of faults) {
      const k = f.lang + ":" + f.word.toLowerCase();
      const g = m.get(k) ?? { word: f.word, lang: f.lang, items: [] };
      g.items.push(f.from);
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.items.length - a.items.length);
  }, [faults]);
  const go = (pos: number) => { const h = editors[root]; if (h) { h.goToOffset(pos); } else if (active) void openFile(root, active); };

  return (
    <div className="space-y-2 px-3 pb-4">
      <label className="flex items-center gap-2 text-[12px]">
        <input type="checkbox" checked={enabled} onChange={(e) => void import("../actions").then((a) => a.saveSettingsPatch({ prefs: { ...useStore.getState().settings.prefs, spellEnabled: e.target.checked } })).then(() => useStore.setState((s) => ({ spellRev: s.spellRev + 1 })))} />
        Vérifier l'orthographe
      </label>
      <p className="text-[11px] text-dim">La langue suit <span className="font-mono">#set text(lang: "fr")</span> dans ton document. Clique sur un mot souligné pour le corriger.</p>
      {!active && <p className="text-[12px] text-dim">Ouvre un fichier .typ.</p>}
      {active && !/\.typ$/i.test(active) && <p className="text-[12px] text-dim">La vérification ne concerne que les fichiers .typ.</p>}
      {isTyp && enabled && (
        <div className="space-y-1 rounded border border-line p-2 text-[12px]">
          <label className="flex items-center gap-2"><input type="checkbox" checked={!fileOff} disabled={!!inheritedFrom} onChange={() => void setSpellOff(root, active!, false)} /> Vérifier ce fichier</label>
          {folder && <label className="flex items-center gap-2"><input type="checkbox" checked={!offList.includes(folder + "/")} onChange={() => void setSpellOff(root, folder, true)} /> <span>Vérifier le dossier <span className="font-mono" data-no-i18n>{folder}/</span></span></label>}
          {inheritedFrom && inheritedFrom !== folder + "/" && <div className="text-[11px] text-dim">Désactivé par le dossier <span className="font-mono" data-no-i18n>{inheritedFrom}</span> (panneau Fichiers).</div>}
          <div className="text-[11px] text-dim">Utile pour les annexes de code ou les citations en langue étrangère. Réglage propre à cet ordinateur.</div>
        </div>
      )}
      {off && enabled && <p className="text-[12px] text-dim">Orthographe désactivée ici.</p>}
      {isTyp && !off && enabled && spellEnabled() && (
        <>
          <div className="text-[12px]">{faults.length === 0 ? <span className="text-ok">✔ Aucune faute trouvée</span> : `${faults.length} faute(s), ${groups.length} mot(s) différent(s)`}</div>
          {groups.map((g) => (
            <div key={g.lang + g.word} className="flex items-center gap-1 rounded px-1.5 py-1 hover:bg-raise">
              <button className="min-w-0 flex-1 truncate text-left text-[12px]" title="Aller au premier emplacement" onClick={() => go(g.items[0]!)}>
                <span className="font-medium">{g.word}</span> <span className="text-dim">× {g.items.length} · {g.lang.toUpperCase()}</span>
              </button>
              <Btn kind="ghost" title="Ajouter au dictionnaire de ce projet" onClick={() => void addWord(root, g.lang as "fr" | "en" | "de", g.word, "project")}>＋</Btn>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
