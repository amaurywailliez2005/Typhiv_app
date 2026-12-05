// Assistant IA (facultatif, désactivé par défaut) : services proposés, discussions rangées par projet, découpage
// des réponses en texte et en blocs de code. Fonctions pures, testées dans ai.test.ts.
import type { EditState } from "./ai-edits";

export type AiKind = "ollama" | "gemini" | "claude" | "openai" | "web";

export interface AiPreset {
  id: string;
  label: string;
  kind: AiKind;
  /** Adresse par défaut (vide : celle du service) ; modifiable pour les services sur l'ordinateur et « autre ». */
  base: string;
  model: string;
  needsKey: boolean;
  /** Où obtenir une clé (ou installer le service). */
  link: string;
  /** Phrase courte affichée dans les réglages. */
  note: string;
  /** Fonctionne sans internet (programme installé sur l'ordinateur). */
  offline?: boolean;
  editableBase?: boolean;
  /** free : gratuit en ligne ; local : sur l'ordinateur ; paid : payant. */
  group: "free" | "local" | "paid";
}

// Vérifié en décembre 2026 (pages des services et listes publiques) ; les offres gratuites changent souvent :
// « Modèles disponibles » (réglages) demande au service sa liste à jour. Ordre : conseillés d'abord dans chaque groupe.
export const AI_PRESETS: AiPreset[] = [
  // ── Gratuits, en ligne (avec une limite par jour) ──
  { id: "gemini", group: "free", label: "Google Gemini", kind: "gemini", base: "", model: "gemini-flash-latest", needsKey: true, link: "https://aistudio.google.com/apikey",
    note: "Conseillé. Gratuit avec une limite par jour (clé gratuite avec un compte Google). Bon en Typst ; parfois surchargé." },
  { id: "web", group: "free", label: "Copier-coller avec une IA sur le web (sans clé)", kind: "web", base: "", model: "", needsKey: false, link: "",
    note: "Le meilleur résultat gratuit : vous utilisez la version web gratuite de Claude, ChatGPT, Gemini, Copilot… Typhive copie votre demande, vous collez la réponse ici." },
  { id: "openrouter", group: "free", label: "OpenRouter (modèles gratuits)", kind: "openai", base: "https://openrouter.ai/api/v1", model: "openrouter/free", needsKey: true, link: "https://openrouter.ai/keys",
    note: "Gratuit avec limite. « openrouter/free » choisit tout seul un modèle gratuit disponible ; la liste des modèles « :free » change souvent." },
  { id: "groq", group: "free", label: "Groq", kind: "openai", base: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b", needsKey: true, link: "https://console.groq.com/keys",
    note: "Gratuit avec une limite par minute et par jour. Très rapide, mais ses modèles gratuits connaissent moins bien Typst." },
  { id: "github", group: "free", label: "GitHub Models", kind: "openai", base: "https://models.github.ai/inference", model: "openai/gpt-4.1-mini", needsKey: true, link: "https://github.com/settings/personal-access-tokens/new",
    note: "Gratuit avec limite, avec votre compte GitHub : créez un jeton avec le droit « Models » et collez-le comme clé." },
  // ── Gratuits, sur l'ordinateur (hors ligne, sans limite) ──
  { id: "ollama", group: "local", label: "Ollama", kind: "ollama", base: "", model: "qwen2.5-coder:7b", needsKey: false, link: "https://ollama.com/download",
    note: "100 % gratuit et sans limite, fonctionne hors ligne, rien ne quitte l'ordinateur. Plus lent et moins bon en Typst : à installer à part.", offline: true, editableBase: true },
  { id: "lmstudio", group: "local", label: "LM Studio", kind: "openai", base: "http://localhost:1234/v1", model: "qwen2.5-coder-7b-instruct", needsKey: false, link: "https://lmstudio.ai",
    note: "Comme Ollama, avec une fenêtre pour choisir les modèles. Lancez son serveur local (onglet Developer).", offline: true, editableBase: true },
  // ── Payants (clé avec crédit) ──
  { id: "claude", group: "paid", label: "Claude (Anthropic)", kind: "claude", base: "", model: "claude-opus-5-5", needsKey: true, link: "https://console.anthropic.com/settings/keys",
    note: "Le meilleur pour le code Typst. Payant à l'usage (clé de la Console Anthropic)." },
  { id: "openai", group: "paid", label: "OpenAI (ChatGPT)", kind: "openai", base: "https://api.openai.com/v1", model: "gpt-5-mini", needsKey: true, link: "https://platform.openai.com/api-keys",
    note: "Payant à l'usage (clé de la plateforme OpenAI, différente de l'abonnement ChatGPT)." },
  { id: "deepseek", group: "paid", label: "DeepSeek", kind: "openai", base: "https://api.deepseek.com", model: "deepseek-chat", needsKey: true, link: "https://platform.deepseek.com/api_keys",
    note: "Payant, mais très bon marché." },
  { id: "mistral", group: "paid", label: "Mistral", kind: "openai", base: "https://api.mistral.ai/v1", model: "mistral-small-latest", needsKey: true, link: "https://console.mistral.ai/api-keys",
    note: "Entreprise française. Son offre gratuite a été réduite : comptez sur une offre payante." },
  { id: "xai", group: "paid", label: "Grok (xAI)", kind: "openai", base: "https://api.x.ai/v1", model: "grok-3-mini", needsKey: true, link: "https://console.x.ai",
    note: "Payant à l'usage." },
  { id: "cerebras", group: "paid", label: "Cerebras", kind: "openai", base: "https://api.cerebras.ai/v1", model: "gpt-oss-120b", needsKey: true, link: "https://cloud.cerebras.ai",
    note: "Extrêmement rapide. Demande maintenant une carte bancaire (petit crédit d'essai)." },
  { id: "other", group: "paid", label: "Autre service compatible OpenAI", kind: "openai", base: "", model: "", needsKey: true, link: "",
    note: "Tout service « compatible OpenAI » : indiquez son adresse (finissant souvent par /v1), le modèle et la clé.", editableBase: true },
];

