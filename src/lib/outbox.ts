// Boîte d'envoi de l'espace « Équipe » : ce qu'on écrit hors ligne (rappels, discussions, réponses, clore / rouvrir)
// est gardé sur l'ordinateur, affiché tout de suite avec « ⏳ en attente d'envoi », puis envoyé dans l'ordre au retour
// d'internet (voir src/actions/team.ts). Ici : la logique pure, sans GitHub ni stockage, donc facile à tester.
import type { Reminder, ReminderOp, Topic } from "../api";

export type OutboxOp =
  | { kind: "reminder"; op: ReminderOp }
  | { kind: "topic"; title: string; body: string }
  | { kind: "reply"; number: number; body: string }
  | { kind: "topic_open"; number: number; open: boolean };

export interface OutboxItem {
  /** Identifiant local (« local:… ») : sert aussi d'identifiant au rappel ajouté hors ligne. */
  id: string;
  org: string;
  sub: string | null;
  /** Date d'écriture (ISO) : affichée sur les réponses et sujets en attente. */
  created: string;
  op: OutboxOp;
  /** Refus de GitHub (droits, projet supprimé…) : on ne réessaie plus tout seul, l'utilisateur choisit. */
  error?: string | null;
}

/** Nombre maximal d'envois gardés (au-delà, on refuse plutôt que de grossir sans fin). */
export const OUTBOX_MAX = 300;

