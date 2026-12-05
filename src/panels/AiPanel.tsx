import { useEffect, useMemo, useRef, useState } from "react";
import { api, errMsg, type AiRequest } from "../api";
import { openExternal, openFile, refreshTree, setBuffer, setPref } from "../actions";
import { currentLang } from "../i18n";
import { findInstructions, INSTRUCTIONS_FILE, addMsg, aiConfig, deleteChat, dropLastError, loadChats, newChat, renameChat, saveChats, setEditState, splitCode, toSend, withProjectProvider, type AiChats, type AiMsg } from "../lib/ai";
import { addReviews, decide, hasReview, parseKey, reviewKey, setDecider, type Review } from "../lib/ai-review";
import { t } from "../i18n";
import { applyEdit, editLines, fixQuestion, matchPath, parseEdits, placeEdit, showAt, usefulText, type AiEdit, type EditState, type FailedEdit } from "../lib/ai-edits";
import { editors } from "../lib/bridge";
import { renderMarkdown } from "../lib/markdown";
import { askConfirm, askText, getProject, type Project, toast, updateProject, useStore } from "../store";
import { Btn, cx } from "../components/ui";
import { PresetOptions, PresetSettings } from "../components/AiSettings";

type Scope = "none" | "file" | "project";

const INSTRUCTIONS_TEMPLATE = "# Consignes pour l'assistant IA\n\nÉcrivez ici ce que l'IA doit toujours respecter dans ce projet. Par exemple :\n\n- Le document est en anglais, ton formel.\n- Citer les sources avec @clé (fichier bibliography.bib).\n- Ne pas modifier metadata.typ.\n- Pour tout nouveau texte, imiter le style de main/01-intro.typ (titres, figures, tableaux, ton).\n\nL'IA suit déjà le style du projet (langue, titres, fonctions, réglages) : ce fichier sert à préciser ce qu'elle ne peut pas deviner. Il peut être rangé dans n'importe quel dossier.\n";
/** Sites où coller la demande (versions web gratuites). */
const SITES: [string, string][] = [
  ["ChatGPT", "https://chatgpt.com"], ["Gemini", "https://gemini.google.com"], ["Claude", "https://claude.ai"], ["Copilot", "https://copilot.microsoft.com"],
  ["Le Chat", "https://chat.mistral.ai"], ["Grok", "https://grok.com"], ["DeepSeek", "https://chat.deepseek.com"],
];

// Questions en cours (par discussion) : la réponse est rangée même si le panneau a été fermé entre-temps.
const pending = new Set<string>();
const EVENT = "typhive-ai-chats";
const changed = () => window.dispatchEvent(new Event(EVENT));

// Décision prise dans l'éditeur ou le panneau (Accepter, Refuser, introuvable) : rangée dans le message de l'IA.
setDecider((root, key, state) => {
  const k = parseKey(key);
  if (!k) return;
  const data = loadChats(root);
  const msg = data.chats.find((c) => c.id === k.chatId)?.msgs[k.msg];
  if (!msg || msg.error) return;
  saveChats(root, setEditState(data, k.chatId, k.msg, k.edit, state, parseEdits(msg.content).edits.length));
  changed();
});

/** Modifications d'un message ; un chemin de fichier mal deviné par l'IA est remplacé par le fichier du projet qui lui correspond. */
function editsOf(root: string, content: string): { text: string; edits: AiEdit[] } {
  const parsed = parseEdits(content);
  const files = (getProject(root)?.tree ?? []).filter((x) => !x.is_dir).map((x) => x.path);
  return { text: parsed.text, edits: parsed.edits.map((e) => (e.search.trim() ? { ...e, file: matchPath(e.file, files) } : e)) };
}

/** Met en relecture dans l'éditeur les modifications encore en attente d'un message de l'IA. Renvoie le 1er fichier concerné. */
function reviewMessage(root: string, chatId: string, index: number, m: AiMsg): string | null {
  if (m.role !== "assistant" || m.error) return null;
  const edits = editsOf(root, m.content).edits;
  const tree = getProject(root)?.tree ?? [];
  const list: Review[] = [];
  edits.forEach((e, i) => {
    if ((m.edits?.[i] ?? "todo") !== "todo") return;
    if (!tree.some((x) => x.path === e.file && !x.is_dir)) return; // création de fichier : seulement dans le panneau
    list.push({ key: reviewKey(chatId, index, i), file: e.file, search: e.search, replace: e.replace, count: edits.length });
  });
  addReviews(root, list);
  return list[0]?.file ?? null;
}