export const AI_GROUPS: [AiPreset["group"], string][] = [
  ["free", "Gratuits, en ligne (avec limite)"],
  ["local", "Gratuits, sur l'ordinateur (hors ligne)"],
  ["paid", "Payants"],
];

export const DEFAULT_PRESET = "gemini";

export function presetById(id: unknown): AiPreset {
  return AI_PRESETS.find((p) => p.id === id) ?? AI_PRESETS.find((p) => p.id === DEFAULT_PRESET)!;
}

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;

/** Réglages IA : service choisi pour ce projet (sinon celui par défaut), avec ses modèle et adresse. */
export function aiConfig(prefs: Record<string, unknown>, root?: string | null) {
  const perProject = root ? obj(prefs["aiProjectProvider"])[root] : undefined;
  const preset = presetById(AI_PRESETS.some((p) => p.id === perProject) ? perProject : prefs["aiProvider"]);
  const m = obj(prefs["aiModels"])[preset.id];
  const b = obj(prefs["aiBases"])[preset.id];
  return {
    enabled: prefs["aiEnabled"] === true,
    preset,
    model: (typeof m === "string" ? m.trim() : "") || preset.model,
    base: (preset.editableBase && typeof b === "string" ? b.trim() : "") || preset.base,
    /** Le service vient-il d'un choix propre à ce projet ? */
    projectChoice: preset.id === perProject,
  };
}

/** Préférence « service de chaque projet » après un choix (choisir le service par défaut efface le choix propre au projet). */
export function withProjectProvider(prefs: Record<string, unknown>, root: string, id: string): Record<string, unknown> {
  const map = { ...obj(prefs["aiProjectProvider"]) };
  if (id === presetById(prefs["aiProvider"]).id) delete map[root];
  else map[root] = id;
  return map;
}

// ───────────── discussions ─────────────

export interface AiMsg {
  role: "user" | "assistant";
  content: string;
  error?: boolean;
  /** État de chaque modification proposée dans ce message (Accepter / Refuser). */
  edits?: EditState[];
}
export interface AiChat { id: string; title: string; msgs: AiMsg[]; updated: number }
export interface AiChats { chats: AiChat[]; current: string | null }

export const MAX_CHATS = 30;
/** Messages envoyés au service à chaque question (les plus récents) : au-delà, la conversation coûte cher et ralentit. */
export const SENT_MSGS = 40;

const storeKey = (root: string) => `typhive.ai.chats:${root}`;

export function loadChats(root: string, storage: Pick<Storage, "getItem"> = localStorage): AiChats {
  try {
    const v = JSON.parse(storage.getItem(storeKey(root)) ?? "null") as AiChats | null;
    if (v && Array.isArray(v.chats)) {
      const chats = v.chats.filter((c) => c && typeof c.id === "string" && Array.isArray(c.msgs));
      return { chats, current: chats.some((c) => c.id === v.current) ? v.current : (chats[0]?.id ?? null) };
    }
  } catch { /* données abîmées : on repart de zéro */ }
  return { chats: [], current: null };
}

