// Boîte d'envoi de l'équipe (logique pure) : fusion des changements, erreurs passagères ou refus, lecture du stockage,
// et ce que l'utilisateur voit en attendant l'envoi.
import { describe, expect, it } from "vitest";
import type { Reminder, Topic } from "../api";
import {
  applyReminders, applyTopics, cancel, enqueue, isLocalId, isTransient, newLocalId, parseOutbox, pendingReplies, pendingTopics, supersede,
  type OutboxItem, type OutboxOp,
} from "./outbox";

let n = 0;
const item = (op: OutboxOp, extra: Partial<OutboxItem> = {}): OutboxItem => ({ id: `local:${++n}`, org: "labo", sub: null, created: "2026-12-08T10:00:00Z", op, ...extra });
const done = (id: string, d: boolean, extra: Partial<OutboxItem> = {}) => item({ kind: "reminder", op: { kind: "set_done", id, done: d } }, extra);
const del = (id: string, extra: Partial<OutboxItem> = {}) => item({ kind: "reminder", op: { kind: "delete", id } }, extra);
const add = (text: string, extra: Partial<OutboxItem> = {}) => item({ kind: "reminder", op: { kind: "add", text, due: null, project: null } }, extra);
const rem = (id: string, extra: Partial<Reminder> = {}): Reminder => ({ id, text: `Rappel ${id}`, due: null, project: null, author: "malik", created: "2026-12-01T08:00:00Z", done_by: null, done_at: null, ...extra });
const topic = (number: number, extra: Partial<Topic> = {}): Topic => ({ number, title: `Sujet ${number}`, body: "", author: "malik", created: "2026-12-01T08:00:00Z", updated: "2026-12-01T08:00:00Z", replies: 0, open: true, ...extra });

describe("identifiants locaux", () => {
  it("toujours différents, et reconnus comme locaux", () => {
    const ids = new Set(Array.from({ length: 500 }, newLocalId));
    expect(ids.size).toBe(500);
    for (const id of ids) expect(isLocalId(id)).toBe(true);
    expect(isLocalId("a1b2c3")).toBe(false);
  });
});

