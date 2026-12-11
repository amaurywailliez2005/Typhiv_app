import { useMemo, useRef, useState } from "react";
import { imageCode, pathFromActive, togglePinFile, toggleClaim, isMyClaim, claimWho, deleteEntry, importWithDialog, moveEntry, newFile, newFolder, openFile, renameEntry, setMainFile } from "../actions";
import { editors } from "../lib/bridge";
import { isSpellOff, spellOffList } from "../lib/spell-scope";
import { setSpellOff } from "../spell-actions";
import { buildTree, flatten } from "../lib/tree";
import { isDirty, updateProject, useStore, type Project } from "../store";
import { Btn, cx } from "../components/ui";
import { PINNED_FILES_PREF, isFilePinned, pinnedFiles } from "../lib/pinned";

const GLYPH: Record<string, string> = { image: "▣", pdf: "▤", bib: "❡", text: "≡", other: "·", typst: "" };

const NO_CLAIMS: Record<string, { who: string; since: string }> = {};
export function FilesPanel({ project }: { project: Project }) {
  const root = project.root;
  const drop = useStore((s) => s.dropActive);
  const readOnly = useStore((s) => !!s.readOnly[root]);
  const collapsed = useMemo(() => new Set(project.collapsed), [project.collapsed]);
  const rows = useMemo(() => flatten(buildTree(project.tree), collapsed), [project.tree, collapsed]);

  // Glisser-déposer « à la souris » (le glisser HTML5 est désactivé par Tauri sous Windows quand le dépôt de fichiers du bureau est actif).
  const [drag, setDrag] = useState<{ path: string; x: number; y: number; over: string | null } | null>(null);
  const press = useRef<{ path: string; x: number; y: number } | null>(null);
  const dropTarget = (x: number, y: number): string | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-dir]");
    return el ? el.dataset.dir ?? "" : null;
  };
  const onDown = (e: React.MouseEvent, path: string) => {
    if (e.button !== 0 || readOnly) return; // lecture seule : rien à déplacer
    press.current = { path, x: e.clientX, y: e.clientY };
    const move = (ev: MouseEvent) => {
      const p = press.current;
      if (!p) return;
      if (!drag && Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < 6) return;
      setDrag({ path: p.path, x: ev.clientX, y: ev.clientY, over: dropTarget(ev.clientX, ev.clientY) });
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      const p = press.current;
      press.current = null;
      setDrag((d) => {
        if (d && p) { const to = dropTarget(ev.clientX, ev.clientY); if (to !== null) void moveEntry(root, p.path, to); suppressClick.current = true; setTimeout(() => (suppressClick.current = false), 0); }
        return null;
      });
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const suppressClick = useRef(false);

  const claims = useStore((s) => s.claims[root]) ?? NO_CLAIMS;
  const pinsRaw = useStore((s) => s.settings.prefs[PINNED_FILES_PREF]);
  const pins = useMemo(() => pinnedFiles({ [PINNED_FILES_PREF]: pinsRaw }), [pinsRaw]);
  const offJoined = useStore((s) => spellOffList(s.settings.prefs, root).join("\n"));
  const spellOff = useMemo(() => offJoined.split("\n").filter(Boolean), [offJoined]);
  const toggleDir = (path: string) =>
    updateProject(root, (p) => ({ selectedDir: p.selectedDir === path && !p.collapsed.includes(path) ? p.selectedDir : path, collapsed: p.collapsed.includes(path) ? p.collapsed.filter((x) => x !== path) : [...p.collapsed, path] }));

  return (
    <div className="min-h-full pb-4" data-dir="">
      {!readOnly && <><div className="flex flex-wrap gap-1 px-3 pb-2">
        <Btn onClick={() => void newFile(root, project.selectedDir)}>+ Fichier</Btn>
        <Btn onClick={() => void newFolder(root, project.selectedDir)}>+ Dossier</Btn>
        <Btn onClick={() => void importWithDialog(root)}>Importer…</Btn>
      </div>
      <div className="px-3 pb-1 text-[11px] text-dim">
        Destination : <button data-dir="" className={cx("font-mono hover:text-acc", drag?.over === "" ? "rounded bg-acc/20 px-1 text-acc" : "text-fg")} onClick={() => updateProject(root, { selectedDir: "" })}>{project.selectedDir ? project.selectedDir + "/" : "racine du projet"}</button>
      </div></>}
      {drag && <div className="pointer-events-none fixed z-[90] rounded bg-acc px-2 py-0.5 text-[11px] text-[var(--on-acc)] shadow" style={{ left: drag.x + 12, top: drag.y + 8 }} data-no-i18n>{drag.path.split("/").pop()}{drag.over !== null ? ` → ${drag.over || "racine"}` : ""}</div>}
      {drag && (
        <div className={cx("mx-2 mb-1 rounded border border-dashed px-2 py-1 text-[12px]", drag.over === "" ? "border-acc bg-acc/20 text-acc" : "border-line text-dim")}>↑ Racine du projet (lâcher ici pour sortir du dossier)</div>
      )}
      <div role="tree">
        {rows.map(({ entry, name, depth }) => {
          const isMain = entry.path === project.main;
          const active = entry.is_dir ? project.selectedDir === entry.path : project.active === entry.path;
          return (
            <div key={entry.path} role="treeitem" style={{ paddingLeft: 8 + depth * 14 }} data-dir={entry.is_dir ? entry.path : entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : ""}
              onMouseDown={(e) => onDown(e, entry.path)}
              className={cx("group flex cursor-pointer select-none items-center gap-1 py-1 pr-2", drag?.over === entry.path && entry.is_dir ? "bg-acc/25 text-fg outline outline-1 outline-acc" : active ? "bg-raise text-fg" : "text-dim hover:bg-raise/60 hover:text-fg", drag?.path === entry.path && "opacity-40")}
              onClick={() => { if (suppressClick.current) return; entry.is_dir ? toggleDir(entry.path) : void openFile(root, entry.path); }}
              onDoubleClick={() => { if (!readOnly) void renameEntry(root, entry.path); }}>
              <span className="w-3 text-[10px]">{entry.is_dir ? (collapsed.has(entry.path) ? "▸" : "▾") : GLYPH[entry.kind] ?? ""}</span>
              <span className={cx("flex-1 truncate font-mono text-[12px]", entry.is_dir && "font-medium")} title={entry.path}>{name}</span>
              {!entry.is_dir && isDirty(project, entry.path) && <span className="text-warn">●</span>}
              {!entry.is_dir && claims[entry.path] && (
                <span title={`${claimWho(claims[entry.path]!)} travaille sur ce fichier`} className={cx("max-w-[70px] truncate rounded px-1 text-[10px]", isMyClaim(claims[entry.path]) ? "bg-acc/20 text-acc" : "bg-warn/25 text-warn")} data-no-i18n>✋ {isMyClaim(claims[entry.path]) ? "moi" : claimWho(claims[entry.path]!)}</span>
              )}
              {entry.kind === "typst" && (readOnly ? isMain && <span className="text-acc" title="Fichier principal">★</span> : (
                <button title={isMain ? "Fichier principal" : "Définir comme fichier principal"} className={isMain ? "text-acc" : "text-dim opacity-0 hover:text-acc group-hover:opacity-100"}
                  onClick={(e) => { e.stopPropagation(); if (!isMain) void setMainFile(root, entry.path); }}>★</button>
              ))}
              {!entry.is_dir && !isMain && !readOnly && (
                <button title="Insérer dans le code" className="text-dim opacity-0 hover:text-acc group-hover:opacity-100" onClick={(e) => {
                  e.stopPropagation();
                  const rel = pathFromActive(root, entry.path);
                  const t = entry.kind === "typst" ? `#include "${rel}"\n` : entry.kind === "image" || entry.kind === "pdf" ? imageCode(root, entry.path, entry.path) + "\n" : `"${rel}"`;
                  editors[root]?.insert(t);
                }}>⤴</button>
              )}
              {(entry.is_dir || entry.kind === "typst") && !readOnly && (() => {
                const own = spellOff.includes(entry.is_dir ? entry.path + "/" : entry.path);
                const off = own || isSpellOff(spellOff, entry.is_dir ? entry.path + "/" : entry.path);
                return (
                  <button title={off ? (entry.is_dir ? "Orthographe désactivée pour ce dossier : cliquer pour la réactiver" : "Orthographe désactivée pour ce fichier : cliquer pour la réactiver") : (entry.is_dir ? "Ne pas vérifier l'orthographe dans ce dossier" : "Ne pas vérifier l'orthographe de ce fichier")}
                    aria-label={off ? "Réactiver l'orthographe" : "Désactiver l'orthographe"}
                    className={cx("text-[10px] line-through decoration-2", off ? "text-warn" : "text-dim opacity-0 hover:text-acc group-hover:opacity-100")}
                    disabled={off && !own}
                    onClick={(e) => { e.stopPropagation(); void setSpellOff(root, entry.path, entry.is_dir); }} data-no-i18n>abc</button>
                );
              })()}
              {!entry.is_dir && (() => {
                const pinned = isFilePinned(pins, root, entry.path);
                return (
                  <button title={pinned ? "Épinglé : cliquer pour désépingler" : "Épingler : ce fichier sera dans le menu « 📌 Épinglés » (barre de gauche)"} aria-label={pinned ? "Désépingler" : "Épingler"}
                    className={cx("text-[11px]", pinned ? "" : "opacity-0 grayscale hover:grayscale-0 group-hover:opacity-100")}
                    onClick={(e) => { e.stopPropagation(); void togglePinFile(root, entry.path); }}>📌</button>
                );
              })()}
              {!readOnly && <>{!entry.is_dir && <button title="Je travaille sur ce fichier : prévient vos collègues tout de suite, sans rien envoyer de votre travail" className="text-dim opacity-0 hover:text-acc group-hover:opacity-100" onClick={(e) => { e.stopPropagation(); void toggleClaim(root, entry.path); }}>✋</button>}
              <button title="Renommer (double-clic)" className="text-dim opacity-0 hover:text-acc group-hover:opacity-100" onClick={(e) => { e.stopPropagation(); void renameEntry(root, entry.path); }}>✎</button>
              <button title="Supprimer" className="text-dim opacity-0 hover:text-bad group-hover:opacity-100" onClick={(e) => { e.stopPropagation(); void deleteEntry(root, entry.path); }}>✕</button></>}
            </div>
          );
        })}
        {!rows.length && <div className="px-3 py-2 text-dim">Dossier vide.</div>}
      </div>
      {readOnly ? <p className="px-3 pt-4 text-[11px] text-dim">Cliquez sur un fichier pour le lire. Les images et les PDF s'ouvrent aussi.</p> : <><div className={cx("mx-3 mt-4 rounded border border-dashed p-3 text-center text-[12px]", drop ? "border-acc bg-acc/10 text-acc" : "border-line text-dim")}>
        Glissez ici des images, PDF ou fichiers .typ depuis le bureau
        <div className="mt-1 text-[11px]">Ils seront copiés dans {project.selectedDir ? project.selectedDir + "/" : "assets/ (images, PDF) ou la racine (.typ)"}</div>
      </div>
      <div className="px-3 pt-3 text-[11px] text-dim">★ fichier principal · ⤴ insérer dans le code · ✎ renommer · 📌 épingler · ✋ « je travaille dessus » · <span className="line-through">abc</span> sans orthographe</div></>}
    </div>
  );
}