/** Ouvre le fichier d'une modification et fait défiler jusqu'à elle. */
async function reveal(root: string, file: string, key: string) {
  await openFile(root, file);
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 60));
    if (getProject(root)?.active === file && editors[root]?.aiReveal(key)) return;
  }
}

/**
 * Clic sur une modification dans le panneau : ouvre son fichier à l'endroit voulu. En attente de relecture : on la montre
 * dans le code (rouge / vert) ; déjà décidée : le curseur va au passage (nouveau si acceptée, ancien sinon).
 */
async function showEdit(root: string, e: AiEdit, key: string, state: EditState) {
  if (!getProject(root)?.tree.some((x) => x.path === e.file && !x.is_dir)) {
    toast("info", t("Le fichier « {file} » n'existe pas (encore) dans le projet.", { file: e.file }));
    return;
  }
  if (state === "todo" && hasReview(root, key)) { await reveal(root, e.file, key); return; }
  await openFile(root, e.file);
  for (let i = 0; i < 10; i++) {
    const h = editors[root];
    if (getProject(root)?.active === e.file && h && h.getText() === getProject(root)?.buffers[e.file]) {
      const at = showAt(h.getText(), e, state === "ok");
      if (at !== null) h.goToOffset(at);
      else if (state === "missing" || state === "ambiguous") toast("info", "Le passage cité par l'IA n'est pas dans ce fichier : il est ouvert, mais sans endroit précis à montrer.");
      h.focus();
      return;
    }
    await new Promise((r) => setTimeout(r, 60));
  }
}

/** Erreurs de compilation actuelles, en texte, pour l'IA. */
function problemsText(p: Project | undefined): string | null {
  const ds = p?.compile.diagnostics ?? [];
  const errs = [...ds.filter((d) => d.severity === "error").slice(0, 15), ...ds.filter((d) => d.severity === "warning").slice(0, 5)];
  if (!errs.length) return null;
  return errs.map((d) => `${d.severity === "error" ? "erreur" : "avertissement"} ${d.file ?? p?.main ?? "?"}:${d.line}:${d.column} : ${d.message}${d.hints.length ? " (" + d.hints.join(" ; ") + ")" : ""}`).join("\n");
}

function buildReq(root: string, scope: Scope, messages: { role: string; content: string }[]): AiRequest {
  const prefs = useStore.getState().settings.prefs;
  const cfg = aiConfig(prefs, root);
  const p = getProject(root);
  const unsaved = p ? Object.fromEntries(Object.entries(p.buffers).filter(([k, v]) => p.saved[k] !== v)) : {};
  let line: number | null = null;
  try { line = p?.active ? editors[root]?.cursor().line ?? null : null; } catch { /* éditeur pas prêt */ }
  const kind = cfg.preset.kind === "web" ? "openai" : cfg.preset.kind;
  return {
    provider: cfg.preset.id, kind, base: cfg.base || null, model: cfg.model, lang: currentLang(),
    scope, rootPath: scope === "none" ? null : root, main: p?.main ?? null, active: p?.active ?? null, line, unsaved, messages,
    problems: problemsText(p),
  };
}

/** Pose une question (ou, si `question` est null, renvoie la dernière) ; la réponse est ajoutée à la discussion. */
async function ask(root: string, chatId: string, question: string | null, scope: Scope) {
  let data = loadChats(root);
  if (question !== null) data = addMsg(data, chatId, { role: "user", content: question });
  saveChats(root, data);
  pending.add(chatId);
  changed();
  let reply: AiMsg;
  try {
    const content = await api.aiChat(buildReq(root, scope, toSend(data.chats.find((c) => c.id === chatId)?.msgs ?? [])));
    reply = { role: "assistant", content };
  } catch (e) {
    reply = { role: "assistant", content: errMsg(e), error: true };
  }
  pending.delete(chatId);
  addReply(root, chatId, reply);
}

