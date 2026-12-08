// Section « Épinglés » de la page d'accueil, repliable comme « Récents » : tous les dossiers et fichiers épinglés,
// rouverts en un clic. (Plus de bouton 📌 dans la barre de gauche ni à côté du nom du projet.)
import { movePinnedFolder, openPinnedFile, openProjectAt, pinPickedFolder, revealFolder, togglePinFile, unpinFolder } from "../actions";
import { PINNED_FILES_PREF, PINNED_PREF, pinnedFileLabel, pinnedFiles, pinnedFolders, pinnedLabels } from "../lib/pinned";
import { useStore } from "../store";
import { Section } from "./TemplateBrowser";
import { cx } from "./ui";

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
