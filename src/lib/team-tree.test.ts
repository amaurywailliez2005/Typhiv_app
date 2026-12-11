import { describe, expect, it } from "vitest";
import type { SubTeam, Team, TeamAccess } from "../api";
import { buildTeamTree, canEnter, childrenOf, filterTree, isInvolved, pathTo, resolveSelection, TEAM_COLORS, teamColor, teamInitials, type TreeNode } from "./team-tree";

const sub = (slug: string, parent: string | null = null, access: TeamAccess = "member", name = slug): SubTeam => ({
  slug, name, description: null, parent, parent_slug: parent, access, secret: false, html_url: null, repos: [], reminders: [], reminders_error: null, topics: [], topics_error: null,
});
const team = (login: string, subteams: SubTeam[]): Team => ({ login, avatar_url: "", repos: [], reminders: [], reminders_error: null, topics: [], topics_error: null, subteams, all_subteams: true, owner: false, everyone_sees_all: null });
/** « a(b c(d)) » : l'arbre en une ligne. */
const show = (nodes: TreeNode[]): string => nodes.map((n) => n.team.slug + (n.children.length ? `(${show(n.children)})` : "")).join(" ");

describe("organigramme", () => {
  it("range chaque sous-équipe sous celle qui la contient, sans en perdre", () => {
    expect(show(buildTeamTree([sub("a"), sub("c", "a"), sub("d", "c"), sub("b", "a"), sub("z")]))).toBe("a(b c(d)) z"); // rangées par ordre alphabétique
  });
  it("parent inconnu ou invisible : la sous-équipe reste affichée, à la racine", () => {
    expect(show(buildTeamTree([sub("a", "secret-invisible"), sub("b")]))).toBe("a b");
  });
  it("données incohérentes (boucle, parent d'elle-même) : rien ne disparaît et rien ne tourne sans fin", () => {
    const all = buildTeamTree([sub("a", "b"), sub("b", "a"), sub("c", "c"), sub("d")]);
    expect((show(all).match(/[a-d]/g) ?? []).sort()).toEqual(["a", "b", "c", "d"]);
  });
  it("chemin depuis la racine et sous-équipes contenues", () => {
    const list = [sub("a"), sub("b", "a"), sub("c", "b")];
    expect(pathTo(list, "c").map((s) => s.slug)).toEqual(["a", "b", "c"]);
    expect(pathTo([sub("a", "b"), sub("b", "a")], "a").length).toBeLessThanOrEqual(2);
    const tree = buildTeamTree(list);
    expect(childrenOf(tree, null).map((s) => s.slug)).toEqual(["a"]);
    expect(childrenOf(tree, "b").map((s) => s.slug)).toEqual(["c"]);
    expect(childrenOf(tree, "inconnue")).toEqual([]);
  });
});

describe("filtres", () => {
  const tree = buildTeamTree([sub("redaction", null, "none", "Rédaction"), sub("relecture", "redaction", "member", "Relecture"), sub("compta", null, "none", "Comptabilité"), sub("labo", null, "owner", "Labo")]);
  it("la recherche ignore les accents et garde le chemin jusqu'au résultat", () => {
    expect(show(filterTree(tree, { text: "REDACTION", mine: false }))).toContain("redaction");
    expect(show(filterTree(tree, { text: "relec", mine: false }))).toBe("redaction(relecture)");
    expect(show(filterTree(tree, { text: "xyz", mine: false }))).toBe("");
  });
  it("« Les miennes » garde mes sous-équipes et celles qui les contiennent", () => {
    expect(show(filterTree(tree, { text: "", mine: true }))).toBe("redaction(relecture)");
  });
  it("sans filtre, tout est là", () => {
    expect(show(filterTree(tree, { text: " ", mine: false }))).toBe(show(tree));
  });
});

describe("droits et choix affiché", () => {
  it("qui peut entrer, qui est concerné", () => {
    expect((["member", "inherited", "owner", "none"] as const).map((a) => [canEnter(sub("x", null, a)), isInvolved(sub("x", null, a))]))
      .toEqual([[true, true], [true, true], [true, false], [false, false]]);
  });
  it("deux organisations : même nom de sous-équipe dans les deux, sans confusion", () => {
    const teams = [team("Labo", [sub("bureau", null, "none")]), team("Asso", [sub("bureau")])];
    expect(resolveSelection(teams, { org: "asso", sub: "bureau" })).toMatchObject({ team: { login: "Asso" }, sub: { access: "member" } });
    expect(resolveSelection(teams, { org: "Labo", sub: "bureau" })).toMatchObject({ team: { login: "Labo" }, sub: { access: "none" } });
  });
  it("choix disparu : on retombe sur l'équipe, puis sur la première", () => {
    const teams = [team("Labo", [sub("a")]), team("Asso", [])];
    expect(resolveSelection(teams, { org: "Asso", sub: "partie" })).toMatchObject({ team: { login: "Asso" }, sub: null });
    expect(resolveSelection(teams, { org: "quittee", sub: "a" })).toMatchObject({ team: { login: "Labo" } });
    expect(resolveSelection([], { org: null, sub: null })).toBeNull();
  });
  it("initiales et couleur stables", () => {
    expect(teamInitials("Comité de relecture")).toHaveLength(2);
    expect(teamInitials("Figures")).toBe("Fi");
    expect(teamInitials("")).toEqual(expect.any(String));
    for (const s of ["a", "redaction", "équipe-42", ""]) {
      expect(teamColor(s)).toBe(teamColor(s));
      expect(teamColor(s)).toBeGreaterThanOrEqual(0);
      expect(teamColor(s)).toBeLessThan(TEAM_COLORS);
    }
  });
});
