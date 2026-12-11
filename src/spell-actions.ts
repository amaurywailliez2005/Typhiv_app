import { api, errMsg } from "./api";
import { t } from "./i18n";
import { saveSettingsPatch } from "./actions";
import { findFaults, langAt, normalizeLang, warmSpeller, type Fault, type SpellLang } from "./lib/spell";
import { useStore, toast } from "./store";
import { isReadOnly } from "./lib/readonly";
import { isSpellOff, renameInSpellOff, spellOffList, toggleSpellOff, type SpellOff } from "./lib/spell-scope";

const DICT_FILE = ".typhive-dictionary.json";

const prefs = () => useStore.getState().settings.prefs;

export const spellEnabled = () => prefs()["spellEnabled"] !== false;
/** Correction automatique : seulement si l'orthographe elle-même est activée. */
export const spellAutocorrect = () => spellEnabled() && prefs()["spellAutocorrect"] === true;

/** Orthographe et grammaire coupées pour ce fichier (ou l'un de ses dossiers) de ce projet ? */
export const spellOffFor = (root: string, path: string) => isSpellOff(spellOffList(prefs(), root), path);

async function saveSpellOff(root: string, list: string[]) {
  const all: SpellOff = { ...((prefs()["spellOff"] as SpellOff | undefined) ?? {}) };
  if (list.length) all[root] = list; else delete all[root];
  await saveSettingsPatch({ prefs: { ...prefs(), spellOff: all } });
  useStore.setState((s) => ({ spellRev: s.spellRev + 1 }));
}

/** Coupe ou rétablit la vérification d'un fichier (`dir = false`) ou d'un dossier entier (`dir = true`). */
export async function setSpellOff(root: string, path: string, dir: boolean) {
  const key = dir ? path.replace(/\/+$/, "") + "/" : path;
  const next = toggleSpellOff(spellOffList(prefs(), root), path, dir);
  await saveSpellOff(root, next);
  const off = next.includes(key);
  toast("success", off
    ? (dir ? `Orthographe désactivée pour le dossier « ${path} »` : `Orthographe désactivée pour « ${path} »`)
    : (dir ? `Orthographe réactivée pour le dossier « ${path} »` : `Orthographe réactivée pour « ${path} »`));
}

/** Après un renommage ou un déplacement, le réglage suit le fichier ou le dossier. */
export async function followSpellOffRename(root: string, from: string, to: string) {
  const list = spellOffList(prefs(), root);
  const next = renameInSpellOff(list, from, to);
  if (next.join("\n") !== list.join("\n")) await saveSpellOff(root, next);
}

/** Langue du texte quand rien n'est indiqué par `#set text(lang: …)` : réglage, sinon langue de l'application. */
export function spellDefaultLang(): SpellLang | null {
  const p = prefs()["spellLang"];
  if (typeof p === "string" && p !== "auto") return normalizeLang(p);
  return normalizeLang(typeof prefs()["uiLang"] === "string" ? (prefs()["uiLang"] as string) : "fr");
}

const norm = (w: string) => w.replace(/[’‘]/g, "'").toLowerCase();

export function appWords(lang: string): string[] {
  const all = prefs()["customWords"] as Record<string, string[]> | undefined;
  return all?.[lang] ?? [];
}

export function projectWordsOf(root: string, lang: string): string[] {
  return useStore.getState().projectWords[root]?.[lang] ?? [];
}

/** Le mot est-il accepté par le dictionnaire personnel (application ou projet) ? */
export function isKnown(root: string, lang: SpellLang, word: string): boolean {
  const w = norm(word);
  return appWords(lang).some((x) => norm(x) === w) || projectWordsOf(root, lang).some((x) => norm(x) === w);
}