describe("mettre dans la boîte (fusion)", () => {
  it("ajouts, discussions et réponses s'empilent dans l'ordre", () => {
    const a = add("Rendre le chapitre 2");
    const tp = item({ kind: "topic", title: "Qui relit ?", body: "" });
    const r1 = item({ kind: "reply", number: 3, body: "Moi" });
    const r2 = item({ kind: "reply", number: 3, body: "Moi aussi" });
    expect(enqueue(enqueue(enqueue(enqueue([], a), tp), r1), r2)).toEqual([a, tp, r1, r2]);
  });

  it("cocher puis décocher : le dernier choix compte, et revenir à l'état de GitHub n'envoie rien", () => {
    const l1 = enqueue([], done("r1", true), false);
    expect(l1).toHaveLength(1);
    const back = enqueue(l1, done("r1", false), false);
    expect(back).toEqual([]);
    const again = enqueue(enqueue(l1, done("r1", false)), done("r1", true));
    expect(again).toHaveLength(1);
    expect((again[0]!.op as { op: { done: boolean } }).op.done).toBe(true);
  });

  it("les coches d'un autre rappel ou d'un autre espace ne sont pas touchées", () => {
    const a = done("r1", true);
    const b = done("r1", true, { sub: "redaction" });
    const c = done("r1", true, { org: "asso" });
    const l = enqueue(enqueue(enqueue([], a), b), c);
    expect(enqueue(l, done("r2", true))).toHaveLength(4);
    expect(enqueue(l, done("r1", false), false)).toEqual([b, c]); // même espace (« Labo » = « labo »)
    expect(enqueue(l, done("r1", false, { org: "LABO" }), false)).toEqual([b, c]);
  });

  it("supprimer un rappel : ses coches en attente disparaissent, et deux suppressions n'en font qu'une", () => {
    const l = enqueue(enqueue([], done("r1", true)), del("r1"));
    expect(l.map((x) => (x.op as { op: { kind: string } }).op.kind)).toEqual(["delete"]);
    expect(enqueue(l, del("r1"))).toHaveLength(1);
  });

  it("supprimer un rappel ajouté hors ligne = annuler son ajout ; on ne peut pas le cocher", () => {
    const a = add("Brouillon");
    const l = enqueue([], a);
    expect(enqueue(l, done(a.id, true))).toBe(l);
    expect(enqueue(l, del(a.id))).toEqual([]);
  });

  it("clore puis rouvrir une discussion ouverte sur GitHub : plus rien à envoyer", () => {
    const close = item({ kind: "topic_open", number: 4, open: false });
    const l = enqueue([], close, true);
    expect(l).toEqual([close]);
    expect(enqueue(l, item({ kind: "topic_open", number: 4, open: true }), true)).toEqual([]);
    expect(enqueue(l, item({ kind: "topic_open", number: 5, open: false }), true)).toHaveLength(2);
  });

  it("une action faite en ligne remplace ce qui attendait pour le même rappel ou la même discussion", () => {
    const l = [done("r1", true, { error: "refus" }), del("r2"), item({ kind: "topic_open", number: 4, open: false }), add("x"), item({ kind: "reply", number: 4, body: "ok" })];
    expect(supersede(l, "labo", null, { kind: "reminder", op: { kind: "set_done", id: "r1", done: false } })).toEqual(l.slice(1));
    expect(supersede(l, "labo", null, { kind: "reminder", op: { kind: "set_done", id: "r2", done: true } })).toEqual([l[0], ...l.slice(2)]);
    expect(supersede(l, "labo", null, { kind: "topic_open", number: 4, open: true })).toEqual([l[0], l[1], l[3], l[4]]);
    expect(supersede(l, "labo", "redaction", { kind: "topic_open", number: 4, open: true })).toEqual(l);
    expect(supersede(l, "labo", null, { kind: "reply", number: 4, body: "x" })).toBe(l);
  });

  it("annuler retire seulement l'envoi choisi", () => {
    const a = add("a"); const b = add("b");
    expect(cancel([a, b], a.id)).toEqual([b]);
    expect(cancel([a, b], "inconnu")).toEqual([a, b]);
  });
});

describe("erreur passagère ou refus", () => {
  it("passagères : réseau, GitHub surchargé, connexion à refaire, fichier modifié en même temps", () => {
    for (const m of [
      "Erreur réseau : error sending request for url (https://api.github.com/…)",
      "Erreur GitHub : HTTP 502 Bad Gateway",
      "Erreur GitHub : HTTP 429 ",
      "Erreur GitHub : Action refusée par GitHub (droits insuffisants ou limite atteinte). API rate limit exceeded",
      "Erreur GitHub : Session GitHub expirée ou invalide : reconnectez-vous.",
      "Erreur GitHub : Connectez-vous à GitHub d'abord (panneau Partage).",
      "Les rappels de l'équipe changent beaucoup en ce moment : réessayez dans un instant.",
      "Pas de connexion internet",
    ]) expect(isTransient(m), m).toBe(true);
  });

  it("refus : droits, dépôt introuvable, données refusées", () => {
    for (const m of [
      "Erreur GitHub : Introuvable, ou vous n'avez pas accès à ce dépôt.",
      "Erreur GitHub : Validation Failed",
      "Le rappel est vide.",
      "Date invalide : « 31/12 » (attendu : AAAA-MM-JJ).",
      "Impossible d'enregistrer les rappels : le dépôt « labo/typhive-equipe » est introuvable ou vous n'y avez pas accès.",
      "Erreur GitHub : HTTP 410 Gone",
    ]) expect(isTransient(m), m).toBe(false);
  });
});

