// Discussions et sous-équipes : espaces, « non lu », annonces qui s'effacent une fois lues, rappels des sous-équipes.
import { describe, expect, it } from "vitest";
import type { Reminder, SubTeam, Team, TeamRepo, Topic } from "../api";
import type { Notice } from "../store";
import { allSpaces, baseline, isUnread, markSeen, spaceKey, spaceRepo, teamSpaces, topicKey, unreadCount, unreadTopics, upsertTopic } from "./discussions";
import { freshNotices } from "./notices";
import { dueReminders, reminderStillOpen } from "./team";

const topic = (number: number, updated: string, extra: Partial<Topic> = {}): Topic => ({
  number, title: `Sujet ${number}`, body: "", author: "malik", created: "2026-12-01T08:00:00Z", updated, replies: 0, open: true, ...extra,
});
const rem = (id: string, due: string | null, done = false): Reminder => ({
  id, text: id, due, project: null, author: "alice", created: "2026-12-01T08:00:00Z", done_by: done ? "bob" : null, done_at: done ? "2026-12-02T08:00:00Z" : null,
});
const repo = (name: string): TeamRepo => ({
  name, full_name: `Labo/${name}`, private: true, html_url: "", clone_url: "", description: null, pushed_at: null, can_write: true, can_admin: true, local_path: null,
});
const sub = (slug: string, extra: Partial<SubTeam> = {}): SubTeam => ({
  slug, name: slug[0]!.toUpperCase() + slug.slice(1), description: null, parent: null, parent_slug: null, access: "member", secret: false, html_url: null, repos: [], reminders: [], reminders_error: null, topics: [], topics_error: null, ...extra,
});
const team = (login: string, extra: Partial<Team> = {}): Team => ({
  login, avatar_url: "", repos: [], reminders: [], reminders_error: null, topics: [], topics_error: null, subteams: [], all_subteams: true, owner: false, everyone_sees_all: null, ...extra,
});

describe("noms des espaces (les mêmes que le moteur)", () => {
  it("toute l'équipe : typhive-equipe ; une sous-équipe : typhive-equipe-<identifiant>", () => {
    expect(spaceRepo(null)).toBe("typhive-equipe");
    expect(spaceRepo(undefined)).toBe("typhive-equipe");
    expect(spaceRepo("redaction")).toBe("typhive-equipe-redaction");
    // Nom trop long pour GitHub : coupé à 100 caractères, jamais terminé par un tiret ou un point.
    const long = spaceRepo(`${"a".repeat(84)}-b`);
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long).toMatch(/^typhive-equipe-a+$/);
  });
  it("la clé d'un sujet ignore la casse du nom de l'équipe", () => {
    expect(topicKey("Labo", null, 3)).toBe("labo/typhive-equipe#3");
    expect(topicKey("labo", "redaction", 3)).toBe("labo/typhive-equipe-redaction#3");
    expect(spaceKey("LABO", "redaction")).toBe("space:labo/typhive-equipe-redaction");
  });
});

describe("espaces d'une équipe", () => {
  it("toute l'équipe d'abord, puis chaque sous-équipe avec ses seuls projets", () => {
    const t = team("Labo", {
      repos: [repo("memoire"), repo("figures"), repo("budget")],
      subteams: [
        sub("redaction", { repos: ["labo/memoire", "Labo/figures", "labo/disparu"] }),
        sub("figures", { name: "Figures", parent: "Rédaction", repos: [] }),
      ],
    });
    const spaces = teamSpaces(t);
    expect(spaces.map((s) => [s.sub, s.label])).toEqual([[null, null], ["redaction", "Redaction"], ["figures", "Rédaction › Figures"]]);
    expect(spaces[0]!.repos.map((r) => r.name)).toEqual(["memoire", "figures", "budget"]);
    // « labo/disparu » n'est pas (ou plus) visible : il n'est pas affiché.
    expect(spaces[1]!.repos.map((r) => r.name)).toEqual(["memoire", "figures"]);
    expect(spaces[2]!.repos).toEqual([]);
    expect(allSpaces([t]).map((s) => s.sub)).toEqual([null, "redaction", "figures"]);
  });
  it("ancienne liste gardée sur l'ordinateur (sans sous-équipes ni discussions) : un seul espace, vide", () => {
    const old = { login: "labo", avatar_url: "", repos: [], reminders: [rem("r", null)], reminders_error: null } as unknown as Team;
    const spaces = teamSpaces(old);
    expect(spaces).toHaveLength(1);
    expect(spaces[0]!.topics).toEqual([]);
    expect(spaces[0]!.reminders.map((r) => r.id)).toEqual(["r"]);
  });
});

