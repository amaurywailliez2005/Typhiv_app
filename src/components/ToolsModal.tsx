import { useEffect, useState } from "react";
import { backupNow, backupRestore, guard, zipExport, zipImport } from "../actions";
import { api, errMsg, type Backup, type PackageFetch, type ReduceReport } from "../api";
import { toast, useStore } from "../store";
import { summarizePackages } from "../lib/packages";
import { FileCheck } from "./FileCheck";
import { Btn, cx } from "./ui";

const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mb-4 rounded border border-line p-3">
      <h3 className="text-[13px] font-semibold">{title}</h3>
      {hint && <p className="mb-2 text-[12px] text-dim">{hint}</p>}
      {children}
    </section>
  );
}

export function ToolsModal({ root, onClose }: { root: string; onClose: () => void }) {
  const [fonts, setFonts] = useState<[string, boolean][] | null>(null);
  const [report, setReport] = useState<ReduceReport | null>(null);
  const [busy, setBusy] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  const loadFonts = async () => setFonts((await guard(() => api.listFonts(root))) ?? []);
  const reduce = async () => {
    setBusy("reduce");
    const r = await guard(() => api.reduceImages(root, 500, 1600, 78));
    if (r) setReport(r);
    setBusy("");
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[85vh] w-[760px] overflow-auto rounded-lg border border-line bg-pane p-5 shadow-2xl" role="dialog" aria-label="Outils du projet">
        <div className="mb-3 flex items-center"><h2 className="text-[15px] font-semibold">Outils du projet</h2><Btn kind="ghost" className="ml-auto" onClick={onClose}>Fermer</Btn></div>

        <Section title="Archive zip" hint="Sauvegarde ou envoi du projet en un seul fichier. Les fichiers de travail (build/, .typhive/) ne sont pas inclus.">
          <div className="flex flex-wrap gap-2">
            <Btn onClick={() => void zipExport(root, false)}>Exporter sans l'historique Git</Btn>
            <Btn onClick={() => void zipExport(root, true)}>Exporter avec l'historique Git</Btn>
            <Btn onClick={() => { onClose(); void zipImport(); }}>Importer une archive…</Btn>
          </div>
        </Section>

        <Section title="Modèle de projet" hint="Garde ce projet comme point de départ pour de futurs projets (Nouveau projet → Modèle).">
          <div className="flex flex-wrap gap-2">
            <Btn onClick={() => { onClose(); useStore.setState({ modal: { type: "save-template", root } }); }}>Enregistrer comme modèle…</Btn>
            <Btn onClick={() => useStore.setState({ modal: { type: "my-templates" } })}>Gérer mes modèles…</Btn>
          </div>
        </Section>

        <PackagesSection root={root} />

        <BackupsSection root={root} />

        <Section title="Vérifier les fichiers" hint="Cherche les images ou fichiers inclus qui n'existent plus, et ceux que plus rien n'utilise.">
          <FileCheck root={root} />
        </Section>

        <Section title="Alléger les grosses images" hint="Crée des copies réduites (max 1600 px) dans le dossier images-reduites/. Tes originaux ne sont jamais modifiés ; pointe vers les copies si tu veux un PDF plus léger.">
          <Btn disabled={busy === "reduce"} onClick={() => void reduce()}>{busy === "reduce" ? "Réduction…" : "Créer les copies allégées"}</Btn>
          {report && (
            <p className="mt-2 text-[12px]">
              {report.files === 0 ? "Aucune image assez lourde à réduire." : <>✔ {report.files} image(s) : {kb(report.before)} → <b>{kb(report.after)}</b> (copies dans <span className="font-mono">images-reduites/</span>)</>}
            </p>
          )}
        </Section>

        <Section title="Polices disponibles" hint="Dépose des fichiers .ttf / .otf dans le dossier fonts/ de ton projet : ils sont utilisables tout de suite, sur n'importe quel ordinateur qui ouvre le projet.">
          <div className="flex gap-2">
            <Btn onClick={() => void loadFonts()}>{fonts ? "Actualiser" : "Afficher la liste"}</Btn>
            {fonts && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer…" className="flex-1 rounded border border-line bg-bg px-2 py-1 text-[12px]" />}
          </div>
          {fonts && (
            <div className="mt-2 max-h-48 overflow-auto text-[12px]">
              {fonts.filter(([n]) => n.toLowerCase().includes(q.toLowerCase())).map(([n, proj]) => (
                <button key={n} title="Copier le nom" onClick={() => { void navigator.clipboard?.writeText(n); toast("info", `« ${n} » copié`); }} className={cx("flex w-full gap-2 rounded px-2 py-0.5 text-left hover:bg-raise")}>
                  <span>{n}</span>{proj && <span className="rounded bg-acc px-1 text-[10px] text-[var(--on-acc)]">projet</span>}
                </button>
              ))}
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}

function BackupsSection({ root }: { root: string }) {
  const [list, setList] = useState<Backup[] | null>(null);
  const load = () => api.backupList(root).then(setList).catch(() => setList([]));
  useEffect(() => { void load(); }, [root]);
  const when = (t: number) => new Date(t * 1000).toLocaleString();
  return (
    <Section title="Sauvegardes" hint="Copies automatiques du projet, gardées sur cet ordinateur (les 20 dernières). Activez-les dans Réglages ; vous pouvez aussi en créer une à la main.">
      <div className="mb-2"><Btn onClick={() => void backupNow(root).then(load)}>Sauvegarder maintenant</Btn></div>
      {list?.length === 0 && <div className="text-[12px] text-dim">Aucune sauvegarde pour l'instant.</div>}
      {list?.map((b) => (
        <div key={b.id} className="flex items-center gap-2 border-b border-line/60 py-1 text-[12px]">
          <span data-no-i18n>{when(b.time)}</span><span className="text-dim" data-no-i18n>{kb(b.bytes)}</span>
          <Btn className="ml-auto" onClick={() => void backupRestore(root, b.id, when(b.time)).then(load)}>Restaurer</Btn>
        </div>
      ))}
    </Section>
  );
}

function PackagesSection({ root }: { root: string }) {
  const [busy, setBusy] = useState(false);
  const [rep, setRep] = useState<PackageFetch[] | null>(null);
  const run = async () => {
    setBusy(true); setRep(null);
    try { setRep(await api.prefetchPackages(root, false)); } catch (e) { toast("error", errMsg(e)); }
    setBusy(false);
  };
  const sum = rep ? summarizePackages(rep) : null;
  return (
    <Section title="Paquets Typst hors ligne" hint="Les paquets (@preview/…) utilisés par ce projet sont téléchargés la première fois qu'ils servent. Téléchargez-les maintenant, avec connexion, pour pouvoir compiler plus tard sans Internet.">
      <Btn disabled={busy} onClick={() => void run()}>{busy ? "Téléchargement…" : "Paquets utilisés par ce projet"}</Btn>
      {sum && (
        <div className="mt-2 text-[12px]">
          {sum.kind === "none" && <span className="text-dim">Ce projet n'utilise aucun paquet.</span>}
          {sum.kind === "already" && <span className="text-ok">✔ {sum.total === 1 ? "Le paquet utilisé est déjà téléchargé" : `Les ${sum.total} paquets utilisés sont déjà téléchargés`} : rien à faire, ce projet compile hors ligne.</span>}
          {sum.kind === "done" && <span>{sum.total} paquet(s) disponibles hors ligne{sum.fresh ? ` (${sum.fresh} téléchargé(s) à l'instant)` : ""}{sum.failed.length ? `, ${sum.failed.length} en échec` : ""}.</span>}
          {sum.kind === "done" && sum.failed.map((f) => <div key={f.spec} className="text-bad" data-no-i18n>{f.spec} : {f.error}</div>)}
        </div>
      )}
    </Section>
  );
}
