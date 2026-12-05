// Modifications de l'IA en attente de relecture dans l'éditeur (ancien texte en rouge, nouveau en vert, ✓ / ✗ sur place).
// Ce module ne connaît ni React ni CodeMirror : l'éditeur le lit, le panneau IA l'alimente.

import { placeEdit, type EditState } from "./ai-edits";

export interface Review {
  /** « discussion|message|n° de modification » */
  key: string;
  file: string;
  search: string;
  replace: string;
  /** Nombre de modifications dans le message (pour ranger l'état de chacune). */
  count: number;
}

const byRoot = new Map<string, Review[]>();
const listeners = new Set<(root: string) => void>();
let decider: ((root: string, key: string, state: EditState) => void) | null = null;

export const reviewKey = (chatId: string, msg: number, edit: number) => `${chatId}|${msg}|${edit}`;
export function parseKey(key: string): { chatId: string; msg: number; edit: number } | null {
  const m = /^(.+)\|(\d+)\|(\d+)$/.exec(key);
  return m ? { chatId: m[1]!, msg: Number(m[2]), edit: Number(m[3]) } : null;
}

export function onReviews(f: (root: string) => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
const emit = (root: string) => listeners.forEach((f) => f(root));

/** Ajoute des modifications à relire (sans doublon). */
export function addReviews(root: string, list: Review[]) {
  const cur = byRoot.get(root) ?? [];
  const fresh = list.filter((r) => !cur.some((c) => c.key === r.key));
  if (!fresh.length) return;
  byRoot.set(root, [...cur, ...fresh]);
  emit(root);
}

export function removeReview(root: string, key: string) {
  const cur = byRoot.get(root) ?? [];
  if (!cur.some((c) => c.key === key)) return;
  byRoot.set(root, cur.filter((c) => c.key !== key));
  emit(root);
}

export const reviewsFor = (root: string, file: string) => (byRoot.get(root) ?? []).filter((r) => r.file === file);
export const hasReview = (root: string, key: string) => (byRoot.get(root) ?? []).some((r) => r.key === key);

/** Le panneau IA indique ici comment ranger une décision (Accepter / Refuser / introuvable). */
export function setDecider(f: (root: string, key: string, state: EditState) => void) {
  decider = f;
}

/** Décision prise (dans l'éditeur ou le panneau) : on la range et on retire la modification de la relecture. */
export function decide(root: string, key: string, state: EditState) {
  removeReview(root, key);
  decider?.(root, key, state);
}

/** Pour les tests. */
export function clearReviews() {
  byRoot.clear();
}




export interface Placed { key: string; from: number; to: number; insert: string }

/** Où afficher chaque modification à relire dans `doc`. Celles qui sont déjà affichées gardent leur place (elles suivent
 *  les frappes) ; une modification introuvable est signalée ; une qui chevauche une autre attend que celle-ci soit décidée. */
export function planProposals(doc: string, reviews: Review[], shown: Placed[]): { proposals: Placed[]; failed: { key: string; state: "missing" | "ambiguous" }[] } {
  const keys = new Set(reviews.map((r) => r.key));
  const proposals = shown.filter((p) => keys.has(p.key));
  const failed: { key: string; state: "missing" | "ambiguous" }[] = [];
  for (const r of reviews) {
    if (proposals.some((p) => p.key === r.key)) continue;
    const at = placeEdit(doc, r);
    if (typeof at === "string") { failed.push({ key: r.key, state: at }); continue; }
    const placed: Placed = { key: r.key, ...at };
    const overlaps = proposals.some((p) => placed.from < p.to && p.from < placed.to || (placed.from === placed.to && placed.from === p.to));
    if (!overlaps) proposals.push(placed);
  }
  return { proposals, failed };
}
