// Modèles partagés d'une équipe ou d'une sous-équipe, et barre de gauche (couleurs et noms). Faux moteur :
// src/lib/fake-api.ts ; les échanges avec GitHub sont testés dans crates/typhive-core/tests/team_templates.rs.
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type TemplateInfo } from "../api";
import { copyTeamTemplate, loadTeamTemplates, removeTeamTemplate, saveTeamTemplate, templatesKey } from "../actions";
import { RAIL } from "../components/Rail";
import { ActivityBar, orderedPanels } from "../components/Shell";
import { mayChange, TeamTemplates } from "../components/TeamTemplates";
import { ICONS } from "../components/ui";
import { useStore } from "../store";
import { answerModal, installFakeApi, sleep } from "./fake-api";

const initial = useStore.getState().settings;
const tpl = (name: string, author: string | null = "lea"): TemplateInfo => ({ id: `team:labo/typhive-equipe:${name}`, name, description: "", source: "labo", preview: null, author });
const shown = (sub: string | null = null) => (useStore.getState().teamTemplates[templatesKey("labo", sub)] ?? []).map((x) => x.name);
const toasts = () => useStore.getState().toasts.map((x) => x.text).join("\n");
const me = { login: "Moi", id: 1, name: "Moi", avatar_url: "", noreply_email: "" };

// Rendu « serveur » : React lit l'état de départ du store, on y met donc l'état du moment.
const init = useStore.getInitialState() as unknown as Record<string, unknown>;
function html<P extends object>(c: ComponentType<P>, props: P) {
  const now = useStore.getState() as unknown as Record<string, unknown>;
  const saved = { ...init };
  Object.assign(init, now);
  try { return renderToStaticMarkup(createElement(c, props)); } finally { Object.assign(init, saved); }
}

beforeEach(() => {
  installFakeApi({ "main.typ": "x" });
  useStore.setState({ panes: [], projects: {}, modal: null, toasts: [], notices: [], online: true, user: me, teamTemplates: {}, readOnly: {}, settings: { ...initial, prefs: {} } });
});
afterEach(async () => { await sleep(10); vi.restoreAllMocks(); useStore.setState({ panes: [], modal: null, toasts: [], user: null, teamTemplates: {}, settings: initial }); });