describe("discussions non lues", () => {
  const t = team("labo", {
    topics: [topic(2, "2026-12-05T10:00:00Z"), topic(1, "2026-12-03T10:00:00Z")],
    subteams: [sub("redaction", { topics: [topic(1, "2026-12-04T10:00:00Z")] })],
  });

  it("premier passage : les discussions déjà là ne sont pas annoncées", () => {
    const seen = baseline({}, allSpaces([t]), "2026-12-07T09:00:00Z")!;
    expect(seen[spaceKey("labo", null)]).toBe("2026-12-07T09:00:00Z");
    expect(seen[spaceKey("labo", "redaction")]).toBe("2026-12-07T09:00:00Z");
    expect(unreadTopics(seen, allSpaces([t]))).toEqual([]);
    // Rien de nouveau : la liste « déjà lu » ne change pas.
    expect(baseline(seen, allSpaces([t]), "2026-12-08T09:00:00Z")).toBeNull();
  });

  it("nouvelle sous-équipe plus tard : seule elle reçoit son premier passage", () => {
    const seen = baseline({}, allSpaces([t]), "2026-12-07T09:00:00Z")!;
    const t2 = { ...t, subteams: [...t.subteams, sub("figures", { topics: [topic(1, "2026-12-01T10:00:00Z")] })] };
    const next = baseline(seen, allSpaces([t2]), "2026-12-08T09:00:00Z")!;
    expect(next[spaceKey("labo", "figures")]).toBe("2026-12-08T09:00:00Z");
    expect(next[spaceKey("labo", null)]).toBe("2026-12-07T09:00:00Z");
    expect(unreadTopics(next, allSpaces([t2]))).toEqual([]);
  });

  it("nouveau sujet ou nouvelle réponse : non lu ; une fois lu, plus annoncé", () => {
    let seen = baseline({}, allSpaces([t]), "2026-12-07T09:00:00Z")!;
    const t2 = team("labo", {
      topics: [topic(3, "2026-12-07T11:00:00Z"), topic(2, "2026-12-07T10:00:00Z", { replies: 1 }), topic(1, "2026-12-03T10:00:00Z")],
      subteams: [sub("redaction", { topics: [topic(1, "2026-12-04T10:00:00Z")] })],
    });
    const unread = unreadTopics(seen, allSpaces([t2]));
    expect(unread.map((u) => `${u.space.sub ?? "*"}#${u.topic.number}`)).toEqual(["*#3", "*#2"]);
    expect(unreadCount(seen, allSpaces([t2])[0]!)).toBe(2);
    seen = markSeen(seen, "labo", null, t2.topics[0]!);
    seen = markSeen(seen, "LABO", null, t2.topics[1]!);
    expect(unreadTopics(seen, allSpaces([t2]))).toEqual([]);
  });

  it("le même numéro dans deux espaces n'est pas confondu", () => {
    const seen = baseline({}, allSpaces([t]), "2026-12-07T09:00:00Z")!;
    const s = markSeen(seen, "labo", null, topic(1, "2026-12-09T00:00:00Z"));
    expect(isUnread(s, "labo", "redaction", topic(1, "2026-12-08T00:00:00Z"))).toBe(true);
    expect(isUnread(s, "labo", null, topic(1, "2026-12-08T00:00:00Z"))).toBe(false);
  });

  it("« lu » ne recule jamais (une vieille copie ne fait pas réapparaître une annonce)", () => {
    const seen = { [topicKey("labo", null, 1)]: "2026-12-07T10:00:00Z" };
    expect(markSeen(seen, "labo", null, topic(1, "2026-12-01T00:00:00Z"))).toBe(seen);
    expect(markSeen(seen, "labo", null, topic(1, "2026-12-07T10:00:00Z"))).toBe(seen);
    expect(markSeen(seen, "labo", null, topic(1, "2026-12-08T00:00:00Z"))[topicKey("labo", null, 1)]).toBe("2026-12-08T00:00:00Z");
  });

  it("espace jamais lu : rien n'est annoncé (on attend son premier passage)", () => {
    expect(isUnread({}, "labo", null, topic(1, "2026-12-08T00:00:00Z"))).toBe(false);
  });

  it("un sujet modifié remonte en tête, sans doublon", () => {
    const l = [topic(2, "2026-12-05T10:00:00Z"), topic(1, "2026-12-03T10:00:00Z")];
    expect(upsertTopic(l, topic(1, "2026-12-06T10:00:00Z", { replies: 1 })).map((x) => [x.number, x.replies])).toEqual([[1, 1], [2, 0]]);
    expect(upsertTopic(l, topic(3, "2026-12-01T00:00:00Z")).map((x) => x.number)).toEqual([2, 1, 3]);
    expect(upsertTopic([], topic(4, "2026-12-01T00:00:00Z")).map((x) => x.number)).toEqual([4]);
    // Même date : le plus récent numéro d'abord, comme le moteur.
    expect(upsertTopic([topic(1, "2026-12-01T00:00:00Z")], topic(2, "2026-12-01T00:00:00Z")).map((x) => x.number)).toEqual([2, 1]);
  });
});