export function saveChats(root: string, data: AiChats, storage: Pick<Storage, "setItem"> = localStorage) {
  try { storage.setItem(storeKey(root), JSON.stringify(data)); } catch { /* stockage plein : la discussion reste à l'écran */ }
}

export function newChat(data: AiChats, now = Date.now()): AiChats {
  const chat: AiChat = { id: `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, title: "", msgs: [], updated: now };
  return { chats: [chat, ...data.chats].slice(0, MAX_CHATS), current: chat.id };
}

/** Renomme une discussion (nom vide : inchangé). */
export function renameChat(data: AiChats, id: string, title: string): AiChats {
  const t = title.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!t) return data;
  return { ...data, chats: data.chats.map((c) => (c.id === id ? { ...c, title: t } : c)) };
}

export function deleteChat(data: AiChats, id: string): AiChats {
  const chats = data.chats.filter((c) => c.id !== id);
  return { chats, current: data.current === id ? (chats[0]?.id ?? null) : data.current };
}

/** Titre d'une discussion : le début de la première question. */
export function chatTitle(first: string): string {
  const t = first.replace(/\s+/g, " ").trim();
  return t.length > 48 ? t.slice(0, 47).trimEnd() + "…" : t;
}

/** Ajoute un message à une discussion ; la discussion remonte en tête de liste. */
export function addMsg(data: AiChats, id: string, msg: AiMsg, now = Date.now()): AiChats {
  const chat = data.chats.find((c) => c.id === id);
  if (!chat) return data;
  const next: AiChat = { ...chat, msgs: [...chat.msgs, msg], updated: now, title: chat.title || (msg.role === "user" ? chatTitle(msg.content) : "") };
  return { chats: [next, ...data.chats.filter((c) => c.id !== id)], current: data.current };
}

/** Messages à envoyer : sans les erreurs affichées, les plus récents, en commençant par une question. */
export function toSend(msgs: AiMsg[]): { role: string; content: string }[] {
  let out = msgs.filter((m) => !m.error).slice(-SENT_MSGS);
  while (out.length && out[0]!.role !== "user") out = out.slice(1);
  return out.map((m) => ({ role: m.role, content: m.content }));
}

/** Change l'état d'une modification proposée (message n° `msg` de la discussion, `count` modifications en tout). */
export function setEditState(data: AiChats, id: string, msg: number, edit: number, state: EditState, count: number): AiChats {
  return {
    ...data,
    chats: data.chats.map((c) => {
      if (c.id !== id || !c.msgs[msg]) return c;
      const msgs = c.msgs.slice();
      const cur = msgs[msg]!;
      const edits = Array.from({ length: count }, (_, i): EditState => cur.edits?.[i] ?? "todo");
      edits[edit] = state;
      msgs[msg] = { ...cur, edits };
      return { ...c, msgs };
    }),
  };
}

/** Retire le dernier message s'il s'agit d'une erreur (avant de réessayer). */
export function dropLastError(data: AiChats, id: string): AiChats {
  return { ...data, chats: data.chats.map((c) => (c.id === id && c.msgs.at(-1)?.error ? { ...c, msgs: c.msgs.slice(0, -1) } : c)) };
}

// ───────────── réponses : texte et blocs de code ─────────────

export type Part = { type: "text"; text: string } | { type: "code"; lang: string; code: string };

/** Sépare une réponse en texte et en blocs ```code```. Un bloc non fermé va jusqu'à la fin. */
export function splitCode(src: string): Part[] {
  const out: Part[] = [];
  const re = /^[ \t]*```[ \t]*([\w+-]*)[^\n]*\n([\s\S]*?)(?:^[ \t]*```[ \t]*$|(?![\s\S]))/gm;
  let last = 0;
  for (let m: RegExpExecArray | null; (m = re.exec(src)); ) {
    if (m.index === re.lastIndex) { re.lastIndex++; continue; }
    const before = src.slice(last, m.index);
    if (before.trim()) out.push({ type: "text", text: before.trim() });
    out.push({ type: "code", lang: (m[1] ?? "").toLowerCase(), code: (m[2] ?? "").replace(/\n$/, "") });
    last = re.lastIndex;
  }
  const rest = src.slice(last);
  if (rest.trim()) out.push({ type: "text", text: rest.trim() });
  return out;
}

/** Emplacement d'un NOUVEAU fichier de consignes pour l'IA. */
export { INSTRUCTIONS_FILE, findInstructions, isInstructionsFile } from "./instructions";