describe("modèles d'une équipe", () => {
  it("la copie de l'ordinateur s'affiche tout de suite, puis la liste de GitHub", async () => {
    let arrive!: (l: TemplateInfo[]) => void;
    vi.mocked(api.teamTemplates).mockImplementation((_o, _s, refresh) => (refresh ? new Promise((r) => { arrive = r; }) : Promise.resolve([tpl("ancien")])));
    const run = loadTeamTemplates("labo", null);
    await sleep(5);
    expect(shown()).toEqual(["ancien"]);
    arrive([tpl("ancien"), tpl("nouveau")]);
    expect(await run).toBeNull();
    expect(shown()).toEqual(["ancien", "nouveau"]);
  });
  it("hors ligne ou GitHub en panne : ceux de l'ordinateur restent là", async () => {
    vi.mocked(api.teamTemplates).mockImplementation(async (_o, _s, refresh) => { if (refresh) throw new Error("panne"); return [tpl("ancien")]; });
    expect(await loadTeamTemplates("labo", null)).toContain("panne");
    expect(shown()).toEqual(["ancien"]);
    useStore.setState({ online: false, teamTemplates: {} });
    vi.mocked(api.teamTemplates).mockClear();
    expect(await loadTeamTemplates("labo", "redaction")).toBeNull();
    expect(vi.mocked(api.teamTemplates).mock.calls).toEqual([["labo", "redaction", false]]);
    expect(await saveTeamTemplate("labo", null, null, { name: "A", description: "", source: "mine:a" })).toBe(false);
    expect(api.teamTemplateSave).not.toHaveBeenCalled();
  });
  it("ajouter dans une sous-équipe ne change pas la liste de l'équipe", async () => {
    useStore.setState({ teamTemplates: { [templatesKey("labo", null)]: [tpl("commun")] } });
    vi.mocked(api.teamTemplateSave).mockResolvedValue([tpl("interne", "Moi")]);
    expect(await saveTeamTemplate("labo", "redaction", null, { name: " Interne ", description: " d ", source: "C:/Projets/x" })).toBe(true);
    expect(vi.mocked(api.teamTemplateSave).mock.calls).toEqual([["labo", "redaction", null, "Interne", "d", "C:/Projets/x"]]);
    expect([shown(), shown("redaction")]).toEqual([["commun"], ["interne"]]);
  });
  it("refusé par GitHub : le message est montré, rien n'est annoncé comme fait", async () => {
    vi.mocked(api.teamTemplateSave).mockRejectedValue("Seuls la personne…");
    expect(await saveTeamTemplate("labo", null, "x", { name: "A", description: "", source: null })).toBe(false);
    expect(toasts()).toBe("Seuls la personne…");
  });
  it("supprimer : une question d'abord, et « Annuler » ne fait rien", async () => {
    vi.mocked(api.teamTemplateRemove).mockResolvedValue([]);
    useStore.setState({ teamTemplates: { [templatesKey("labo", null)]: [tpl("lettre")] } });
    let run = removeTeamTemplate("labo", null, tpl("lettre")); await answerModal(false); await run;
    expect(api.teamTemplateRemove).not.toHaveBeenCalled();
    expect(shown()).toEqual(["lettre"]);
    run = removeTeamTemplate("labo", null, tpl("lettre")); await answerModal(true); await run;
    expect(shown()).toEqual([]);
  });
  it("copier : le modèle de l'équipe n'est pas touché", async () => {
    vi.mocked(api.teamTemplateCopy).mockResolvedValue("mine:lettre");
    await copyTeamTemplate(tpl("lettre"));
    expect(toasts()).toContain("Mes modèles");
    expect(api.teamTemplateSave).not.toHaveBeenCalled();
  });
  it("« Modifier » et « Supprimer » : seulement pour son auteur et les administrateurs", () => {
    expect([mayChange(tpl("a", "moi"), "Moi", false), mayChange(tpl("a"), "Moi", false), mayChange(tpl("a"), "Moi", true), mayChange(tpl("a", null), undefined, false)]).toEqual([true, false, true, false]);
    useStore.setState({ teamTemplates: { [templatesKey("labo", null)]: [tpl("lettre")] } });
    const card = (owner: boolean) => html(TeamTemplates, { org: "labo", sub: null, owner });
    expect(card(false)).toContain("Utiliser");
    expect(card(false)).not.toContain("Supprimer");
    expect(card(true)).toContain("Supprimer");
    expect(html(TeamTemplates, { org: "labo", sub: "redaction", owner: false })).toContain("Modèles de la sous-équipe");
  });
});

describe("barre de gauche", () => {
  const bar = () => html(ActivityBar, {});
  it("chaque panneau a un nom, une couleur et un dessin ; deux voisins n'ont pas la même couleur", () => {
    const keys = ["home", ...orderedPanels({}).map(([k]) => k)] as (keyof typeof RAIL)[];
    for (const k of keys) { expect(RAIL[k]?.name, k).toBeTruthy(); expect(ICONS[k as keyof typeof ICONS], k).toMatch(/^M/); }
    keys.slice(1).forEach((k, i) => expect(RAIL[k].color, k).not.toBe(RAIL[keys[i]!].color));
  });
  it("les noms sont écrits sous les icônes, et se cachent dans les réglages", () => {
    useStore.setState({ panes: ["C:/p"], panel: "files", sidebarOpen: true });
    expect(bar()).toMatch(/has-names/);
    expect(bar()).toMatch(/rail-name[^>]*>Versions</);
    expect(bar()).toMatch(/rail-btn is-active[^>]*/);
    useStore.setState({ settings: { ...initial, prefs: { barNames: false } } });
    expect(bar()).not.toMatch(/has-names/);
    expect(bar()).toContain('aria-label="Versions"'); // le nom reste pour les lecteurs d'écran
  });
});
