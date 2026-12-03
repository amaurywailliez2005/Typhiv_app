// Traduction de l'interface (français ↔ anglais ↔ allemand).
// Principe : le texte français écrit dans le code sert de clé. Un observateur du DOM remplace chaque texte
// reconnu par sa traduction ; les textes inconnus restent en français. Cela couvre aussi les messages envoyés par le moteur Rust.
import { DE } from "./de";
import { EN } from "./en";

export type UiLang = "fr" | "en" | "de";
export const UI_LANGS: [UiLang, string][] = [["fr", "Français"], ["en", "English"], ["de", "Deutsch"]];

const DICTS: Record<UiLang, Record<string, string>> = { fr: {}, en: EN, de: DE };
let lang: UiLang = "fr";
const listeners = new Set<() => void>();

export const currentLang = () => lang;
export const onLangChange = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));

/** Langue de départ : celle du système si elle est gérée, sinon le français. */
export function detectLang(): UiLang {
  const n = (typeof navigator !== "undefined" ? navigator.language : "fr").toLowerCase();
  return n.startsWith("en") ? "en" : n.startsWith("de") ? "de" : "fr";
}

interface Pattern { re: RegExp; to: string; n: number }
const patternCache = new Map<UiLang, Pattern[]>();

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function patternsFor(l: UiLang): Pattern[] {
  let p = patternCache.get(l);
  if (!p) {
    p = [];
    for (const [fr, to] of Object.entries(DICTS[l])) {
      if (!/\{\d+\}/.test(fr)) continue;
      const parts = fr.split(/\{\d+\}/);
      const re = new RegExp("^" + parts.map(esc).join("(.*?)") + "$", "s");
      p.push({ re, to, n: fr.length });
    }
    p.sort((a, b) => b.n - a.n);
    patternCache.set(l, p);
  }
  return p;
}

const norm = (s: string) => s.replace(/\s+/g, " ");

/** Traduit un texte français (les espaces autour sont conservés). */
export function translate(text: string, to: UiLang = lang): string {
  if (to === "fr" || !text) return text;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  const core = norm(m[2]!);
  if (!core) return text;
  const d = DICTS[to];
  const direct = d[core];
  if (direct !== undefined) return m[1] + direct + m[3];
  for (const p of patternsFor(to)) {
    const g = p.re.exec(core);
    if (g) return m[1] + p.to.replace(/\{(\d+)\}/g, (_, i: string) => g[Number(i) + 1] ?? "") + m[3];
  }
  return text;
}

/** À utiliser dans le code pour les textes qui ne passent pas par l'écran (titres de boîtes de dialogue…). */
export const t = (fr: string, vars?: Record<string, string | number>): string => {
  let s = translate(fr);
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
};

export function setLang(l: UiLang) {
  if (l === lang) return;
  lang = l;
  if (typeof document !== "undefined") document.documentElement.lang = l;
  retranslateAll();
  listeners.forEach((f) => f());
}

// ───────────────────────── observateur du DOM ─────────────────────────

const SKIP = ".cm-editor, [data-no-i18n], .md, textarea, script, style, pre, code, svg";
const ATTRS = ["title", "placeholder", "aria-label", "alt"];
const origText = new WeakMap<Text, string>();
const lastText = new WeakMap<Text, string>();
const origAttr = new WeakMap<Element, Record<string, string>>();
const lastAttr = new WeakMap<Element, Record<string, string>>();

function skipped(n: Node): boolean {
  const el = n.nodeType === 1 ? (n as Element) : n.parentElement;
  return !el || !!el.closest(SKIP);
}

function doText(n: Text) {
  if (skipped(n)) return;
  const cur = n.data;
  if (lastText.get(n) !== cur) origText.set(n, cur); // modifié par React : nouveau texte d'origine
  const src = origText.get(n) ?? cur;
  const out = translate(src);
  if (out !== cur) n.data = out;
  lastText.set(n, out);
}

function doAttrs(el: Element) {
  if (skipped(el)) return;
  const o = origAttr.get(el) ?? {};
  const l = lastAttr.get(el) ?? {};
  for (const a of ATTRS) {
    const cur = el.getAttribute(a);
    if (cur === null) continue;
    if (l[a] !== cur) o[a] = cur;
    const out = translate(o[a] ?? cur);
    if (out !== cur) el.setAttribute(a, out);
    l[a] = out;
  }
  origAttr.set(el, o);
  lastAttr.set(el, l);
}

function walk(root: Node) {
  if (root.nodeType === 3) return doText(root as Text);
  if (root.nodeType !== 1) return;
  const el = root as Element;
  if (el.matches?.(SKIP)) return;
  doAttrs(el);
  for (const c of Array.from(el.childNodes)) walk(c);
}

function retranslateAll() {
  if (typeof document !== "undefined") walk(document.body);
}

let observer: MutationObserver | null = null;
export function startI18n(initial: UiLang) {
  lang = initial;
  document.documentElement.lang = initial;
  if (observer) return;
  observer = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "characterData") doText(m.target as Text);
      else if (m.type === "attributes") doAttrs(m.target as Element);
      else m.addedNodes.forEach((n) => walk(n));
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  retranslateAll();
}