describe("cloche : annonces des sous-équipes et des discussions", () => {
  it("les rappels des sous-équipes sont annoncés avec le nom de la sous-équipe", () => {
    const teams = [team("labo", {
      reminders: [rem("equipe", "2026-12-07")],
      subteams: [sub("redaction", { reminders: [rem("redac", "2026-12-08"), rem("loin", "2026-12-30"), rem("fait", "2026-12-07", true)] }), sub("figures", { parent: "Redaction", name: "Figures", reminders: [rem("fig", "2026-12-01")] })],
    })];
    expect(dueReminders(teams, "2026-12-07").map((x) => `${x.org}/${x.sub ?? "*"}/${x.label ?? "-"}:${x.reminder.id}:${x.state}`)).toEqual([
      "labo/*/-:equipe:today", "labo/redaction/Redaction:redac:tomorrow", "labo/figures/Redaction › Figures:fig:late",
    ]);
  });

  it("un rappel de sous-équipe fait par un collègue efface son annonce, sans toucher au même identifiant ailleurs", () => {
    const teams = [team("labo", { reminders: [rem("r1", "2026-12-07")], subteams: [sub("redaction", { reminders: [rem("r1", "2026-12-07", true)] })] })];
    expect(reminderStillOpen(teams, "labo", "r1")).toBe(true);
    expect(reminderStillOpen(teams, "labo", "r1", "redaction")).toBe(false);
    expect(reminderStillOpen(teams, "labo", "r1", "inconnue")).toBeUndefined();
    const n = (id: string, s: string | null): Notice => ({ id, kind: "reminder", title: id, detail: "", time: "", org: "labo", sub: s, reminderId: "r1" });
    const kept = freshNotices([n("equipe", null), n("redac", "redaction"), n("inconnue", "inconnue")], () => undefined, () => undefined, (org, id, s) => reminderStillOpen(teams, org, id, s));
    expect(kept.map((x) => x.id)).toEqual(["equipe", "inconnue"]);
  });

  it("une annonce de discussion disparaît dès que le sujet est lu jusqu'à cette activité", () => {
    const n = (id: string, number: number, updated: string, s: string | null = null): Notice => ({ id, kind: "topic", title: id, detail: "", time: updated, org: "labo", sub: s, topic: { number, updated } });
    const seen = {
      [topicKey("labo", null, 1)]: "2026-12-07T10:00:00Z",
      [topicKey("labo", "redaction", 2)]: "2026-12-07T09:00:00Z",
    };
    const isSeen = (org: string, s: string | null, number: number, updated: string) => { const v = seen[topicKey(org, s, number)]; return !!v && v >= updated; };
    const notices = [n("lu", 1, "2026-12-07T10:00:00Z"), n("plus-recent", 1, "2026-12-07T11:00:00Z"), n("autre-espace", 1, "2026-12-07T08:00:00Z", "redaction"), n("redac-lu", 2, "2026-12-07T08:00:00Z", "redaction")];
    expect(freshNotices(notices, () => undefined, () => undefined, () => undefined, isSeen).map((x) => x.id)).toEqual(["plus-recent", "autre-espace"]);
    // Sans information (anciens appels) : rien n'est retiré.
    expect(freshNotices(notices, () => undefined).length).toBe(4);
  });
});

import { translate } from "../i18n";
describe("traductions des sous-équipes et des discussions", () => {
  it("les textes de l'écran et les messages du moteur sont traduits en anglais et en allemand", () => {
    const keys = [
      "Toute l'équipe", "💬 Discussions de l'équipe", "💬 Discussions de la sous-équipe", "📌 Rappels de la sous-équipe", "+ Nouvelle discussion",
      "Lancer la discussion", "Clore la discussion", "Rouvrir la discussion", "Répondre", "Sous-équipe", "Aucune : toute l'équipe", "Lire",
    ];
    for (const k of keys) {
      expect(translate(k, "en"), `EN : ${k}`).not.toBe(k);
      expect(translate(k, "de"), `DE : ${k}`).not.toBe(k);
    }
    expect(translate("Titre trop long (200 caractères au plus).", "en")).toBe("Title too long (200 characters at most).");
    expect(translate("Sous-équipe « redaction » introuvable.", "de")).toBe("Unterteam „redaction“ nicht gefunden.");
    expect(translate("Le fichier des rappels de l'équipe (typhive-equipe-redaction/rappels.json) est abîmé : il n'a pas été modifié. Corrigez-le ou supprimez-le sur GitHub.", "en"))
      .toBe("The team's reminders file (typhive-equipe-redaction/rappels.json) is damaged: it was not changed. Fix it or delete it on GitHub.");
    expect(translate("Impossible d'ouvrir la discussion : le dépôt « labo/typhive-equipe » est introuvable ou vous n'y avez pas accès.", "en")).toContain("“labo/typhive-equipe”");
  });
});