/** Range la réponse ; ses modifications s'affichent aussitôt dans le code (1er fichier ouvert à l'endroit voulu). */
function addReply(root: string, chatId: string, reply: AiMsg) {
  const data = addMsg(loadChats(root), chatId, reply);
  saveChats(root, data);
  changed();
  const chat = data.chats.find((c) => c.id === chatId);
  if (!chat) return;
  const index = chat.msgs.length - 1;
  const file = reviewMessage(root, chatId, index, reply);
  if (file) void reveal(root, file, reviewKey(chatId, index, editsOf(root, reply.content).edits.findIndex((e) => e.file === file)));
  void precheck(root, chatId, index, reply);
}

/**
 * Vérifie tout de suite, dans chaque fichier visé (ouvert ou non), que le passage cité par l'IA existe bien une seule fois.
 * Sinon la modification est marquée « introuvable » sans attendre qu'on l'accepte : on peut demander à l'IA de la refaire.
 */
async function precheck(root: string, chatId: string, index: number, m: AiMsg) {
  if (m.role !== "assistant" || m.error) return;
  const edits = editsOf(root, m.content).edits;
  for (const [i, e] of edits.entries()) {
    const p = getProject(root);
    if (!p || (m.edits?.[i] ?? "todo") !== "todo" || !p.tree.some((x) => x.path === e.file && !x.is_dir)) continue;
    let text = p.buffers[e.file];
    if (text === undefined) {
      try { text = await api.readText(root, e.file); } catch { continue; }
    }
    const r = placeEdit(text, e);
    if (typeof r === "string") decide(root, reviewKey(chatId, index, i), r);
  }
}

/** Applique une modification acceptée. Elle passe par l'éditeur : Ctrl+Z l'annule. */
async function applyAiEdit(root: string, e: AiEdit): Promise<EditState> {
  const p = getProject(root);
  if (!p) return "todo";
  const exists = p.tree.some((x) => x.path === e.file && !x.is_dir);
  if (!exists) {
    const r = applyEdit(null, e);
    if (!r.ok) return r.reason;
    try { await api.createFile(root, e.file, r.text); } catch (err) { toast("error", errMsg(err)); return "todo"; }
    await refreshTree(root);
    await openFile(root, e.file);
    return "ok";
  }
  let text = p.buffers[e.file];
  if (text === undefined) {
    try { text = await api.readText(root, e.file); } catch (err) { toast("error", errMsg(err)); return "todo"; }
    const t = text;
    updateProject(root, (q) => ({ buffers: { ...q.buffers, [e.file]: t }, saved: { ...q.saved, [e.file]: t } }));
  }
  const r = applyEdit(text, e);
  if (!r.ok) return r.reason;
  const h = editors[root];
  if (getProject(root)?.active === e.file && h && h.getText() === text) {
    h.replaceRange(r.from, r.to, r.text.slice(r.from, r.text.length - (text.length - r.to)));
  } else {
    updateProject(root, (q) => ({ rev: { ...q.rev, [e.file]: (q.rev[e.file] ?? 0) + 1 }, tabs: q.tabs.includes(e.file) ? q.tabs : [...q.tabs, e.file] }));
    setBuffer(root, e.file, r.text);
  }
  return "ok";
}

/** Panneau « Assistant IA » : plusieurs discussions par projet ; l'IA propose, l'utilisateur accepte ou refuse. */
export function AiPanel({ project }: { project: Project }) {
  const on = useStore((s) => s.settings.prefs["aiEnabled"] === true);
  if (!on) return <p className="px-3 text-[12px] text-dim">L'assistant IA est désactivé : activez-le dans Réglages → Assistant IA.</p>;
  return <AiChatView project={project} />;
}

