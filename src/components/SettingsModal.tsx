import { useEffect, useState } from "react";
import { checkAppUpdate, reportProblem, openExternal, openLog, saveSettingsPatch, setPref, setUiLang } from "../actions";
import { UI_LANGS, currentLang } from "../i18n";
import { GITHUB_DAYS_PREF, connectionDays } from "../lib/accounts";
import { SPELL_LANGS } from "../lib/spell";
import { addWord, appWords, projectWordsOf, removeWord } from "../spell-actions";
import { ACTIONS, comboOf, checkCombo, defaultCombo, pretty, readOverrides, isMac } from "../lib/keymap";
import { combo } from "../lib/shortcuts";
import { allSnippetsFlat } from "../lib/snippets-flat";
import { askConfirm, toast, useStore } from "../store";
import { Btn, Field, cx } from "./ui";
import { AiSettings } from "./AiSettings";

type Tab = "general" | "language" | "shortcuts" | "ai";

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("general");
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  const tabs: [Tab, string][] = [["general", "Général"], ["language", "Langue et orthographe"], ["shortcuts", "Raccourcis"], ["ai", "Assistant IA"]];
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex h-[min(620px,88vh)] w-[720px] max-w-[96vw] flex-col rounded-lg border border-line bg-pane shadow-2xl" role="dialog" aria-label="Réglages">
        <div className="flex items-center border-b border-line px-4 pt-3">
          <h2 className="mr-4 pb-2 text-[15px] font-semibold">Réglages</h2>
          {tabs.map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={cx("border-b-2 px-3 pb-2 text-[13px]", tab === k ? "border-acc text-fg" : "border-transparent text-dim hover:text-fg")}>{l}</button>
          ))}
          <Btn kind="ghost" className="mb-2 ml-auto" onClick={onClose}>Fermer</Btn>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {tab === "general" && <General />}
          {tab === "language" && <Language />}
          {tab === "shortcuts" && <Shortcuts />}
          {tab === "ai" && <AiSettings />}
        </div>
      </div>
    </div>
  );
}

