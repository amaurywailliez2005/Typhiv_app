import { describe, expect, it } from "vitest";
import { freshNotices } from "./notices";
import type { Notice } from "../store";

const n = (id: string, kind: Notice["kind"], root?: string): Notice => ({ id, kind, title: id, detail: "", time: "", root });

describe("notifications de nouvelles versions", () => {
  it("disparaissent une fois les versions récupérées, restent sinon", () => {
    const list = [n("a", "commits", "A"), n("b", "commits", "B"), n("c", "commits", "C"), n("inv", "invitation")];
    const behind: Record<string, number | undefined> = { A: 0, B: 2, C: undefined };
    expect(freshNotices(list, (r) => behind[r]).map((x) => x.id)).toEqual(["b", "c", "inv"]);
  });
  it("une invitation n'est jamais retirée par ce nettoyage", () => {
    expect(freshNotices([n("inv", "invitation", "A")], () => 0)).toHaveLength(1);
  });
});

import { newClaims, withoutTeamNotices } from "./notices";
describe("notifications de réservation", () => {
  const malik = { who: "Malik", since: "2026-12-05T10:00:00Z", login: "malik" };
  const moi = { who: "Camille", since: "2026-12-05T11:00:00Z", login: "camille" };
  const mine = (c: { login?: string }) => c.login === "camille";
  it("annonce les nouvelles réservations des autres, pas les miennes ni les anciennes", () => {
    expect(newClaims(undefined, { "a.typ": malik }, mine)).toEqual([]); // première lecture : rien
    expect(newClaims({}, { "a.typ": malik, "b.typ": moi }, mine)).toEqual([["a.typ", malik]]);
    expect(newClaims({ "a.typ": malik }, { "a.typ": malik }, mine)).toEqual([]); // déjà connue
    const reprise = { ...malik, since: "2026-12-05T12:00:00Z" };
    expect(newClaims({ "a.typ": moi }, { "a.typ": reprise }, mine)).toEqual([["a.typ", reprise]]); // il me l'a reprise
  });
  it("une réservation retirée efface sa notification", () => {
    const list: Notice[] = [{ id: "c", kind: "claim", title: "", detail: "", time: "", root: "A", path: "a.typ" }];
    expect(freshNotices(list, () => 3, () => ({ "a.typ": malik }))).toHaveLength(1);
    expect(freshNotices(list, () => 3, () => ({}))).toHaveLength(0);
    expect(freshNotices(list, () => 3, () => undefined)).toHaveLength(1); // réservations pas encore lues
  });
  it("après synchronisation : versions et réservations du projet effacées, invitations et autres projets gardés", () => {
    const list: Notice[] = [
      { id: "1", kind: "commits", title: "", detail: "", time: "", root: "A" },
      { id: "2", kind: "claim", title: "", detail: "", time: "", root: "A", path: "x" },
      { id: "3", kind: "commits", title: "", detail: "", time: "", root: "B" },
      { id: "4", kind: "invitation", title: "", detail: "", time: "" },
    ];
    expect(withoutTeamNotices(list, "A").map((n) => n.id)).toEqual(["3", "4"]);
  });
});