function AiChatView({ project }: { project: Project }) {
  const root = project.root;
  const prefs = useStore((s) => s.settings.prefs);
  const online = useStore((s) => s.online);
  const cfg = useMemo(() => aiConfig(prefs, root), [prefs, root]);
  const web = cfg.preset.kind === "web";
  const [data, setData] = useState<AiChats>(() => loadChats(root));
  const [, setTick] = useState(0);
  const [text, setText] = useState("");
  const [scope, setScope] = useState<Scope>(() => (prefs["aiScope"] === "none" || prefs["aiScope"] === "file" ? prefs["aiScope"] : "project") as Scope);
  const [list, setList] = useState(false);
  const [gear, setGear] = useState(false);
  const [sites, setSites] = useState(false);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reload = () => { setData(loadChats(root)); setTick((t) => t + 1); };
    reload();
    window.addEventListener(EVENT, reload);
    return () => window.removeEventListener(EVENT, reload);
  }, [root]);
  useEffect(() => {
    setHasKey(null);
    if (cfg.preset.needsKey) void api.aiKeyStatus(cfg.preset.id).then(setHasKey).catch(() => setHasKey(false));
  }, [cfg.preset.id, cfg.preset.needsKey, gear]);

  const chat = data.chats.find((c) => c.id === data.current) ?? null;
  const busy = !!chat && pending.has(chat.id);
  const last = chat?.msgs.at(-1);
  const awaitingPaste = web && last?.role === "user";
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [chat?.msgs.length, busy]);
  useEffect(() => { chat?.msgs.forEach((m, i) => reviewMessage(root, chat.id, i, m)); }, [chat, root]);
  const diags = useStore((s) => s.projects[root]?.compile.diagnostics);
  const errors = useMemo(() => (diags ?? []).filter((d) => d.severity === "error").length, [diags]);

  const update = (d: AiChats) => { saveChats(root, d); setData(d); };
  const canSend = online || !!cfg.preset.offline || web;
  const chatId = () => { if (chat) return chat.id; const d = newChat(data); update(d); return d.current!; };

  const copyPrompt = async (msgs: { role: string; content: string }[]) => {
    try {
      const prompt = await api.aiPrompt(buildReq(root, scope, msgs));
      await navigator.clipboard.writeText(prompt);
      toast("info", prompt.length > 100000
        ? `Demande copiée (${prompt.length} caractères). Si le site la refuse car trop longue, choisissez « L'IA lit le fichier ouvert ».`
        : "Demande copiée : collez-la dans l'IA de votre choix (Ctrl+V).");
      setSites(true);
      return true;
    } catch (e) { toast("error", errMsg(e)); return false; }
  };

  const send = async () => {
    const q = text.trim();
    if (!q || busy) return;
    if (awaitingPaste) {
      addReply(root, chat!.id, { role: "assistant", content: q });
      setText(""); setSites(false);
      return;
    }
    if (!canSend) { toast("info", "Vous êtes hors ligne : ce service d'IA a besoin d'internet. (Ollama et LM Studio, eux, fonctionnent hors ligne.)"); return; }
    const id = chatId();
    setText("");
    if (web) {
      const d = addMsg(loadChats(root), id, { role: "user", content: q });
      update(d);
      await copyPrompt(toSend(d.chats.find((c) => c.id === id)?.msgs ?? []));
      return;
    }
    void ask(root, id, q, scope);
  };

  const rename = async () => {
    if (!chat) return;
    const name = await askText({ title: "Renommer la discussion", label: "Nom de la discussion", initial: chat.title, confirm: "Renommer" });
    if (name !== null && name.trim()) update(renameChat(loadChats(root), chat.id, name));
  };

  const fixErrors = () => {
    if (busy || !canSend) return;
    setText(t("Corrige les erreurs de compilation du document."));
  };

  const removeChat = async () => {
    if (!chat) return;
    const ok = chat.msgs.length === 0 || await askConfirm({ title: "Supprimer la discussion", message: `« ${chat.title || "Nouvelle discussion"} » sera effacée de cet ordinateur.`, confirm: "Supprimer", danger: true });
    if (ok) update(deleteChat(loadChats(root), chat.id));
  };

  const openInstructions = async () => {
    // Déjà écrites (même déplacées dans un autre dossier) : on les ouvre ; sinon on les crée dans « settings ».
    const found = findInstructions((getProject(root)?.tree ?? []).filter((e) => !e.is_dir).map((e) => e.path));
    if (!found) {
      try { await api.createFile(root, INSTRUCTIONS_FILE, INSTRUCTIONS_TEMPLATE); await refreshTree(root); } catch (e) { toast("error", errMsg(e)); return; }
    }
    await openFile(root, found ?? INSTRUCTIONS_FILE);
  };

  return (
    <div className="flex h-full min-h-0 flex-col px-3 pb-3">
      {/* Service de ce projet */}
      <div className="mb-1 flex items-center gap-1">
        <select className="min-w-0 flex-1 rounded bg-raise px-1 py-1 text-[11px]" value={cfg.preset.id} title="Service d'IA utilisé dans ce projet"
          onChange={(e) => void setPref("aiProjectProvider", withProjectProvider(prefs, root, e.target.value))}>
          <PresetOptions />
        </select>
        <button className={cx("rounded px-1.5 py-1 text-[12px] hover:bg-raise", gear ? "text-acc" : "text-dim")} title="Clé, modèle et adresse de ce service" aria-label="Réglages du service" onClick={() => setGear(!gear)}>⚙</button>
      </div>
      {!web && <p className="mb-1 truncate text-[10px] text-dim" data-no-i18n>{cfg.model || "—"}</p>}
      {gear && <div className="mb-2 rounded border border-line p-2"><PresetSettings preset={cfg.preset} /></div>}
      {cfg.preset.needsKey && hasKey === false && !gear && (
        <p className="mb-2 rounded border border-warn/50 p-2 text-[12px]">Aucune clé pour ce service. <button className="text-acc hover:underline" onClick={() => setGear(true)}>Ajouter la clé</button></p>
      )}

      {/* Discussions : ouvrir, créer, supprimer */}
      <div className="mb-2 flex items-center gap-1">
        <button className="min-w-0 flex-1 truncate rounded bg-raise px-2 py-1 text-left text-[12px] hover:bg-line" onClick={() => setList(!list)} title="Voir toutes les discussions de ce projet">
          <span data-no-i18n>{chat?.title || "Nouvelle discussion"}</span> <span className="text-dim">▾</span>
        </button>
        <button className="rounded bg-raise px-2 py-1 text-[12px] hover:bg-line disabled:opacity-40" title="Renommer cette discussion" aria-label="Renommer cette discussion" disabled={!chat} onClick={() => void rename()}>✎</button>
        <button className="rounded bg-raise px-2 py-1 text-[12px] hover:bg-line" title="Commencer une nouvelle discussion" aria-label="Nouvelle discussion" onClick={() => { update(newChat(data)); setList(false); }}>＋</button>
        <button className="rounded bg-raise px-2 py-1 text-[12px] hover:bg-line hover:text-bad disabled:opacity-40" title="Supprimer cette discussion" aria-label="Supprimer cette discussion" disabled={!chat} onClick={() => void removeChat()}>🗑</button>
      </div>
      {list && (
        <div className="mb-2 max-h-56 overflow-auto rounded border border-line">
          {data.chats.length === 0 && <p className="p-2 text-[12px] text-dim">Aucune discussion pour l'instant.</p>}
          {data.chats.map((c) => (
            <div key={c.id} className={cx("flex items-center gap-1 px-2 py-1 text-[12px] hover:bg-raise", c.id === data.current && "bg-raise")}>
              <button className="min-w-0 flex-1 truncate text-left" onClick={() => { update({ ...data, current: c.id }); setList(false); }}>
                <span data-no-i18n>{c.title || "Nouvelle discussion"}</span>
              </button>
              {pending.has(c.id) && <span className="text-dim">…</span>}
              <button className="text-dim hover:text-bad" title="Supprimer cette discussion" aria-label="Supprimer cette discussion" onClick={() => update(deleteChat(data, c.id))}>✕</button>
            </div>
          ))}
        </div>
      )}

      {/* Messages */}
      <div className="min-h-0 flex-1 space-y-2 overflow-auto">
        {(!chat || chat.msgs.length === 0) && (
          <div className="space-y-2 text-[12px] text-dim">
            <p>Demandez par exemple : « ajoute un paragraphe dans la partie Analysis ». L'IA lit les fichiers texte du projet (selon le choix en bas) et propose des modifications : vous les acceptez ou les refusez une par une.</p>
            {web ? <p>Mode copier-coller : Typhive copie la demande, vous la collez dans une IA sur le web, puis vous collez sa réponse ici.</p>
              : !cfg.preset.offline && <p>Le texte envoyé passe par ce service sur internet. Avec Ollama ou LM Studio, rien ne quitte l'ordinateur.</p>}
            <button className="text-acc hover:underline" onClick={() => void openInstructions()}>Écrire les consignes de ce projet pour l'IA</button>
          </div>
        )}
        {chat?.msgs.map((m, i) => (
          <Bubble key={i} m={m} root={root} chatId={chat.id} index={i}
            onRetry={i === chat.msgs.length - 1 && m.error && !busy ? () => { update(dropLastError(loadChats(root), chat.id)); void ask(root, chat.id, null, scope); } : undefined}
            onFix={i === chat.msgs.length - 1 && !busy && canSend && !web ? (failed) => void ask(root, chat.id, fixQuestion(failed, t), scope) : undefined} />
        ))}
        {busy && <p className="text-[12px] text-dim">L'IA réfléchit… (cela peut prendre une minute)</p>}
        {errors > 0 && !busy && <button className="w-full rounded border border-bad/50 px-2 py-1 text-left text-[12px] text-bad hover:bg-raise" onClick={fixErrors}
          title="L'IA reçoit toujours les erreurs de compilation actuelles ; ce bouton prépare la demande de correction">{errors === 1 ? "1 erreur de compilation : demander à l'IA de la corriger" : `${errors} erreurs de compilation : demander à l'IA de les corriger`}</button>}
        <div ref={bottom} />
      </div>

      {/* Question (ou, en mode copier-coller, la réponse à coller) */}
      <div className="mt-2 space-y-1">
        {web && (sites || awaitingPaste) && (
          <div className="flex flex-wrap gap-1 text-[11px]">
            <span className="text-dim">Ouvrir :</span>
            {SITES.map(([n, u]) => <button key={n} className="rounded bg-raise px-1.5 hover:bg-line" data-no-i18n onClick={() => void openExternal(u)}>{n}</button>)}
          </div>
        )}
        <textarea className="h-20 w-full resize-none rounded border border-line bg-raise p-2 text-[12px] outline-none focus:border-acc" value={text}
          placeholder={awaitingPaste ? "Collez ici la réponse de l'IA du site web…" : "Votre question… (Ctrl+Entrée pour envoyer)"} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
        <div className="flex items-center gap-1">
          <select className="min-w-0 flex-1 rounded bg-raise px-1 py-1 text-[11px]" value={scope} title="Ce que l'IA peut lire"
            onChange={(e) => { const s = e.target.value as Scope; setScope(s); void setPref("aiScope", s); }}>
            <option value="project">L'IA lit tout le projet</option>
            <option value="file">L'IA lit le fichier ouvert</option>
            <option value="none">L'IA ne lit aucun fichier</option>
          </select>
          <Btn kind="primary" disabled={!text.trim() || busy || !canSend} onClick={() => void send()}>
            {awaitingPaste ? "Ajouter la réponse" : web ? "Copier la demande" : "Envoyer"}
          </Btn>
        </div>
        <div className="flex flex-wrap gap-x-3 text-[11px]">
          {awaitingPaste
            ? <button className="text-acc hover:underline" onClick={() => void copyPrompt(toSend(chat!.msgs))}>Recopier la demande</button>
            : <button className="text-dim hover:text-fg" title="Copier tout ce que l'IA recevrait (consignes, fichiers, discussion et votre question) pour le coller ailleurs"
                onClick={() => void copyPrompt([...toSend(chat?.msgs ?? []), ...(text.trim() ? [{ role: "user", content: text.trim() }] : [])])}>⧉ Copier la demande</button>}
          <button className="text-dim hover:text-fg" onClick={() => void openInstructions()}>Consignes du projet</button>
        </div>
        {!canSend && <p className="text-[11px] text-dim">Hors ligne : ce service a besoin d'internet.</p>}
      </div>
    </div>
  );
}

function Bubble({ m, root, chatId, index, onRetry, onFix }: { m: AiMsg; root: string; chatId: string; index: number; onRetry?: () => void; onFix?: (failed: FailedEdit[]) => void }) {
  const parsed = useMemo(() => (m.role === "assistant" && !m.error ? editsOf(root, m.content) : null), [m, root]);
  if (m.role === "user") {
    return <div className="ml-6 whitespace-pre-wrap break-words rounded bg-raise px-2 py-1.5 text-[12px] [overflow-wrap:anywhere]" data-no-i18n>{m.content}</div>;
  }
  if (m.error) {
    const [main, ...rest] = m.content.split("\n--\n");
    return (
      <div className="rounded border border-bad/50 px-2 py-1.5 text-[12px]">
        <p className="text-bad">{main}</p>
        {rest.length > 0 && <details className="mt-1 text-dim"><summary className="cursor-pointer">Détails techniques</summary><pre className="whitespace-pre-wrap break-all text-[10px]">{rest.join("\n")}</pre></details>}
        {onRetry && <button className="mt-1 rounded bg-raise px-2 py-0.5 text-[11px] hover:bg-line" onClick={onRetry}>↻ Réessayer</button>}
      </div>
    );
  }
  return (
    <div className="space-y-1.5 text-[12px]">
      {splitCode(parsed!.text).map((p, i) => p.type === "text"
        ? <div key={i} className="md ai-md" dangerouslySetInnerHTML={{ __html: renderMarkdown(p.text) }}
            onClick={(e) => { const a = (e.target as HTMLElement).closest("a[data-ext]"); if (a) { e.preventDefault(); void openExternal(a.getAttribute("href")!); } }} />
        : <CodeBlock key={i} code={p.code} root={root} />)}
      {parsed!.edits.length > 0 && <EditsCard edits={parsed!.edits} states={m.edits} root={root} chatId={chatId} index={index} onFix={onFix} />}
    </div>
  );
}

const STATE_LABEL: Record<Exclude<EditState, "todo">, string> = {
  ok: "✓ Acceptée",
  no: "Refusée",
  missing: "L'IA a cité un passage qui n'est pas dans ce fichier (elle s'est trompée, ou le fichier a changé) : rien n'a été modifié.",
  ambiguous: "Le passage cité par l'IA se trouve plusieurs fois dans ce fichier : rien n'a été modifié.",
};

/** Modifications proposées : Accepter / Refuser une par une, ou tout d'un coup. */
function EditsCard({ edits, states, root, chatId, index, onFix }: { edits: AiEdit[]; states?: EditState[]; root: string; chatId: string; index: number; onFix?: (failed: FailedEdit[]) => void }) {
  const [working, setWorking] = useState(false);
  const st = (i: number): EditState => states?.[i] ?? "todo";
  const todo = edits.map((_, i) => i).filter((i) => st(i) === "todo");
  const key = (i: number) => reviewKey(chatId, index, i);
  const refuse = (i: number) => { if (!editors[root]?.aiDecide(key(i), false)) decide(root, key(i), "no"); };
  const accept = async (ids: number[]) => {
    setWorking(true);
    for (const i of ids) {
      // Affichée dans l'éditeur : appliquée sur place (Ctrl+Z l'annule) ; sinon appliquée dans le fichier.
      if (getProject(root)?.active === edits[i]!.file && editors[root]?.aiDecide(key(i), true)) continue;
      const state = await applyAiEdit(root, edits[i]!);
      if (state !== "todo") decide(root, key(i), state);
    }
    setWorking(false);
  };
  const failed: FailedEdit[] = edits.flatMap((e, i) => { const s = st(i); return s === "missing" || s === "ambiguous" ? [{ file: e.file, search: e.search, state: s }] : []; });
  return (
    <div className="rounded border border-acc/50">
      <div className="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1">
        <span className="flex-1 text-[11px] font-semibold">{edits.length} modification(s) proposée(s)</span>
        {todo.length > 1 && <>
          <button className="rounded bg-acc px-1.5 py-0.5 text-[11px] text-[var(--on-acc)] disabled:opacity-50" disabled={working} onClick={() => void accept(todo)}>Tout accepter</button>
          <button className="rounded bg-raise px-1.5 py-0.5 text-[11px] hover:bg-line disabled:opacity-50" disabled={working} onClick={() => todo.forEach(refuse)}>Tout refuser</button>
        </>}
      </div>
      {edits.map((e, i) => (
        <div key={i} className={cx("border-b border-line last:border-b-0", st(i) === "no" && "opacity-50")}>
          <div className="flex items-center gap-1 px-2 pt-1 text-[11px]">
            <button className="min-w-0 flex-1 truncate text-left font-mono text-dim hover:text-acc hover:underline" title="Ouvrir le fichier à l'endroit de cette modification"
              onClick={() => void showEdit(root, e, key(i), st(i))}><span data-no-i18n>{e.file}{!e.search && " (+)"}</span></button>
            {st(i) === "todo" ? <>
              {hasReview(root, key(i)) && <button className="rounded px-1.5 py-0.5 text-acc hover:bg-raise" title="Montrer cette modification dans le code" onClick={() => void reveal(root, e.file, key(i))}>Voir</button>}
              <button className="rounded bg-acc px-1.5 py-0.5 text-[var(--on-acc)] disabled:opacity-50" disabled={working} onClick={() => void accept([i])}>Accepter</button>
              <button className="rounded bg-raise px-1.5 py-0.5 hover:bg-line disabled:opacity-50" disabled={working} onClick={() => refuse(i)}>Refuser</button>
            </> : (st(i) === "ok" || st(i) === "no") && <span className={st(i) === "ok" ? "text-ok" : "text-dim"}>{STATE_LABEL[st(i) as "ok" | "no"]}</span>}
          </div>
          {(st(i) === "missing" || st(i) === "ambiguous") && <p className="px-2 text-[11px] text-bad">{STATE_LABEL[st(i) as "missing" | "ambiguous"]}</p>}
          {st(i) === "todo" && e.search.trim() && !e.replace.trim() && (
            <p className="px-2 text-[11px] text-dim">Si ce passage n'est pas dans le fichier, il sera ajouté à la fin (en vert dans le code) au lieu d'être supprimé.</p>
          )}
          <pre className="max-h-48 cursor-pointer overflow-auto whitespace-pre-wrap break-words px-2 py-1 text-[11px] leading-snug hover:bg-raise/60" title="Ouvrir le fichier à l'endroit de cette modification"
            onClick={() => { if (!window.getSelection()?.toString()) void showEdit(root, e, key(i), st(i)); }}>
            {editLines(e).map((l, k) => (
              <div key={k} className={l.kind === "del" ? "bg-bad/15 line-through decoration-bad/60" : l.kind === "add" ? "bg-ok/15" : "text-dim"}>{l.kind === "del" ? "− " : l.kind === "add" ? "+ " : "  "}{l.text || " "}</div>
            ))}
          </pre>
          {(st(i) === "missing" || st(i) === "ambiguous") && <div className="flex gap-1 px-2 pb-1"><InsertBtn root={root} text={usefulText(e)} /><CopyBtn text={usefulText(e)} /></div>}
        </div>
      ))}
      {failed.length > 0 && onFix && (
        <button className="w-full border-t border-line px-2 py-1 text-left text-[11px] text-acc hover:bg-raise"
          onClick={() => onFix(failed)}
          title="Renvoie à l'IA la liste des modifications ratées, avec le contenu actuel des fichiers, pour qu'elle les refasse">
          {failed.length === 1 ? "↻ Demander à l'IA de refaire cette modification" : t("↻ Demander à l'IA de refaire ces {n} modifications", { n: String(failed.length) })}
        </button>
      )}
    </div>
  );
}

function CopyBtn({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button className="rounded px-1.5 py-0.5 text-[11px] text-dim hover:bg-raise hover:text-fg"
      onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>{copied ? "Copié" : "Copier"}</button>
  );
}

function InsertBtn({ root, text }: { root: string; text: string }) {
  return (
    <button className="rounded px-1.5 py-0.5 text-[11px] text-acc hover:bg-raise" title="Insérer ce code à l'endroit du curseur dans l'éditeur"
      onClick={() => { const h = editors[root]; if (h) { h.insert(text); h.focus(); } else toast("info", "Ouvrez d'abord un fichier dans l'éditeur."); }}>Insérer au curseur</button>
  );
}

function CodeBlock({ code, root }: { code: string; root: string }) {
  return (
    <div className="overflow-hidden rounded border border-line">
      <pre className="max-h-64 overflow-auto bg-raise p-2 text-[11px] leading-snug">{code}</pre>
      <div className="flex gap-1 border-t border-line px-1 py-0.5">
        <InsertBtn root={root} text={code} />
        <CopyBtn text={code} />
      </div>
    </div>
  );
}