/** Dictionnaire du projet tel qu'il est sur le disque ; `null` s'il est absent ou illisible. */
async function readProjectWords(root: string): Promise<Record<string, string[]> | null> {
  try {
    const parsed = JSON.parse(await api.readText(root, DICT_FILE)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    // Fichier partagé par Git, parfois modifié à la main : on ne garde que des listes de mots.
    const words: Record<string, string[]> = {};
    for (const [lang, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(list)) words[lang] = list.filter((w): w is string => typeof w === "string");
    }
    return words;
  } catch { return null; /* pas encore de dictionnaire de projet */ }
}

export async function loadProjectWords(root: string) {
  const words = (await readProjectWords(root)) ?? {};
  useStore.setState((s) => ({ projectWords: { ...s.projectWords, [root]: words }, spellRev: s.spellRev + 1 }));
}

/**
 * Change le dictionnaire du projet en repartant du fichier sur le disque (un collègue a pu y ajouter des mots, reçus
 * par Git) : seul le mot ajouté ou retiré change, les autres restent.
 */
async function updateProjectWords(root: string, lang: string, change: (list: string[]) => string[]) {
  const all = { ...((await readProjectWords(root)) ?? useStore.getState().projectWords[root] ?? {}) };
  all[lang] = change(all[lang] ?? []);
  useStore.setState((s) => ({ projectWords: { ...s.projectWords, [root]: all } }));
  try {
    await api.writeText(root, DICT_FILE, JSON.stringify(all, null, 2) + "\n");
  } catch (e) {
    toast("error", `${t("Le dictionnaire du projet n'a pas pu être enregistré")} : ${errMsg(e)}`);
  }
}

export async function addWord(root: string, lang: SpellLang, word: string, where: "app" | "project") {
  const w = word.replace(/[’‘]/g, "'");
  if (where === "app") {
    const all = { ...((prefs()["customWords"] as Record<string, string[]> | undefined) ?? {}) };
    all[lang] = [...new Set([...(all[lang] ?? []), w])].sort((a, b) => a.localeCompare(b));
    await saveSettingsPatch({ prefs: { ...prefs(), customWords: all } });
  } else {
    await updateProjectWords(root, lang, (list) => [...new Set([...list, w])].sort((a, b) => a.localeCompare(b)));
  }
  useStore.setState((s) => ({ spellRev: s.spellRev + 1 }));
}

export async function removeWord(root: string | null, lang: string, word: string, where: "app" | "project") {
  if (where === "app") {
    const all = { ...((prefs()["customWords"] as Record<string, string[]> | undefined) ?? {}) };
    all[lang] = (all[lang] ?? []).filter((x) => x !== word);
    await saveSettingsPatch({ prefs: { ...prefs(), customWords: all } });
  } else if (root) {
    await updateProjectWords(root, lang, (list) => list.filter((x) => x !== word));
  }
  useStore.setState((s) => ({ spellRev: s.spellRev + 1 }));
}

/** Vérifie un fichier .typ et mémorise le résultat (utilisé par l'éditeur, la barre d'état et le panneau). */
export async function checkSpelling(root: string, path: string, text: string): Promise<Fault[]> {
  const key = root + "\0" + path;
  if (!spellEnabled() || isReadOnly(root) || !/\.typ$/i.test(path) || spellOffFor(root, path)) {
    if (useStore.getState().faults[key]?.length) useStore.setState((s) => ({ faults: { ...s.faults, [key]: [] } }));
    return [];
  }
  try {
    const zones = await api.spellZones(text);
    const faults = await findFaults(text, zones, spellDefaultLang(), (lang, w) => isKnown(root, lang, w));
    useStore.setState((s) => ({ faults: { ...s.faults, [key]: faults } }));
    return faults;
  } catch {
    return [];
  }
}

/** Charge à l'avance le dictionnaire de la langue par défaut (le français met quelques secondes la première fois). */
export function warmSpelling() {
  const l = spellDefaultLang();
  if (l && spellEnabled()) void warmSpeller(l);
}

// ───────────── grammaire (en ligne, LanguageTool) ─────────────

/** Grammaire : coupée elle aussi quand l'orthographe est désactivée. */
export const grammarEnabled = () => spellEnabled() && prefs()["grammarOn"] === true;
const grammarUrl = () => (typeof prefs()["grammarUrl"] === "string" && (prefs()["grammarUrl"] as string).trim() ? (prefs()["grammarUrl"] as string).trim() : null);
const ignoredRules = () => (prefs()["grammarIgnored"] as string[] | undefined) ?? [];
const LT_LANG: Record<string, string> = { fr: "fr", en: "en-US", de: "de-DE" };
const lastChecked = new Map<string, string>();
let notifiedFail = 0;

export async function ignoreGrammarRule(rule: string) {
  await saveSettingsPatch({ prefs: { ...prefs(), grammarIgnored: [...new Set([...ignoredRules(), rule])] } });
  lastChecked.clear();
  useStore.setState((s) => ({ spellRev: s.spellRev + 1 }));
}

/** Découpe un texte masqué en blocs d'au plus `max` caractères, aux fins de ligne. */
export function chunkLines(text: string, max: number): { offset: number; text: string }[] {
  const out: { offset: number; text: string }[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + max);
    if (end < text.length) { const nl = text.lastIndexOf("\n", end); if (nl > start) end = nl + 1; }
    out.push({ offset: start, text: text.slice(start, end) });
    start = end;
  }
  return out;
}

