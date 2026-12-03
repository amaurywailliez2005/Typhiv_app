import type { SpellZones } from "../api";
import type { SpellRequest } from "./spell.worker";

export const SPELL_LANGS = ["fr", "en", "de"] as const;
export type SpellLang = (typeof SPELL_LANGS)[number];

/** `fr-FR` → `fr`. Renvoie null si la langue n'a pas de dictionnaire : on ne vérifie alors rien plutôt que tout souligner. */
export function normalizeLang(code: string | null | undefined): SpellLang | null {
  const c = (code ?? "").toLowerCase().split(/[-_]/)[0];
  return (SPELL_LANGS as readonly string[]).includes(c!) ? (c as SpellLang) : null;
}

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { ok: (v: unknown) => void; ko: (e: Error) => void }>();

type Req = SpellRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;

function call<T>(req: Req): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL("./spell.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.error) w.ko(new Error(e.data.error)); else w.ok(e.data.result);
    };
  }
  const id = ++seq;
  return new Promise<T>((ok, ko) => {
    waiting.set(id, { ok: ok as (v: unknown) => void, ko });
    worker!.postMessage({ ...req, id });
  });
}

export const WORD_RE = /[\p{L}][\p{L}\p{M}'’-]*[\p{L}\p{M}]|\p{L}/gu;

export interface Fault { from: number; to: number; word: string; lang: SpellLang; /** présent pour une remarque de grammaire (et non une faute d'orthographe) */ grammar?: { message: string; replacements: string[]; rule: string } }

/** Mots à ne jamais signaler : sigles (CAPITALES), mélanges majuscules/minuscules (noms de variables, marques), très courts. */
export function skipWord(w: string): boolean {
  if (w.length < 2) return true;
  if (w === w.toUpperCase() && w.length <= 6) return true;
  if (/\p{Ll}\p{Lu}/u.test(w)) return true;
  return false;
}

/** Langue en vigueur à une position, d'après les `#set text(lang: …)` rencontrés avant elle. */
export function langAt(z: SpellZones, pos: number, fallback: SpellLang | null): SpellLang | null {
  let cur: SpellLang | null = fallback;
  let found = false;
  for (const m of z.langs) {
    if (m.at > pos) break;
    cur = normalizeLang(m.lang);
    found = true;
  }
  return found ? cur : fallback;
}

/** Fautes d'un texte : `zones` (venant du moteur) dit où se trouve le vrai texte. `known` = mots personnels déjà acceptés. */
export async function findFaults(text: string, zones: SpellZones, fallback: SpellLang | null, known: (lang: SpellLang, w: string) => boolean): Promise<Fault[]> {
  const cand: Fault[] = [];
  for (const r of zones.ranges) {
    const chunk = text.slice(r.from, r.to);
    const lang = langAt(zones, r.from, fallback);
    if (!lang) continue;
    for (const m of chunk.matchAll(WORD_RE)) {
      const word = m[0];
      if (skipWord(word) || known(lang, word)) continue;
      const from = r.from + m.index!;
      cand.push({ from, to: from + word.length, word, lang });
    }
  }
  const byLang = new Map<SpellLang, Set<string>>();
  for (const c of cand) (byLang.get(c.lang) ?? byLang.set(c.lang, new Set()).get(c.lang)!).add(c.word);
  const bad = new Map<SpellLang, Set<string>>();
  await Promise.all([...byLang].map(async ([lang, set]) => bad.set(lang, new Set(await call<string[]>({ op: "check", lang, words: [...set] })))));
  return cand.filter((c) => bad.get(c.lang)?.has(c.word));
}

export const suggest = (lang: SpellLang, word: string) => call<string[]>({ op: "suggest", lang, word });
export const addToSpeller = (lang: SpellLang, word: string) => call<boolean>({ op: "add", lang, word });
/** Charge un dictionnaire à l'avance (au lancement), pour que la première vérification soit rapide. */
export const warmSpeller = (lang: SpellLang) => call<boolean>({ op: "ready", lang }).catch(() => false);
