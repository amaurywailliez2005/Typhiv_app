// Commentaires qui vous visent (« // @momo : relis ce paragraphe ») : qui est visé, vos noms, annonce unique dans la
// cloche, rien d'annoncé pour les autres. Faux moteur : src/lib/fake-api.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type CommentItem } from "../api";
import { checkMentions, openMention, setMentionNames } from "../actions";
import { translate } from "../i18n";
import { getProject, useStore } from "../store";
import { buildDirectory } from "./directory";
import { installFakeApi, sleep } from "./fake-api";
import { MAX_SEEN_MENTIONS, MENTION_NAMES_PREF, isForMe, mentionKey, mentionsIn, myNames, newMentions, parseNames, rememberSeen } from "./mentions";

const dir = (names: string[]) => buildDirectory({ contacts: [], me: { accounts: [], nicknames: names }, logins: [], authors: [] });
const item = (raw: string, author: string | null, message: string, extra: Partial<CommentItem> = {}): CommentItem => ({
  file: "chap/intro.typ", line: 3, start: 10, end: 10 + raw.length, raw, author, message, block: false, ...extra,
});

describe("qui est visé par un commentaire", () => {
  it("la personne du début (« // @momo : … ») et celles citées dans le texte", () => {
    expect(mentionsIn(item("// @momo : relis", "momo", "relis"))).toEqual(["momo"]);
    expect(mentionsIn(item("// à voir avec @Lea et @jean-paul.", null, "à voir avec @Lea et @jean-paul."))).toEqual(["lea", "jean-paul"]);
    expect(mentionsIn(item("// @Momo : voir avec @momo", "Momo", "voir avec @momo"))).toEqual(["momo"]);
  });
  it("une adresse e-mail ou un texte sans @ ne vise personne", () => {
    expect(mentionsIn(item("// écrire à marie@exemple.fr", null, "écrire à marie@exemple.fr"))).toEqual([]);
    expect(mentionsIn(item("// TODO : vérifier", null, "TODO : vérifier"))).toEqual([]);
    expect(mentionsIn(item("// @ seul", null, "@ seul"))).toEqual([]);
  });
  it("vos noms : le réglage et vos identifiants GitHub, sans casse ni « @ » ni doublon", () => {
    expect(myNames({ [MENTION_NAMES_PREF]: ["Momo", "@maurice", 3] }, ["Maurice", "mw-42"])).toEqual(["momo", "maurice", "mw-42"]);
    expect(myNames({}, [])).toEqual([]);
    expect(myNames({ [MENTION_NAMES_PREF]: "momo" }, ["mw"])).toEqual(["mw"]); // réglage abîmé : ignoré
  });
  it("ce que l'utilisateur tape dans « Mes pseudos » : noms valides seulement", () => {
    expect(parseNames(" momo, @maurice ;  Zoé\nmomo  ")).toEqual(["momo", "maurice", "Zoé"]);
    expect(parseNames(", ; @ ! ")).toEqual([]);
  });
  it("le commentaire vous vise-t-il ?", () => {
    const names = dir(["momo"]);
    expect(isForMe(item("// @momo : relis", "momo", "relis"), names)).toBe(true);
    expect(isForMe(item("// @MOMO relis", "MOMO", "relis"), names)).toBe(true);
    expect(isForMe(item("// @momotte : relis", "momotte", "relis"), names)).toBe(false);
    expect(isForMe(item("// @marie : relis", "marie", "relis"), names)).toBe(false);
    expect(isForMe(item("// @momo : relis", "momo", "relis"), dir([]))).toBe(false);
  });
});

describe("annoncer une seule fois", () => {
  const root = "C:/projets/these";
  it("un commentaire annoncé ne l'est plus, même s'il change de ligne ; modifié : nouvelle annonce", () => {
    const a = item("// @momo : relis", "momo", "relis");
    const seen = new Set([mentionKey(root, a)]);
    expect(newMentions(root, [{ ...a, line: 40, start: 900 }], dir(["momo"]), seen)).toEqual([]);
    expect(newMentions("c:\\projets\\THESE", [a], dir(["momo"]), seen)).toEqual([]); // même projet écrit autrement (Windows)
    expect(newMentions(root, [{ ...a, raw: "// @momo : relis vite" }], dir(["momo"]), seen)).toHaveLength(1);
    expect(newMentions(root, [{ ...a, file: "autre.typ" }], dir(["momo"]), seen)).toHaveLength(1);
  });
  it("deux fois le même commentaire dans un fichier : une seule annonce", () => {
    const a = item("// @momo : relis", "momo", "relis");
    expect(newMentions(root, [a, { ...a, line: 9 }], dir(["momo"]), new Set())).toHaveLength(1);
  });
  it("la liste « déjà annoncé » ne grossit pas sans fin et garde les plus récents", () => {
    const old = Array.from({ length: MAX_SEEN_MENTIONS }, (_, i) => `k${i}`);
    const out = rememberSeen(old, ["nouveau", "k5"]);
    expect(out).toHaveLength(MAX_SEEN_MENTIONS);
    expect(out.slice(-2)).toEqual(["nouveau", "k5"]);
    expect(out).not.toContain("k0");
  });
});