describe("lire la boîte gardée sur l'ordinateur", () => {
  it("relit ce qui a été écrit", () => {
    const l = [add("a"), done("r1", true), del("r2", { sub: "redaction" }), item({ kind: "topic", title: "T", body: "B" }), item({ kind: "reply", number: 2, body: "R" }), item({ kind: "topic_open", number: 2, open: false }, { error: "refus" })];
    expect(parseOutbox(JSON.stringify(l))).toEqual(l);
  });

  it("vide, abîmé ou d'une autre forme : rien, sans erreur ; les éléments mal formés sont écartés", () => {
    expect(parseOutbox(null)).toEqual([]);
    expect(parseOutbox("")).toEqual([]);
    expect(parseOutbox("{pas du json")).toEqual([]);
    expect(parseOutbox(JSON.stringify({ a: 1 }))).toEqual([]);
    const ok = add("garde");
    const bad = [
      null, 3, "x", { id: 1 },
      { ...ok, id: undefined }, { ...ok, sub: 4 }, { ...ok, op: { kind: "inconnu" } },
      { ...ok, op: { kind: "reminder", op: { kind: "add" } } },
      { ...ok, op: { kind: "reminder", op: { kind: "set_done" } } },
      { ...ok, op: { kind: "reply", number: "2", body: "x" } },
      { ...ok, op: { kind: "topic_open", number: 2, open: "non" } },
      { ...ok, op: { kind: "topic", title: 5, body: "" } },
    ];
    expect(parseOutbox(JSON.stringify([...bad, ok]))).toEqual([ok]);
  });
});

describe("ce qu'on voit en attendant l'envoi", () => {
  it("rappels : ajouts à la fin, coches et suppressions marquées, seulement pour cet espace", () => {
    const a = add("Nouveau", { created: "2026-12-08T09:00:00Z" });
    const d = done("r1", true, { created: "2026-12-08T09:05:00Z" });
    const x = del("r2", { error: "refus" });
    const other = add("Ailleurs", { sub: "redaction" });
    const shown = applyReminders([rem("r1"), rem("r2"), rem("r3")], [a, d, x, other], "Labo", null, "camille");
    expect(shown.map((r) => [r.id, r.done_by, r.pending?.what ?? null, r.pending?.error ?? null])).toEqual([
      ["r1", "camille", "done", null],
      ["r2", null, "delete", "refus"],
      ["r3", null, null, null],
      [a.id, null, "add", null],
    ]);
    expect(shown[0]!.done_at).toBe("2026-12-08T09:05:00Z");
    expect(shown[3]).toMatchObject({ text: "Nouveau", author: "camille", created: "2026-12-08T09:00:00Z" });
  });

  it("décocher hors ligne un rappel fait", () => {
    const shown = applyReminders([rem("r1", { done_by: "malik", done_at: "x" })], [done("r1", false)], "labo", null, "camille");
    expect(shown[0]).toMatchObject({ done_by: null, done_at: null, pending: { what: "done" } });
  });

  it("la liste de GitHub n'est jamais modifiée", () => {
    const list = [rem("r1")];
    applyReminders(list, [done("r1", true)], "labo", null, "camille");
    expect(list[0]!.done_by).toBeNull();
  });

  it("discussions : clore / rouvrir en attente, nouvelles discussions et réponses en attente", () => {
    const close = item({ kind: "topic_open", number: 1, open: false });
    const tp = item({ kind: "topic", title: "Qui relit ?", body: "" });
    const rp = item({ kind: "reply", number: 1, body: "Moi" });
    const rpOther = item({ kind: "reply", number: 2, body: "Non" });
    const sub = item({ kind: "topic", title: "Ailleurs", body: "" }, { sub: "redaction" });
    const all = [close, tp, rp, rpOther, sub];
    const shown = applyTopics([topic(1), topic(2)], all, "labo", null);
    expect(shown.map((x) => [x.number, x.open, !!x.pendingOpen])).toEqual([[1, false, true], [2, true, false]]);
    expect(pendingTopics(all, "labo", null)).toEqual([tp]);
    expect(pendingTopics(all, "labo", "redaction")).toEqual([sub]);
    expect(pendingReplies(all, "labo", null, 1)).toEqual([rp]);
    expect(pendingReplies(all, "labo", "redaction", 1)).toEqual([]);
  });
});