export const LOCAL_PREFIX = "local:";
export const isLocalId = (id: string) => id.startsWith(LOCAL_PREFIX);
let counter = 0;
export const newLocalId = () => `${LOCAL_PREFIX}${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const sameSpace = (it: OutboxItem, org: string, sub: string | null) => it.org.toLowerCase() === org.toLowerCase() && (it.sub ?? null) === (sub ?? null);

/**
 * Ajoute un envoi à la file, en fusionnant ce qui s'annule ou se remplace :
 * - cocher / décocher (ou clore / rouvrir) plusieurs fois le même élément : seul le dernier choix compte, et s'il revient
 *   à l'état connu de GitHub (`current`), il n'y a plus rien à envoyer ;
 * - supprimer un rappel ajouté hors ligne : on retire simplement son ajout ;
 * - supprimer un rappel : les coches en attente sur ce rappel n'ont plus de sens.
 */
export function enqueue(list: OutboxItem[], item: OutboxItem, current?: boolean): OutboxItem[] {
  const op = item.op;
  if (op.kind === "reminder") {
    const r = op.op;
    if (r.kind === "delete" && isLocalId(r.id)) return list.filter((x) => x.id !== r.id);
    if (r.kind === "set_done" && isLocalId(r.id)) return list; // un rappel pas encore envoyé ne se coche pas
    if (r.kind === "set_done" || r.kind === "delete") {
      const rest = list.filter((x) => !(sameSpace(x, item.org, item.sub) && x.op.kind === "reminder" && x.op.op.kind === "set_done" && x.op.op.id === r.id));
      if (r.kind === "set_done" && current === r.done) return rest;
      if (r.kind === "delete" && rest.some((x) => sameSpace(x, item.org, item.sub) && x.op.kind === "reminder" && x.op.op.kind === "delete" && x.op.op.id === r.id)) return rest;
      return [...rest, item];
    }
  }
  if (op.kind === "topic_open") {
    const rest = list.filter((x) => !(sameSpace(x, item.org, item.sub) && x.op.kind === "topic_open" && x.op.number === op.number));
    return current === op.open ? rest : [...rest, item];
  }
  return [...list, item];
}

/**
 * Une action faite directement en ligne remplace ce qui attendait encore pour le même rappel ou la même discussion
 * (par exemple une coche refusée plus tôt) : sinon, un ancien choix pourrait repartir plus tard et l'écraser.
 */
export function supersede(list: OutboxItem[], org: string, sub: string | null, op: OutboxOp): OutboxItem[] {
  const target = (o: OutboxOp) =>
    o.kind === "reminder" && o.op.kind !== "add" ? `r:${o.op.id}` : o.kind === "topic_open" ? `t:${o.number}` : null;
  const key = target(op);
  if (!key) return list;
  return list.filter((x) => !(sameSpace(x, org, sub) && target(x.op) === key));
}

/** Retire un envoi (« Annuler »). */
export const cancel = (list: OutboxItem[], id: string) => list.filter((x) => x.id !== id);

/**
 * Erreur passagère (pas d'internet, GitHub surchargé, connexion à refaire, fichier modifié en même temps par un collègue) :
 * on garde l'envoi et on réessaiera plus tard. Sinon c'est un refus (droits, données refusées) : réessayer ne servirait à rien.
 */
export function isTransient(msg: string): boolean {
  return /^Erreur réseau/.test(msg)
    || /^Erreur GitHub : HTTP (5\d\d|429)/.test(msg)
    || msg.includes("limite atteinte")
    || msg.includes("reconnectez-vous")
    || msg.includes("Connectez-vous à GitHub")
    || msg.includes("changent beaucoup en ce moment")
    || /connexion internet|Pas de connexion|timed out|délai/i.test(msg);
}

/** Lit la file gardée sur l'ordinateur ; tout élément mal formé est écarté (jamais d'erreur). */
export function parseOutbox(raw: string | null): OutboxItem[] {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is OutboxItem => {
    if (!x || typeof x !== "object") return false;
    const it = x as Partial<OutboxItem>;
    const op = it.op as Partial<OutboxOp> | undefined;
    if (typeof it.id !== "string" || typeof it.org !== "string" || typeof it.created !== "string" || !op) return false;
    if (it.sub !== null && typeof it.sub !== "string") return false;
    switch (op.kind) {
      case "reminder": {
        const r = (op as { op?: Partial<ReminderOp> }).op;
        return !!r && (r.kind === "add" ? typeof (r as { text?: unknown }).text === "string" : (r.kind === "set_done" || r.kind === "delete") && typeof (r as { id?: unknown }).id === "string");
      }
      case "topic": return typeof (op as { title?: unknown }).title === "string" && typeof (op as { body?: unknown }).body === "string";
      case "reply": return typeof (op as { number?: unknown }).number === "number" && typeof (op as { body?: unknown }).body === "string";
      case "topic_open": return typeof (op as { number?: unknown }).number === "number" && typeof (op as { open?: unknown }).open === "boolean";
      default: return false;
    }
  });
}

// ───────────── affichage : ce que l'utilisateur voit en attendant l'envoi ─────────────

export interface PendingInfo { pending?: { id: string; error: string | null; what: "add" | "done" | "delete" } }
export type ShownReminder = Reminder & PendingInfo;

/** Rappels d'un espace tels qu'ils seront après l'envoi : ajouts, coches et suppressions en attente sont déjà visibles. */
export function applyReminders(list: Reminder[], items: OutboxItem[], org: string, sub: string | null, me: string): ShownReminder[] {
  let out: ShownReminder[] = list.map((r) => ({ ...r }));
  for (const it of items) {
    if (!sameSpace(it, org, sub) || it.op.kind !== "reminder") continue;
    const r = it.op.op;
    const pending = (what: "add" | "done" | "delete") => ({ id: it.id, error: it.error ?? null, what });
    if (r.kind === "add") {
      out.push({ id: it.id, text: r.text, due: r.due, project: r.project, author: me, created: it.created, done_by: null, done_at: null, pending: pending("add") });
    } else if (r.kind === "set_done") {
      out = out.map((x) => (x.id === r.id ? { ...x, done_by: r.done ? me : null, done_at: r.done ? it.created : null, pending: pending("done") } : x));
    } else {
      out = out.map((x) => (x.id === r.id ? { ...x, pending: pending("delete") } : x));
    }
  }
  return out;
}

export type ShownTopic = Topic & { pendingOpen?: { id: string; error: string | null } };

/** Discussions d'un espace avec les « clore / rouvrir » en attente déjà appliqués. */
export function applyTopics(list: Topic[], items: OutboxItem[], org: string, sub: string | null): ShownTopic[] {
  return list.map((tp) => {
    const it = items.find((x) => sameSpace(x, org, sub) && x.op.kind === "topic_open" && x.op.number === tp.number);
    return it && it.op.kind === "topic_open" ? { ...tp, open: it.op.open, pendingOpen: { id: it.id, error: it.error ?? null } } : tp;
  });
}

/** Discussions lancées hors ligne, pas encore envoyées. */
export const pendingTopics = (items: OutboxItem[], org: string, sub: string | null) =>
  items.filter((x): x is OutboxItem & { op: { kind: "topic"; title: string; body: string } } => sameSpace(x, org, sub) && x.op.kind === "topic");

/** Réponses écrites hors ligne dans un sujet, pas encore envoyées. */
export const pendingReplies = (items: OutboxItem[], org: string, sub: string | null, number: number) =>
  items.filter((x): x is OutboxItem & { op: { kind: "reply"; number: number; body: string } } => sameSpace(x, org, sub) && x.op.kind === "reply" && x.op.number === number);
