// Correcteur orthographique : tourne dans un Worker car le chargement d'un dictionnaire (plusieurs secondes pour le français)
// ne doit jamais figer l'interface.
import nspell from "nspell";
import enAff from "../../node_modules/dictionary-en/index.aff?url";
import enDic from "../../node_modules/dictionary-en/index.dic?url";
import frAff from "../../node_modules/dictionary-fr/index.aff?url";
import frDic from "../../node_modules/dictionary-fr/index.dic?url";
import deAff from "../../node_modules/dictionary-de/index.aff?url";
import deDic from "../../node_modules/dictionary-de/index.dic?url";

type Spell = ReturnType<typeof nspell>;
const FILES: Record<string, [string, string]> = { en: [enAff, enDic], fr: [frAff, frDic], de: [deAff, deDic] };
const spellers = new Map<string, Promise<Spell>>();
const pendingWords = new Map<string, Set<string>>();

function load(lang: string): Promise<Spell> {
  let p = spellers.get(lang);
  if (!p) {
    const f = FILES[lang]!;
    p = Promise.all([fetch(f[0]).then((r) => r.text()), fetch(f[1]).then((r) => r.text())]).then(([aff, dic]) => {
      const s = nspell(aff, dic);
      for (const w of pendingWords.get(lang) ?? []) s.add(w);
      return s;
    });
    spellers.set(lang, p);
  }
  return p;
}

const norm = (w: string) => w.replace(/[’‘]/g, "'");

function ok(s: Spell, raw: string): boolean {
  const w = norm(raw);
  if (s.correct(w) || s.correct(w.toLowerCase())) return true;
  // mots composés : « est-ce », « peut-être », « Jean-Pierre » → chaque morceau doit être correct
  if (w.includes("-")) return w.split("-").filter(Boolean).every((p) => p.length < 2 || s.correct(p) || s.correct(p.toLowerCase()));
  return false;
}

export type SpellRequest =
  | { id: number; op: "check"; lang: string; words: string[] }
  | { id: number; op: "suggest"; lang: string; word: string }
  | { id: number; op: "add"; lang: string; word: string }
  | { id: number; op: "ready"; lang: string };

self.onmessage = async (e: MessageEvent<SpellRequest>) => {
  const m = e.data;
  try {
    if (!FILES[m.lang]) return self.postMessage({ id: m.id, result: m.op === "check" ? [] : m.op === "suggest" ? [] : true });
    if (m.op === "add") {
      let set = pendingWords.get(m.lang);
      if (!set) pendingWords.set(m.lang, (set = new Set()));
      set.add(m.word);
      if (spellers.has(m.lang)) (await load(m.lang)).add(m.word);
      return self.postMessage({ id: m.id, result: true });
    }
    const s = await load(m.lang);
    if (m.op === "ready") return self.postMessage({ id: m.id, result: true });
    if (m.op === "check") return self.postMessage({ id: m.id, result: m.words.filter((w) => !ok(s, w)) });
    if (m.op === "suggest") return self.postMessage({ id: m.id, result: s.suggest(norm(m.word)).slice(0, 6) });
  } catch (err) {
    self.postMessage({ id: m.id, error: String(err) });
  }
};
