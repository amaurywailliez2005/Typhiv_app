import { describe, expect, it } from "vitest";
import type { Reminder, Team } from "../api";
import { addDays, dueReminders, dueState, reminderStillOpen, repoNameFrom, shortDate, todayIso } from "./team";
import { freshNotices } from "./notices";
import type { Notice } from "../store";

const rem = (id: string, due: string | null, done = false, extra: Partial<Reminder> = {}): Reminder => ({
  id, text: id, due, project: null, author: "alice", created: "2026-12-01T08:00:00Z", done_by: done ? "bob" : null, done_at: done ? "2026-12-02T08:00:00Z" : null, ...extra,
});
const team = (login: string, reminders: Reminder[]): Team => ({ login, avatar_url: "", repos: [], reminders, reminders_error: null, topics: [], topics_error: null, subteams: [], all_subteams: true, owner: false, everyone_sees_all: null });

describe("dates des rappels", () => {
  it("la date du jour suit l'horloge de l'ordinateur, pas l'heure UTC", () => {
    expect(todayIso(new Date(2026, 11, 7, 23, 59))).toBe("2026-12-07");
    expect(todayIso(new Date(2026, 0, 1, 0, 1))).toBe("2026-01-01");
  });
  it("ajouter des jours passe les fins de mois et d'année, et les années bissextiles", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("échéance en retard, aujourd'hui, demain, plus tard ou aucune", () => {
    const today = "2026-12-07";
    expect(dueState("2026-12-06", today)).toBe("late");
    expect(dueState("2025-12-31", today)).toBe("late");
    expect(dueState("2026-12-07", today)).toBe("today");
    expect(dueState("2026-12-08", today)).toBe("tomorrow");
    expect(dueState("2026-12-09", today)).toBe("later");
    expect(dueState(null, today)).toBe("none");
    expect(dueState("", today)).toBe("none");
    expect(dueState("2027-01-01", "2026-12-31")).toBe("tomorrow");
  });
  it("affiche une date courte dans la langue de l'interface", () => {
    expect(shortDate("2026-12-12", "fr")).toMatch(/12/);
    expect(shortDate("2026-12-12", "fr")).toMatch(/déc/);
    expect(shortDate("2026-12-12", "en")).toMatch(/Dec/);
    expect(shortDate("n'importe quoi", "fr")).toBe("n'importe quoi");
  });
});

describe("rappels annoncés dans la cloche", () => {
  it("seulement ceux à faire, en retard, pour aujourd'hui ou pour demain, de toutes les équipes", () => {
    const teams = [
      team("labo", [rem("retard", "2026-12-01"), rem("auj", "2026-12-07"), rem("demain", "2026-12-08"), rem("plus-tard", "2026-12-20"), rem("sans", null), rem("fait", "2026-12-01", true)]),
      team("asso", [rem("asso-auj", "2026-12-07")]),
    ];
    expect(dueReminders(teams, "2026-12-07").map((x) => `${x.org}:${x.reminder.id}:${x.state}`)).toEqual([
      "labo:retard:late", "labo:auj:today", "labo:demain:tomorrow", "asso:asso-auj:today",
    ]);
    expect(dueReminders([], "2026-12-07")).toEqual([]);
  });
  it("un rappel fait ou supprimé par un collègue efface sa notification ; équipe pas encore lue : on la garde", () => {
    const teams = [team("Labo", [rem("ouvert", "2026-12-07"), rem("fait", "2026-12-07", true)])];
    expect(reminderStillOpen(teams, "labo", "ouvert")).toBe(true);
    expect(reminderStillOpen(teams, "labo", "fait")).toBe(false);
    expect(reminderStillOpen(teams, "labo", "supprime")).toBe(false);
    expect(reminderStillOpen(teams, "autre", "x")).toBeUndefined();
    expect(reminderStillOpen(null, "labo", "ouvert")).toBeUndefined();
    const n = (id: string, reminderId: string, org = "labo"): Notice => ({ id, kind: "reminder", title: id, detail: "", time: "", org, reminderId });
    const notices = [n("a", "ouvert"), n("b", "fait"), n("c", "supprime"), n("d", "x", "autre"), { id: "inv", kind: "invitation", title: "", detail: "", time: "" } as Notice];
    const kept = freshNotices(notices, () => undefined, () => undefined, (org, id) => reminderStillOpen(teams, org, id));
    expect(kept.map((x) => x.id)).toEqual(["a", "d", "inv"]);
    // Sans information sur les équipes (anciens appels) : rien n'est retiré.
    expect(freshNotices(notices, () => undefined).length).toBe(5);
  });
});

describe("nom d'un projet sur GitHub", () => {
  it("retire accents et caractères refusés par GitHub", () => {
    expect(repoNameFrom("Mémoire de fin d'études")).toBe("Memoire-de-fin-d-etudes");
    expect(repoNameFrom("Rapport_labo.v2")).toBe("Rapport_labo.v2");
    expect(repoNameFrom("  Cœur & Âme  ")).toBe("Coeur-Ame");
    expect(repoNameFrom("Straße")).toBe("Strasse");
    expect(repoNameFrom("Ærø")).toBe("AEro");
    expect(repoNameFrom("--a--b--")).toBe("a-b");
    expect(repoNameFrom(".cache")).toBe("cache");
  });
  it("jamais vide, jamais plus de 100 caractères, jamais terminé par un tiret", () => {
    expect(repoNameFrom("")).toBe("projet");
    expect(repoNameFrom("???")).toBe("projet");
    expect(repoNameFrom("日本語")).toBe("projet");
    const long = repoNameFrom(`${"a".repeat(99)} b`);
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long.endsWith("-")).toBe(false);
  });
  it("tout résultat est un nom accepté par GitHub (lettres, chiffres, - _ .)", () => {
    for (const s of ["Thèse — chapitre 1", "Projet (final) !!", "été 2026", "a/b\\c", "x".repeat(300), "Ünïcödé ñ ç"]) {
      const r = repoNameFrom(s);
      expect(r, s).toMatch(/^[A-Za-z0-9._-]{1,100}$/);
      expect(r, s).not.toMatch(/^[-.]|[-.]$/);
    }
  });
});

import { translate } from "../i18n";
describe("traductions de l'espace Équipe", () => {
  it("les textes de l'écran et les messages du moteur sont traduits en anglais et en allemand", () => {
    const keys = [
      "Équipes", "📌 Rappels de l'équipe", "Projets de l'équipe", "+ Nouveau projet dans l'équipe", "Sur cet ordinateur seulement", "Pour aujourd'hui.",
      "Le fichier des rappels de l'équipe (typhive-equipe/rappels.json) est abîmé : il n'a pas été modifié. Corrigez-le ou supprimez-le sur GitHub.",
      "Les rappels de l'équipe changent beaucoup en ce moment : réessayez dans un instant.",
    ];
    for (const k of keys) {
      expect(translate(k, "en"), `EN : ${k}`).not.toBe(k);
      expect(translate(k, "de"), `DE : ${k}`).not.toBe(k);
    }
    expect(translate("Date invalide : « 31/12 » (attendu : AAAA-MM-JJ).", "en")).toBe("Invalid date: “31/12” (expected: YYYY-MM-DD).");
    expect(translate("Rappel trop long (500 caractères au plus).", "de")).toBe("Erinnerung zu lang (höchstens 500 Zeichen).");
    expect(translate("GitHub refuse de créer un projet dans l'équipe « labo » : un administrateur de l'équipe doit autoriser les membres à créer des dépôts, ou Typhive doit être autorisé pour cette équipe.", "en")).toContain("team “labo”");
  });
});