const GRAMMAR_MAX_CHUNKS = 12;
const grammarCapWarned = new Set<string>();

/** Remarques de grammaire : seuls les passages de texte sont envoyés (le code est remplacé par des espaces, les positions restent exactes). */
export async function checkGrammar(root: string, path: string, text: string): Promise<Fault[]> {
  const key = root + "\0" + path;
  const set = (f: Fault[]) => useStore.setState((s) => ({ grammarFaults: { ...s.grammarFaults, [key]: f } }));
  if (!grammarEnabled() || isReadOnly(root) || !/\.typ$/i.test(path) || !useStore.getState().online || spellOffFor(root, path)) { if (useStore.getState().grammarFaults[key]?.length) set([]); return []; }
  if (lastChecked.get(key) === text) return useStore.getState().grammarFaults[key] ?? [];
  try {
    const zones = await api.spellZones(text);
    const masked = text.replace(/[^\n]/g, " ").split("");
    for (const r of zones.ranges) for (let i = r.from; i < r.to && i < text.length; i++) masked[i] = text[i]!;
    const maskedText = masked.join("");
    const lang = langAt(zones, zones.ranges[0]?.from ?? 0, spellDefaultLang());
    const lt = lang ? LT_LANG[lang] : undefined;
    if (!lt || !maskedText.trim()) { set([]); return []; }
    const spell = useStore.getState().faults[key] ?? [];
    const ignored = new Set(ignoredRules());
    const found: Fault[] = [];
    // Tout le document est vérifié, bloc par bloc (le service public limite le débit : on espace les envois et on plafonne).
    const chunks = chunkLines(maskedText, 15000).filter((c) => c.text.trim());
    if (chunks.length > GRAMMAR_MAX_CHUNKS && !grammarCapWarned.has(key)) {
      grammarCapWarned.add(key);
      toast("info", "Document très long : la grammaire n'est vérifiée que sur les 180 000 premiers caractères.");
    }
    let n = 0;
    for (const ch of chunks.slice(0, GRAMMAR_MAX_CHUNKS)) {
      if (n++ > 0) await new Promise((r) => setTimeout(r, 350));
      for (const m of await api.grammarCheck(ch.text, lt, grammarUrl())) {
        const from = ch.offset + m.offset, to = from + m.length;
        if (ignored.has(m.rule) || text.slice(from, to) !== maskedText.slice(from, to) || !text.slice(from, to).trim()) continue;
        if (spell.some((f) => f.from < to && f.to > from)) continue;
        found.push({ from, to, word: text.slice(from, to), lang: lang!, grammar: { message: m.message, replacements: m.replacements, rule: m.rule } });
      }
    }
    lastChecked.set(key, text);
    set(found);
    return found;
  } catch (e) {
    if (Date.now() - notifiedFail > 120_000) { notifiedFail = Date.now(); toast("info", `Correction de grammaire indisponible : ${e instanceof Error ? e.message : String(e)}`); }
    return [];
  }
}