function General() {
  const s = useStore((st) => st.settings);
  const info = useStore((st) => st.info);
  const up = useStore((st) => st.typstUpdate);
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2"><input type="checkbox" checked={s.autosave} onChange={(e) => void saveSettingsPatch({ autosave: e.target.checked })} /> Enregistrement automatique</label>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={s.prefs["localMode"] === true} onChange={(e) => void setPref("localMode", e.target.checked)} /><span>Mode local (sans Git ni GitHub)<span className="block text-[12px] text-dim">Masque les panneaux Git et Partage. Idéal pour écrire seul sur son ordinateur : activez les sauvegardes automatiques ci-dessous.</span></span></label>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={(s.prefs["autoBackup"] ?? s.prefs["localMode"] === true) === true} onChange={(e) => void setPref("autoBackup", e.target.checked)} /><span>Sauvegardes automatiques<span className="block text-[12px] text-dim">Toutes les 10 minutes, si le projet a changé. Les 20 dernières sont gardées sur cet ordinateur (Outils → Sauvegardes).</span></span></label>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={s.prefs["barNames"] !== false} onChange={(e) => void setPref("barNames", e.target.checked)} /><span>Noms sous les icônes de la barre de gauche<span className="block text-[12px] text-dim">Sans les noms, la barre est plus étroite. Ils se cachent aussi tout seuls quand la fenêtre est très basse.</span></span></label>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={s.prefs["hoverHelp"] !== false} onChange={(e) => void setPref("hoverHelp", e.target.checked)} /><span>Aide au survol du code<span className="block text-[12px] text-dim">Affiche la documentation d'une fonction Typst quand on la survole (Ctrl+clic : aller à sa définition).</span></span></label>
      <label className="flex items-start gap-2"><span className="mt-0.5 shrink-0">Versions automatiques</span><span>
        <select value={String(s.prefs["autoVersionMin"] ?? 0)} onChange={(e) => void setPref("autoVersionMin", Number(e.target.value))} className="px-2 py-1">
          <option value="0">Désactivées</option><option value="5">Toutes les 5 minutes</option><option value="15">Toutes les 15 minutes</option><option value="30">Toutes les 30 minutes</option><option value="60">Toutes les heures</option>
        </select>
        <span className="mt-1 block text-[12px] text-dim">Prend une « photo » du projet à intervalle régulier, si quelque chose a changé. Locale : rien n'est envoyé sur GitHub sans votre clic sur « Envoyer ».</span></span></label>
      {info?.client_id_builtin
        ? <div className="text-[12px] text-dim">Connexion GitHub : prête à l'emploi (Client ID intégré à l'application).</div>
        : <Field label="Client ID GitHub"><input defaultValue={s.github_client_id ?? ""} onBlur={(e) => void saveSettingsPatch({ github_client_id: e.target.value.trim() || null })} className="w-full px-2 py-1.5 font-mono" /></Field>}
      <label className="flex items-start gap-2"><span className="mt-0.5 shrink-0">Rester connecté à GitHub</span><span>
        <select value={String(connectionDays(s.prefs))} onChange={(e) => void setPref(GITHUB_DAYS_PREF, Number(e.target.value))} className="px-2 py-1">
          <option value="1">1 jour</option><option value="7">1 semaine</option><option value="30">1 mois</option><option value="91">3 mois</option><option value="183">6 mois (par défaut)</option><option value="0">Sans limite</option>
        </select>
        <span className="mt-1 block text-[12px] text-dim">Durée maximale, comptée depuis votre dernière connexion. Ensuite, Typhive vous demande de vous reconnecter ; votre travail reste sur l'ordinateur. GitHub coupe aussi de lui-même une connexion qui n'a pas servi pendant 6 mois.</span></span></label>
      <div className="rounded bg-raise p-2 text-[12px] text-dim">
        Typhive {info?.version} ({info?.profile === "dev" ? "développement" : "version finale"}) · Typst {info?.typst}<br />
        {info?.git ? `${info.git}${info.git_bundled ? " (inclus dans l'application)" : " (installé sur l'ordinateur)"}` : "Git introuvable"}
        {up && <div className="mt-1 text-warn">Typst {up.latest} est disponible. <button className="text-acc underline" onClick={() => void openExternal(up.url)}>Voir la version</button></div>}
      </div>
      <Field label="Dépôts de modèles GitHub (un par ligne, « propriétaire/dépôt »)">
        <textarea rows={2} defaultValue={((s.prefs["templateRepos"] ?? []) as string[]).join("\n")} placeholder="mon-ecole/modeles-typst" className="w-full px-2 py-1.5 font-mono text-[12px]"
          onBlur={(e) => void setPref("templateRepos", e.target.value.split("\n").map((l) => l.trim()).filter(Boolean))} />
      </Field>
      <label className="flex items-center gap-2"><input type="checkbox" checked={s.prefs["templateDefaultRepo"] !== false} onChange={(e) => void setPref("templateDefaultRepo", e.target.checked)} /> Inclure les modèles officiels de Typhive</label>
      <label className={cx("flex items-start gap-2", s.prefs["spellEnabled"] === false && "opacity-50")}><input type="checkbox" className="mt-1" disabled={s.prefs["spellEnabled"] === false} checked={s.prefs["spellEnabled"] !== false && s.prefs["grammarOn"] === true} onChange={(e) => { const wanted = e.target.checked; void (async () => {
        if (wanted) {
          const ok = await askConfirm({ title: "Correction de grammaire en ligne", message: "Pour vérifier la grammaire, le texte de vos documents (sans le code) est envoyé au service LanguageTool (languagetool.org) via Internet. N'activez pas cette option pour un document confidentiel. Vous pouvez aussi indiquer votre propre serveur LanguageTool ci-dessous.", confirm: "Activer" });
          useStore.setState({ modal: { type: "settings" } }); // la question a pris la place des Réglages : on les rouvre
          if (!ok) return;
        }
        await setPref("grammarOn", wanted);
      })(); }} /><span>Vérifier aussi la grammaire (en ligne)<span className="block text-[12px] text-dim">Accords, conjugaisons, ponctuation. Nécessite Internet ; le texte est envoyé à LanguageTool. Désactivé par défaut.</span></span></label>
      {s.prefs["grammarOn"] === true && <Field label="Serveur LanguageTool (facultatif)"><input defaultValue={typeof s.prefs["grammarUrl"] === "string" ? (s.prefs["grammarUrl"] as string) : ""} placeholder="https://api.languagetool.org/v2/check" className="w-full px-2 py-1.5 font-mono text-[12px]" onBlur={(e) => void setPref("grammarUrl", e.target.value.trim())} /></Field>}
      {info?.updater && (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2"><input type="checkbox" checked={s.prefs["autoUpdate"] !== false} onChange={(e) => void setPref("autoUpdate", e.target.checked)} /> Rechercher les mises à jour de Typhive</label>
          <Btn onClick={() => void checkAppUpdate(true)}>Vérifier maintenant</Btn>
        </div>
      )}
      <Btn onClick={() => void reportProblem()}>Signaler un problème par mail</Btn>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={s.prefs["syncButton"] === true} onChange={(e) => void setPref("syncButton", e.target.checked)} /><span>Afficher un bouton « Synchroniser »<span className="block text-[12px] text-dim">Récupère puis envoie en un clic. Par défaut, « Récupérer » et « Envoyer » restent séparés.</span></span></label>
      <Btn onClick={() => void openLog()} title="Fichier à m'envoyer en cas de problème">Afficher le journal d'erreurs</Btn>
    </div>
  );
}

