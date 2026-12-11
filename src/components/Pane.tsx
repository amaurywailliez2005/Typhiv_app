import { useEffect, useRef, useState } from "react";
import {
  closeFolder, copyToEdit, moveProject, renameBlocked, renameProject, revealFolder, closeTab, loadClaims, isMyClaim, claimWho, toggleClaim, compileTarget, duplicateProject, finishTemplateEdit, toggleTemplateFlag, updateTemplate, exportDoc, toggleFollow, openProjectAt, pickAndOpenProject, setActive,
  setCompileMode, setPref, setView,
} from "../actions";
import { currentLang, t } from "../i18n";
import { clampPreviewPct, pctFromPointer, PREVIEW_DEFAULT } from "../lib/split";
import { basename } from "../lib/tree";
import { isDirty, useStore, type Project } from "../store";
import { ConflictView } from "./ConflictView";
import { Editor } from "./Editor";
import { MarkdownView } from "./MarkdownView";
import { FileViewer } from "./FileViewer";
import { Preview } from "./Preview";
import { Btn, Seg, cx } from "./ui";

export function Pane({ index, root }: { index: number; root: string }) {
  const project = useStore((s) => s.projects[root]);
  const follow = useStore((s) => s.settings.prefs["previewFollow"] === true);
  const panes = useStore((s) => s.panes);
  const projects = useStore((s) => s.projects);
  const focus = useStore((s) => s.focus);
  const [pdfMenu, setPdfMenu] = useState(false);
  const [dirMenu, setDirMenu] = useState(false);
  const tplName = useStore((s) => s.templateOf[root]);
  const templateEdit = useStore((s) => s.templateEdit[root]);
  const claims = useStore((s) => s.claims[root]);
  const readOnly = useStore((s) => s.readOnly[root]);
  const bannerHiddenFor = useStore((s) => s.settings.prefs["templateBannerHidden"]);
  const bannerHidden = Array.isArray(bannerHiddenFor) && bannerHiddenFor.includes(root);
  const setBanner = (hide: boolean) => {
    const list = (Array.isArray(bannerHiddenFor) ? bannerHiddenFor : []).filter((r) => r !== root);
    void setPref("templateBannerHidden", hide ? [...list, root] : list);
  };
  const savedPct = useStore((s) => s.settings.prefs["previewPct"]);
  const rowRef = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<number | null>(null);
  const pct = live ?? clampPreviewPct(savedPct);
  const noRename = useStore((s) => renameBlocked(s, root));
  const livePct = useRef<number | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const box = rowRef.current?.getBoundingClientRect();
    if (!box) return;
    const move = (ev: MouseEvent) => { const v = pctFromPointer(ev.clientX, box.left, box.width); livePct.current = v; setLive(v); };
    const up = () => {
      stopDrag.current?.();
      const v = livePct.current;
      livePct.current = null;
      if (v !== null) void setPref("previewPct", v).finally(() => setLive(null));
    };
    stopDrag.current = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); document.body.style.userSelect = ""; document.body.style.cursor = ""; stopDrag.current = null; };
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  if (!project) return null;
  const split = panes.length > 1;
  const target = compileTarget(project);
  const active = project.active;
  const kind = active ? project.tree.find((e) => e.path === active)?.kind : undefined;
  const isText = active !== null && project.buffers[active] !== undefined;
  const view = project.view;

  return (
    <div className={cx("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-r border-line border-t-2", split && focus === index ? "border-t-acc" : "border-t-transparent")}
      onMouseDown={() => useStore.setState({ focus: index })}>
      <header className="relative flex flex-wrap items-center gap-2 border-b border-line bg-pane px-2 py-1.5">
        {split ? (
          <select value={root} onChange={(e) => e.target.value === "__open" ? void pickAndOpenProject(index) : void openProjectAt(e.target.value, index)} className="max-w-[20rem] px-1 py-1 text-[13px] font-semibold text-acc">
            {Object.keys(projects).map((r) => <option key={r} value={r}>{projects[r].name}</option>)}
            <option value="__open">Ouvrir un autre dossier…</option>
          </select>
        ) : (
          <span className="flex min-w-0 max-w-[24rem] items-center gap-1.5 rounded-md border border-acc/40 bg-acc/10 px-2 py-0.5 text-[14px] font-semibold text-acc"
            title={t("Projet ouvert : {name}\n{root}", { name: project.name, root })}>
            <span aria-hidden>📁</span>
            <span className="truncate" data-no-i18n>{project.name}</span>
          </span>
        )}
        <Seg value={project.compileMode} onChange={(m) => setCompileMode(root, m)} options={[
          ["main", "Fichier principal", `Compile ${project.main ?? "(aucun)"} et tout ce qu'il inclut`],
          ["current", "Fichier ouvert", "Compile uniquement l'onglet actif"],
        ]} />
        <span className="font-mono text-[11px] text-dim" title="Fichier compilé">→ {target ?? "aucun fichier"}</span>
        <div className="ml-auto flex items-center gap-2">
          <Seg value={view} onChange={(v) => setView(root, v)} options={[["both", "Les deux"], ["code", "Code"], ["preview", "Aperçu"]]} />
          <Btn title="Afficher le document en plein écran, page par page (F5)" onClick={() => useStore.setState({ presenting: true })}>▶ Présenter</Btn>
          <Btn aria-pressed={follow} kind={follow ? "primary" : "plain"}
            title={follow ? "Activé : l'aperçu suit ce que vous écrivez. Cliquer pour le laisser fixe." : "Cliquer : l'aperçu va à l'endroit du curseur (ou de la sélection) puis suit ce que vous écrivez. Ctrl+J : y aller une seule fois."}
            onClick={() => void toggleFollow(root)}>⇢ Aperçu</Btn>
          <div className="relative">
            <Btn kind="primary" onClick={() => setPdfMenu(!pdfMenu)}>⬇ Exporter</Btn>
            {pdfMenu && (
              <div className="absolute right-0 top-8 z-20 w-72 rounded border border-line bg-raise p-1 shadow-xl" onMouseLeave={() => setPdfMenu(false)}>
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" title="Avant d'envoyer : erreurs, choses à faire, surlignages, figures sans légende, langues vides"
                  onClick={() => { setPdfMenu(false); useStore.setState({ modal: { type: "ready", root } }); }}>✓ Prêt à rendre ? Vérifier avant d'envoyer…</button>
                <div className="my-1 border-t border-line" />
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setPdfMenu(false); void exportDoc(root, "pdf", "ask"); }}>PDF — enregistrer sous…</button>
                {!readOnly && <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setPdfMenu(false); void exportDoc(root, "pdf", "build"); }}>PDF — dossier build/ du projet</button>}
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" title="Norme d'archivage PDF/A-2b, parfois exigée pour un travail de diplôme ou une administration. Même rendu que le PDF normal."
                  onClick={() => { setPdfMenu(false); void exportDoc(root, "pdfa", "ask"); }}>PDF/A (archivage) — enregistrer sous…</button>
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setPdfMenu(false); void exportDoc(root, "png", "ask"); }}>Images PNG (une par page)…</button>
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setPdfMenu(false); void exportDoc(root, "svg", "ask"); }}>Images SVG (une par page)…</button>
              </div>
            )}
          </div>
          {!readOnly && <Btn title="Zip, polices, fichiers inutilisés, images lourdes" onClick={() => useStore.setState({ modal: { type: "tools", root } })}>Outils</Btn>}
          <div className="relative">
            <Btn title="Changer ou fermer le dossier" onClick={() => setDirMenu(!dirMenu)}>Dossier ▾</Btn>
            {dirMenu && (
              <div className="absolute right-0 top-8 z-20 w-60 rounded border border-line bg-raise p-1 shadow-xl" onMouseLeave={() => setDirMenu(false)}>
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setDirMenu(false); void pickAndOpenProject(index); }}>Ouvrir un autre dossier…</button>
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setDirMenu(false); useStore.setState({ modal: { type: "welcome-new" } }); }}>Nouveau projet…</button>
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setDirMenu(false); useStore.setState({ modal: { type: "clone" } }); }}>Cloner depuis GitHub… <span className="text-dim">Ctrl+Maj+O</span></button>
                <div className="my-1 border-t border-line" />
                {!templateEdit && <>
                {!noRename && <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" title="Change le nom du dossier sur l'ordinateur et, si vous le voulez, du projet sur GitHub" onClick={() => { setDirMenu(false); void renameProject(root); }}>Renommer le projet…</button>}
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" title="Le range ailleurs sur l'ordinateur ; rien ne change sur GitHub" onClick={() => { setDirMenu(false); void moveProject(root); }}>Déplacer le dossier…</button>
                </>}
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" title="Montre ce dossier dans l'Explorateur de fichiers" onClick={() => { setDirMenu(false); void revealFolder(root); }}>Ouvrir l'emplacement du dossier</button>
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setDirMenu(false); useStore.setState({ modal: { type: "git-manage" } }); }}>Gérer Git et GitHub…</button>
                {readOnly
                  ? <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setDirMenu(false); void copyToEdit(root); }}>Faire ma copie modifiable…</button>
                  : <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setDirMenu(false); void duplicateProject(root); }}>Dupliquer ce projet…</button>}
                {tplName && !readOnly && <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setDirMenu(false); void updateTemplate(root); }}>Mettre à jour le modèle</button>}
                {tplName && bannerHidden && <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setDirMenu(false); setBanner(false); }}>Afficher le bandeau du modèle</button>}
                {!readOnly && <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setDirMenu(false); void toggleTemplateFlag(root); }}>{tplName ? "Ce projet n'est plus un modèle" : "Ce projet est un modèle…"}</button>}
                <div className="my-1 border-t border-line" />
                <button className="w-full rounded px-2 py-1.5 text-left hover:bg-line" onClick={() => { setDirMenu(false); void closeFolder(index); }}>Fermer ce dossier</button>
              </div>
            )}
          </div>
        </div>
      </header>

      {readOnly && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-acc/10 px-3 py-1.5 text-[12px]" role="status" data-testid="read-only-bar">
          <span><b>👁 Lecture seule.</b> Sur GitHub, vous pouvez lire ce projet mais pas le modifier. Vous pouvez parcourir les fichiers, compiler et exporter le PDF.</span>
          <Btn className="ml-auto" title="Crée une copie à vous, sans lien avec le projet d'origine, que vous pouvez modifier" onClick={() => void copyToEdit(root)}>Faire ma copie modifiable…</Btn>
        </div>
      )}
      {templateEdit && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-warn/15 px-3 py-1.5 text-[12px]" role="status">
          <span>✏️ Vous modifiez le modèle « <b data-no-i18n>{templateEdit.name}</b> ». Ce que vous enregistrez ici change le modèle (les projets déjà créés avec lui ne bougent pas).</span>
          <Btn kind="primary" title="Enregistre les fichiers puis referme le modèle" onClick={() => void finishTemplateEdit(root)}>Enregistrer</Btn>
        </div>
      )}
      {tplName && !bannerHidden && !readOnly && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-acc/10 px-3 py-1.5 text-[12px]">
          <span>📐 Ce dossier est le modèle « <b data-no-i18n>{tplName}</b> ».</span>
          <Btn title="Remplace le modèle enregistré par l'état actuel de ce dossier" onClick={() => void updateTemplate(root)}>Mettre à jour le modèle</Btn>
          <Btn title="Crée une copie indépendante pour travailler dessus" onClick={() => void duplicateProject(root)}>Créer un projet à partir de celui-ci</Btn>
          <button className="ml-auto rounded px-1.5 py-0.5 text-dim hover:bg-raise hover:text-fg" title="Masquer ce bandeau pour ce dossier (il reste accessible dans le menu « Dossier »)" aria-label="Fermer le bandeau" onClick={() => setBanner(true)}>✕</button>
        </div>
      )}
      {project.conflict ? <ConflictView project={project} /> : (
        <div ref={rowRef} className={cx("flex min-h-0 flex-1 overflow-hidden", split ? "flex-col" : "flex-row")}>
          {view !== "preview" && (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-r border-line">
              {(() => {
                const c = active ? claims?.[active] : undefined;
                if (!c || isMyClaim(c) || readOnly) return null;
                return (
                  <div role="alert" data-testid="claim-bar" className="flex flex-wrap items-center gap-2 border-b-2 border-bad bg-bad/15 px-3 py-1.5 text-[12px] font-medium text-bad">
                    <span>{`✋ ${claimWho(c)} travaille sur ce fichier depuis le ${new Date(c.since).toLocaleDateString(currentLang())}. Parlez-lui avant de le modifier : vos changements risquent de se chevaucher.`}</span>
                    <button className="ml-auto rounded border border-bad/60 px-2 py-0.5 hover:bg-bad/20" title="Relit les réservations en ligne" onClick={() => void loadClaims(root)}>↻ Vérifier</button>
                    <button className="rounded border border-bad/60 px-2 py-0.5 hover:bg-bad/20" title="Réserver ce fichier à votre nom (vos collègues seront prévenus)" onClick={() => void toggleClaim(root, active!)}>Prendre la main</button>
                  </div>
                );
              })()}
              <Tabs project={project} />
              <div className={cx("relative min-h-0 flex-1 overflow-hidden",)}>
                {active && isText && <Editor key={readOnly ? root + " (lecture seule)" : root} root={root} path={active} />}
                {active && !isText && (kind === "image" || kind === "pdf") && <FileViewer root={root} path={active} kind={kind} />}
                {!active && <div className="grid h-full place-items-center text-dim">Ouvrez un fichier dans la liste de gauche.</div>}
              </div>
            </div>
          )}
          {view === "both" && !split && (
            <div role="separator" aria-orientation="vertical" title="Glisser pour agrandir ou réduire la zone de code (double-clic : rétablir)"
              className="group relative z-10 -mx-[3px] w-[7px] shrink-0 cursor-col-resize" onMouseDown={startResize} onDoubleClick={() => void setPref("previewPct", PREVIEW_DEFAULT)}>
              <div className="mx-auto h-full w-px bg-line transition-colors group-hover:w-[3px] group-hover:bg-acc" />
            </div>
          )}
          {view !== "code" && <div data-tour="preview" className={cx("flex min-h-0 min-w-0 flex-col overflow-hidden", view === "both" && !split ? "shrink-0" : "flex-1")} style={view === "both" && !split ? { width: `${pct}%` } : undefined}>{active && /\.(md|markdown)$/i.test(active) && isText ? <MarkdownView root={root} path={active} /> : <Preview root={root} project={project} />}</div>}
        </div>
      )}
    </div>
  );
}

function Tabs({ project }: { project: Project }) {
  return (
    <div className="flex overflow-x-auto border-b border-line bg-pane">
      {project.tabs.map((f) => (
        <div key={f} className={cx("flex items-center whitespace-nowrap border-r border-line", project.active === f ? "border-t-2 border-t-acc bg-bg" : "text-dim")}>
          <button title={f} onClick={() => setActive(project.root, f)} className="py-1.5 pl-3 pr-1 font-mono text-[12px]">
            {basename(f)}{isDirty(project, f) && <span className="text-warn"> ●</span>}
          </button>
          <button aria-label={`Fermer ${f}`} className="px-1.5 text-dim hover:text-fg" onClick={() => void closeTab(project.root, f)}>×</button>
        </div>
      ))}
    </div>
  );
}