const initialSettings = useStore.getState().settings;
const user = { login: "mw-42", id: 7, name: "Maurice", avatar_url: "", noreply_email: "7+mw-42@users.noreply.github.com" };

describe("dans la cloche", () => {
  beforeEach(() => {
    installFakeApi({ "main.typ": "= Thèse\n" });
    useStore.setState({ panes: [], projects: {}, toasts: [], notices: [], user, accounts: [user], settings: { ...initialSettings, prefs: { [MENTION_NAMES_PREF]: ["momo"] } } });
  });
  afterEach(async () => {
    await sleep(20);
    vi.restoreAllMocks();
    useStore.setState({ panes: [], projects: {}, toasts: [], notices: [], user: null, accounts: [], settings: initialSettings });
  });

  it("un commentaire qui vous vise arrive : une annonce, avec le fichier, la ligne et le texte ; pas deux fois", async () => {
    const root = "C:/p/cloche-1";
    vi.mocked(api.scanComments).mockResolvedValue([
      item("// @momo : relis ce paragraphe", "momo", "relis ce paragraphe", { line: 12 }),
      item("// @marie : à reformuler", "marie", "à reformuler"),
      item("// voir avec @mw-42 pour la figure", null, "voir avec @mw-42 pour la figure", { file: "main.typ", line: 2 }),
      item("// TODO : vérifier", null, "TODO : vérifier"),
    ] as never);
    expect(await checkMentions(root)).toBe(2);
    const n = useStore.getState().notices;
    expect(n.map((x) => [x.kind, x.title, x.path, x.line])).toEqual([
      ["mention", "💬 Un commentaire vous vise dans « main.typ »", "main.typ", 2],
      ["mention", "💬 Un commentaire vous vise dans « intro.typ »", "chap/intro.typ", 12],
    ]);
    expect(n[1]!.detail).toBe("relis ce paragraphe\nProjet « cloche-1 », ligne 12");
    expect(useStore.getState().toasts.map((x) => x.text)).toEqual(n.map((x) => x.title).reverse());
    expect(await checkMentions(root)).toBe(0);
    expect(useStore.getState().notices).toHaveLength(2);
  });

  it("beaucoup d'un coup : une seule annonce qui résume", async () => {
    const root = "C:/p/cloche-2";
    vi.mocked(api.scanComments).mockResolvedValue(Array.from({ length: 5 }, (_, i) => item(`// @momo : point ${i}`, "momo", `point ${i}`, { line: i + 1 })) as never);
    expect(await checkMentions(root)).toBe(5);
    const n = useStore.getState().notices;
    expect(n).toHaveLength(1);
    expect(n[0]!.title).toBe("💬 Vous êtes cité 5 fois dans « cloche-2 »");
    expect(n[0]!.path).toBeUndefined();
    expect(n[0]!.detail.split("\n")).toHaveLength(3);
  });

  it("vérification silencieuse (à la demande) : dans la cloche, sans message qui surgit", async () => {
    vi.mocked(api.scanComments).mockResolvedValue([item("// @momo : relis", "momo", "relis")] as never);
    expect(await checkMentions("C:/p/cloche-3", false)).toBe(1);
    expect(useStore.getState().notices).toHaveLength(1);
    expect(useStore.getState().toasts).toEqual([]);
  });

  it("personne à prévenir (aucun nom, ni compte GitHub) : rien n'est lu", async () => {
    useStore.setState({ user: null, accounts: [], settings: { ...initialSettings, prefs: {} } });
    expect(await checkMentions("C:/p/cloche-4")).toBe(0);
    expect(api.scanComments).not.toHaveBeenCalled();
  });

  it("projet illisible : aucune annonce, aucune erreur affichée", async () => {
    vi.mocked(api.scanComments).mockRejectedValue(new Error("disque") as never);
    expect(await checkMentions("C:/p/cloche-5")).toBe(0);
    expect(useStore.getState().toasts).toEqual([]);
  });

  it("« Mes pseudos » : enregistré dans les réglages, utilisé tout de suite", async () => {
    await setMentionNames(["zoe"]);
    expect(useStore.getState().settings.prefs[MENTION_NAMES_PREF]).toEqual(["zoe"]);
    vi.mocked(api.scanComments).mockResolvedValue([item("// @momo : relis", "momo", "relis"), item("// @zoe : relis", "zoe", "relis", { file: "b.typ" })] as never);
    expect(await checkMentions("C:/p/cloche-6")).toBe(1);
    expect(useStore.getState().notices[0]!.path).toBe("b.typ");
  });

  it("« Voir » ouvre le projet puis le fichier du commentaire", async () => {
    await openMention("C:/p/these", "main.typ", 1);
    expect(useStore.getState().panes).toEqual(["C:/p/these"]);
    expect(getProject("C:/p/these")!.active).toBe("main.typ");
  });

  it("textes traduits en anglais et en allemand", () => {
    for (const k of ["Pour moi", "Mes pseudos…", "🔔 Typhive vous prévient quand un commentaire vous vise :", "💬 Un commentaire vous vise dans « {file} »", "💬 Vous êtes cité {n} fois dans « {project} »", "Projet « {name} », ligne {line}"]) {
      expect(translate(k, "en"), `EN : ${k}`).not.toBe(k);
      expect(translate(k, "de"), `DE : ${k}`).not.toBe(k);
    }
  });
});