function Shortcuts() {
  const prefs = useStore((s) => s.settings.prefs);
  const o = readOverrides(prefs);
  const [rec, setRec] = useState<string | null>(null);
  const others = allSnippetsFlat();

  const setOverrides = (next: Record<string, string>) => void saveSettingsPatch({ prefs: { ...useStore.getState().settings.prefs, shortcuts: next } });

  useEffect(() => {
    if (!rec) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setRec(null);
      const c = combo(e);
      if (!c) return;
      const err = checkCombo(c, readOverrides(useStore.getState().settings.prefs), rec, others);
      if (err) return toast("error", err);
      const next = { ...readOverrides(useStore.getState().settings.prefs) };
      const a = ACTIONS.find((x) => x.id === rec)!;
      if (c === defaultCombo(a)) delete next[rec]; else next[rec] = c;
      setOverrides(next);
      setRec(null);
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [rec]);

  const groups = [...new Set(ACTIONS.map((a) => a.group))];
  return (
    <div>
      <p className="mb-3 text-[12px] text-dim">
        Clique sur une combinaison puis appuie sur les nouvelles touches. {isMac ? "Cmd est la touche principale." : "Ctrl (ou Ctrl+Alt) est conseillé : la touche Windows est réservée au système."} Les raccourcis des snippets se règlent dans le panneau Snippets.
      </p>
      {groups.map((g) => (
        <div key={g} className="mb-3">
          <div className="mb-1 text-[11px] font-semibold uppercase text-dim">{g}</div>
          {ACTIONS.filter((a) => a.group === g).map((a) => (
            <div key={a.id} className="flex items-center gap-2 rounded px-2 py-1 hover:bg-raise">
              <span className="flex-1 text-[13px]">{a.label}</span>
              <button onClick={() => setRec(rec === a.id ? null : a.id)}
                className={cx("min-w-[120px] rounded border px-2 py-0.5 font-mono text-[12px]", rec === a.id ? "animate-pulse border-acc text-acc" : o[a.id] ? "border-acc/60" : "border-line text-dim hover:text-fg")}>
                {rec === a.id ? "Appuie sur les touches…" : pretty(comboOf(a, o))}
              </button>
              <button title="Remettre la valeur d'origine" disabled={!o[a.id]} onClick={() => { const n = { ...o }; delete n[a.id]; setOverrides(n); }} className="w-5 text-dim hover:text-fg disabled:opacity-20">↺</button>
            </div>
          ))}
        </div>
      ))}
      <Btn disabled={!Object.keys(o).length} onClick={() => setOverrides({})}>Tout remettre par défaut</Btn>
    </div>
  );
}

function Language() {
  const prefs = useStore((s) => s.settings.prefs);
  const root = useStore((s) => s.panes[s.focus] ?? s.panes[0] ?? null);
  useStore((s) => s.spellRev);
  const [lang, setLang] = useState<string>("fr");
  const [word, setWord] = useState("");
  const [scope, setScope] = useState<"app" | "project">("app");
  const set = (patch: Record<string, unknown>) => {
    void saveSettingsPatch({ prefs: { ...useStore.getState().settings.prefs, ...patch } });
    useStore.setState((s) => ({ spellRev: s.spellRev + 1 }));
  };
  const ui = (prefs["uiLang"] as string) ?? currentLang();
  const words = [
    ...appWords(lang).map((w) => ({ w, where: "app" as const })),
    ...(root ? projectWordsOf(root, lang).map((w) => ({ w, where: "project" as const })) : []),
  ];
  return (
    <div className="space-y-5">
      <section>
        <h3 className="mb-1 text-[13px] font-semibold">Langue de l'application</h3>
        <div className="flex gap-2">
          {UI_LANGS.map(([k, l]) => (
            <button key={k} onClick={() => void setUiLang(k)} className={cx("rounded border px-3 py-1.5 text-[13px]", ui === k ? "border-acc bg-acc/10 text-acc" : "border-line text-dim hover:text-fg")}>{l}</button>
          ))}
        </div>
      </section>
      <section className="space-y-2">
        <h3 className="text-[13px] font-semibold">Orthographe</h3>
        <label className="flex items-center gap-2"><input type="checkbox" checked={prefs["spellEnabled"] !== false} onChange={(e) => set({ spellEnabled: e.target.checked })} />Souligner les fautes d'orthographe</label>
        <Field label="Langue du texte quand le document n'en indique pas (sinon : #set text(lang: …))">
          <select value={(prefs["spellLang"] as string) ?? "auto"} onChange={(e) => set({ spellLang: e.target.value })} className="px-2 py-1.5">
            <option value="auto">Comme l'application</option>
            {SPELL_LANGS.map((l) => <option key={l} value={l}>{UI_LANGS.find((x) => x[0] === l)?.[1]}</option>)}
          </select>
        </Field>
        <label className={cx("flex items-center gap-2", prefs["spellEnabled"] === false && "opacity-50")}><input type="checkbox" disabled={prefs["spellEnabled"] === false} checked={prefs["spellEnabled"] !== false && prefs["spellAutocorrect"] === true} onChange={(e) => set({ spellAutocorrect: e.target.checked })} />Corriger automatiquement les fautes évidentes en tapant <span className="text-dim">(désactivé par défaut)</span></label>
        {prefs["spellEnabled"] === false && <p className="text-[11px] text-dim">Orthographe désactivée : ni soulignement, ni correction automatique, ni vérification de la grammaire.</p>}
        <p className="text-[11px] text-dim">Les dictionnaires français, anglais et allemand sont inclus : aucune connexion n'est nécessaire.</p>
      </section>
      <section className="space-y-2">
        <h3 className="text-[13px] font-semibold">Mots ajoutés au dictionnaire</h3>
        <div className="flex gap-2">
          {SPELL_LANGS.map((l) => <button key={l} onClick={() => setLang(l)} className={cx("rounded border px-2 py-1 text-[12px]", lang === l ? "border-acc text-acc" : "border-line text-dim")}>{l.toUpperCase()}</button>)}
        </div>
        <div className="flex gap-2">
          <input value={word} onChange={(e) => setWord(e.target.value)} placeholder="Nouveau mot" className="min-w-0 flex-1 px-2 py-1.5" onKeyDown={(e) => { if (e.key === "Enter" && word.trim()) { void addWord(root ?? "", lang as "fr", word.trim(), scope === "project" && root ? "project" : "app"); setWord(""); } }} />
          <select value={scope} onChange={(e) => setScope(e.target.value as "app" | "project")} className="px-2 py-1.5">
            <option value="app">Tous mes projets</option>
            {root && <option value="project">Ce projet</option>}
          </select>
          <Btn disabled={!word.trim()} onClick={() => { void addWord(root ?? "", lang as "fr", word.trim(), scope === "project" && root ? "project" : "app"); setWord(""); }}>Ajouter</Btn>
        </div>
        <div className="max-h-44 overflow-auto rounded border border-line">
          {words.length === 0 && <div className="p-2 text-[12px] text-dim">Aucun mot ajouté pour cette langue.</div>}
          {words.map(({ w, where }) => (
            <div key={where + w} className="flex items-center gap-2 border-b border-line px-2 py-1 text-[12px] last:border-0">
              <span className="flex-1 font-mono">{w}</span>
              <span className="rounded bg-line px-1 text-[10px] text-dim">{where === "app" ? "Application" : "Projet"}</span>
              <button className="text-dim hover:text-bad" title="Retirer" onClick={() => void removeWord(root, lang, w, where)}>✕</button>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-dim">Les mots d'un projet sont dans le fichier <span className="font-mono">.typhive-dictionary.json</span> : ils suivent le projet sur GitHub.</p>
      </section>
    </div>
  );
}
