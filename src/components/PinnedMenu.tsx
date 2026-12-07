// Menu « 📌 Épinglés » : tous les dossiers et fichiers épinglés, ouverts en un clic, et de quoi épingler ou désépingler.
// Le même contenu sert dans la barre de gauche (toujours visible) et dans l'en-tête d'un projet ; sur la page d'accueil,
// c'est une section repliable comme « Récents » (PinnedSection).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { movePinnedFolder, openPinnedFile, openProjectAt, pinPickedFolder, revealFolder, togglePinFile, togglePinFolder, unpinFolder } from "../actions";
import { t } from "../i18n";
import { PINNED_FILES_PREF, PINNED_PREF, isFilePinned, isPinned, pinnedFileLabel, pinnedFiles, pinnedFolders, pinnedLabels, samePath } from "../lib/pinned";
import { useStore } from "../store";
import { Section } from "./TemplateBrowser";
import { Btn, cx } from "./ui";

/** Ferme un menu ouvert par un clic à côté ou par Échap. */
function useCloseOutside(open: boolean, close: () => void) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", down); window.removeEventListener("keydown", key); };
  }, [open, close]);
  return box;
}

/** Nombre total d'éléments épinglés (dossiers + fichiers). */
function usePinnedCount(): number {
  const folders = useStore((s) => s.settings.prefs[PINNED_PREF]);
  const files = useStore((s) => s.settings.prefs[PINNED_FILES_PREF]);
  return pinnedFolders({ [PINNED_PREF]: folders }).length + pinnedFiles({ [PINNED_FILES_PREF]: files }).length;
}

const Item = ({ children, onClick, title }: { children: ReactNode; onClick: () => void; title?: string }) => (
  <button role="menuitem" className="w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-line" title={title} onClick={onClick}>{children}</button>
);

/**
 * Contenu du menu. `current` = dossier ouvert (dans ce volet, ou celui au premier plan) ; `pane` = volet où ouvrir ;
 * `done` = fermer le menu après un choix.
 */
export function PinnedList({ current, pane, done }: { current?: string; pane?: number; done: () => void }) {
  const foldersRaw = useStore((s) => s.settings.prefs[PINNED_PREF]);
  const filesRaw = useStore((s) => s.settings.prefs[PINNED_FILES_PREF]);
  const activeFile = useStore((s) => (current ? s.projects[current]?.active ?? null : null));
  const isFile = useStore((s) => (current && activeFile ? s.projects[current]?.tree.some((e) => e.path === activeFile && !e.is_dir) ?? false : false));
  const folders = pinnedFolders({ [PINNED_PREF]: foldersRaw });
  const files = pinnedFiles({ [PINNED_FILES_PREF]: filesRaw });
  const labels = pinnedLabels(folders);
  const folderHere = current ? isPinned(folders, current) : false;
  const fileHere = current && activeFile ? isFilePinned(files, current, activeFile) : false;
  return (
    <div role="menu" aria-label="Épinglés">
      <div className="px-2 py-1 text-[11px] font-semibold text-dim">Dossiers épinglés</div>
      {folders.length === 0 && <div className="px-2 pb-1 text-[12px] text-dim">Aucun dossier épinglé.</div>}
      {folders.map((p, i) => {
        const here = !!current && samePath(p, current);
        return (
          <div key={p} className="group flex items-center rounded hover:bg-line">
            <button role="menuitem" className="min-w-0 flex-1 px-2 py-1 text-left" title={p} onClick={() => { done(); void openProjectAt(p, pane); }}>
              <span className={cx("block truncate text-[13px]", here && "font-semibold text-acc")} data-no-i18n>📁 {labels[i]}</span>
              <span className="block truncate font-mono text-[10px] text-dim" data-no-i18n>{p}</span>
            </button>
            <div className="flex shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
              <button className="px-1 text-dim hover:text-fg disabled:opacity-30" disabled={i === 0} title="Monter" aria-label="Monter" onClick={() => void movePinnedFolder(p, -1)}>↑</button>
              <button className="px-1 text-dim hover:text-fg disabled:opacity-30" disabled={i === folders.length - 1} title="Descendre" aria-label="Descendre" onClick={() => void movePinnedFolder(p, 1)}>↓</button>
              <button className="px-1.5 text-dim hover:text-bad" title="Désépingler (le dossier n'est pas supprimé)" aria-label="Désépingler" onClick={() => void unpinFolder(p)}>✕</button>
            </div>
          </div>
        );
      })}
      <div className="mt-1 px-2 py-1 text-[11px] font-semibold text-dim">Fichiers épinglés</div>
      {files.length === 0 && <div className="px-2 pb-1 text-[12px] text-dim">Aucun fichier épinglé. Dans la liste des fichiers d'un projet, cliquez sur 📌 à côté d'un fichier.</div>}
      {files.map((f) => {
        const { name, project } = pinnedFileLabel(f);
        const here = !!current && samePath(f.root, current) && f.path === activeFile;
        return (
          <div key={`${f.root}\n${f.path}`} className="group flex items-center rounded hover:bg-line">
            <button role="menuitem" className="min-w-0 flex-1 px-2 py-1 text-left" title={`${f.root} › ${f.path}`} onClick={() => { done(); void openPinnedFile(f, pane); }}>
              <span className={cx("block truncate text-[13px]", here && "font-semibold text-acc")} data-no-i18n>📄 {name}</span>
              <span className="block truncate text-[10px] text-dim" data-no-i18n>{project} › {f.path}</span>
            </button>
            <button className="shrink-0 px-1.5 text-dim opacity-0 hover:text-bad group-hover:opacity-100 focus:opacity-100" title="Désépingler (le fichier n'est pas supprimé)" aria-label="Désépingler"
              onClick={() => void togglePinFile(f.root, f.path)}>✕</button>
          </div>
        );
      })}
      <div className="my-1 border-t border-line" />
      {current && (
        <Item onClick={() => { done(); void togglePinFolder(current); }}>{folderHere ? "Désépingler ce dossier" : "📌 Épingler ce dossier"}</Item>
      )}
      {current && activeFile && isFile && (
        <Item onClick={() => { done(); void togglePinFile(current, activeFile); }}>
          <span data-no-i18n>{fileHere ? t("Désépingler le fichier ouvert ({name})", { name: activeFile.split("/").pop() ?? activeFile }) : t("📌 Épingler le fichier ouvert ({name})", { name: activeFile.split("/").pop() ?? activeFile })}</span>
        </Item>
      )}
      <Item onClick={() => { done(); void pinPickedFolder(); }}>Épingler un autre dossier…</Item>
    </div>
  );
}

/**
 * Bouton avec menu déroulant. `compact` = bouton court (en-tête d'un projet), sinon bouton avec son nom (page d'accueil).
 */
export function PinnedMenu({ current, pane, compact, align = "left" }: { current?: string; pane?: number; compact?: boolean; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const box = useCloseOutside(open, close);
  const n = usePinnedCount();
  return (
    <div className="relative" ref={box}>
      <Btn className={compact ? undefined : "px-4 py-2"} aria-haspopup="menu" aria-expanded={open}
        title="Dossiers et fichiers épinglés : les rouvrir en un clic" onClick={() => setOpen(!open)}>
        {compact ? "📌 ▾" : t("📌 Épinglés ({n}) ▾", { n })}
      </Btn>
      {open && (
        <div className={cx("absolute top-full z-30 mt-1 max-h-[70vh] w-80 overflow-auto rounded border border-line bg-raise p-1 shadow-xl", align === "right" ? "right-0" : "left-0")}>
          <PinnedList current={current} pane={pane} done={close} />
        </div>
      )}
    </div>
  );
}

/**
 * Section « Épinglés » de la page d'accueil, repliable comme « Récents » : une ligne par dossier ou fichier,
 * avec au survol de quoi le monter, le descendre, le montrer dans l'Explorateur ou le désépingler.
 */
export function PinnedSection() {
  const foldersRaw = useStore((s) => s.settings.prefs[PINNED_PREF]);
  const filesRaw = useStore((s) => s.settings.prefs[PINNED_FILES_PREF]);
  const folders = pinnedFolders({ [PINNED_PREF]: foldersRaw });
  const files = pinnedFiles({ [PINNED_FILES_PREF]: filesRaw });
  const labels = pinnedLabels(folders);
  const hover = "px-2 text-dim opacity-0 group-hover:opacity-100 focus:opacity-100";
  return (
    <Section prefKey="welcomePinnedOpen" title="Épinglés" count={folders.length + files.length}
      right={<button className="text-[11px] text-dim hover:text-fg" title="Choisir un dossier à garder sous la main" onClick={() => void pinPickedFolder()}>Épingler un dossier…</button>}>
      {folders.length + files.length === 0 && (
        <div className="text-dim">Rien d'épinglé pour l'instant. Survolez un projet dans « Récents » et cliquez sur 📌, ou cliquez sur 📌 à côté d'un fichier dans un projet.</div>
      )}
      <div data-testid="welcome-pinned">
        {folders.map((p, i) => (
          <div key={p} className="group flex items-center rounded hover:bg-raise">
            <button onClick={() => void openProjectAt(p)} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left" title={p}>
              <span className="font-medium" data-no-i18n>📁 {labels[i]}</span> <span className="font-mono text-[11px] text-dim" data-no-i18n>{p}</span>
            </button>
            <button className={cx(hover, "hover:text-fg disabled:invisible")} disabled={i === 0} title="Monter" aria-label="Monter" onClick={() => void movePinnedFolder(p, -1)}>↑</button>
            <button className={cx(hover, "hover:text-fg disabled:invisible")} disabled={i === folders.length - 1} title="Descendre" aria-label="Descendre" onClick={() => void movePinnedFolder(p, 1)}>↓</button>
            <button className={cx(hover, "hover:text-fg")} title="Montre ce dossier dans l'Explorateur de fichiers" aria-label="Ouvrir l'emplacement" onClick={() => void revealFolder(p)}>📂</button>
            <button className={cx(hover, "hover:text-bad")} title="Désépingler (le dossier n'est pas supprimé)" aria-label="Désépingler" onClick={() => void unpinFolder(p)}>✕</button>
          </div>
        ))}
        {files.map((f) => {
          const { name, project } = pinnedFileLabel(f);
          return (
            <div key={`${f.root}\n${f.path}`} className="group flex items-center rounded hover:bg-raise">
              <button onClick={() => void openPinnedFile(f)} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left" title={`${f.root} › ${f.path}`}>
                <span className="font-medium" data-no-i18n>📄 {name}</span> <span className="text-[11px] text-dim" data-no-i18n>{project} › {f.path}</span>
              </button>
              <button className={cx(hover, "hover:text-bad")} title="Désépingler (le fichier n'est pas supprimé)" aria-label="Désépingler" onClick={() => void togglePinFile(f.root, f.path)}>✕</button>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

/** Bouton 📌 de la barre de gauche : toujours visible, ouvre la liste de tout ce qui est épinglé. */
export function PinnedRailButton() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const box = useCloseOutside(open, close);
  const n = usePinnedCount();
  const current = useStore((s) => (s.home ? undefined : s.panes[s.focus] ?? s.panes[0]));
  return (
    <div className="relative" ref={box}>
      <button title="Épinglés : vos dossiers et fichiers favoris, à un clic" aria-label="Épinglés" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
        className={cx("relative grid h-10 w-10 place-items-center rounded text-[17px]", open ? "bg-raise" : "opacity-70 hover:opacity-100")}>
        📌
        {n > 0 && <span className="absolute right-0.5 top-0.5 rounded-full bg-line px-1 text-[9px] text-fg">{n}</span>}
      </button>
      {open && (
        <div className="fixed left-14 top-12 z-[65] max-h-[75vh] w-80 overflow-auto rounded-lg border border-line bg-pane p-1 shadow-2xl">
          <PinnedList current={current} done={close} />
        </div>
      )}
    </div>
  );
}
