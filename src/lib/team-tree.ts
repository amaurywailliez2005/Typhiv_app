// Organigramme d'une organisation GitHub : équipes et sous-équipes rangées en arbre, avec ce que la personne connectée
// peut ouvrir ou non. Petites règles sans effet de bord, testées seules (team-tree.test.ts).
import type { SubTeam, Team } from "../api";

/** Peut-on entrer dans cette équipe ? (sinon GitHub n'en montre que le nom) */
export const canEnter = (s: SubTeam) => s.access !== "none";
/** L'équipe concerne-t-elle la personne (membre, directement ou par une sous-équipe) ? Ses rappels et messages sont annoncés. */
export const isInvolved = (s: SubTeam) => (s.access ?? "member") === "member" || s.access === "inherited";

export interface TreeNode { team: SubTeam; children: TreeNode[]; depth: number }

const byName = (a: SubTeam, b: SubTeam) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });

/** Arbre des équipes. Une équipe dont on ne voit pas la contenante est au premier niveau ; aucune ne disparaît. */
export function buildTeamTree(list: SubTeam[]): TreeNode[] {
  const known = new Set(list.map((s) => s.slug));
  const placed = new Set<string>();
  const parentOf = (s: SubTeam) => (s.parent_slug && s.parent_slug !== s.slug && known.has(s.parent_slug) ? s.parent_slug : null);
  const grow = (parent: string | null, depth: number): TreeNode[] =>
    list.filter((s) => parentOf(s) === parent && !placed.has(s.slug)).sort(byName).map((team) => {
      placed.add(team.slug);
      return { team, depth, children: grow(team.slug, depth + 1) };
    });
  const tree = grow(null, 0);
  // Données incohérentes (deux équipes qui se contiennent l'une l'autre) : elles sont montrées quand même, à plat.
  for (const s of list) if (!placed.has(s.slug)) { placed.add(s.slug); tree.push({ team: s, depth: 0, children: [] }); }
  return tree;
}

const simple = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export interface TreeFilter { text: string; mine: boolean }

/** Garde les équipes cherchées, et celles qui les contiennent (pour garder le chemin visible). */
export function filterTree(tree: TreeNode[], f: TreeFilter): TreeNode[] {
  const q = simple(f.text.trim());
  if (!q && !f.mine) return tree;
  return tree.flatMap((n) => {
    const children = filterTree(n.children, f);
    const hit = (!q || simple(`${n.team.name} ${n.team.description ?? ""}`).includes(q)) && (!f.mine || isInvolved(n.team));
    return hit || children.length ? [{ ...n, children }] : [];
  });
}

/** Chemin d'une équipe, de la plus grande à elle-même (« Rédaction », « Chapitre 2 », « Figures »). */
export function pathTo(list: SubTeam[], slug: string): SubTeam[] {
  const out: SubTeam[] = [];
  let cur = list.find((s) => s.slug === slug);
  while (cur && !out.includes(cur)) {
    out.unshift(cur);
    const up: string | null = cur.parent_slug;
    cur = up ? list.find((s) => s.slug === up) : undefined;
  }
  return out;
}

/** Équipes contenues directement dans celle-ci (`null` : premier niveau de l'organisation). */
export const childrenOf = (tree: TreeNode[], slug: string | null): SubTeam[] => {
  if (slug === null) return tree.map((n) => n.team);
  for (const n of tree) {
    if (n.team.slug === slug) return n.children.map((c) => c.team);
    const deep = childrenOf(n.children, slug);
    if (deep.length) return deep;
  }
  return [];
};

/**
 * Où peut-on placer une sous-équipe ? Partout, sauf en elle-même, dans ce qu'elle contient, et dans une sous-équipe
 * secrète (règle de GitHub). `slug` = `null` : une nouvelle.
 */
export const possibleParents = (tree: TreeNode[], slug: string | null): TreeNode[] =>
  tree.flatMap((n) => (n.team.slug === slug ? [] : [...(n.team.secret ? [] : [n]), ...possibleParents(n.children, slug)]));

/** Initiales d'une équipe pour sa pastille : « Comité de lecture » → « CL », « Rédaction » → « Ré ». */
export function teamInitials(name: string): string {
  const words = name.split(/[\s_\-–—/.]+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const big = words.filter((w) => w.length > 2 || /^[\p{Lu}\p{N}]/u.test(w));
  const use = big.length >= 2 ? big : words;
  if (!use.length) return "?";
  if (use.length === 1) { const c = [...use[0]!]; return c[0]!.toUpperCase() + (c[1] ?? ""); }
  return ([...use[0]!][0]! + [...use[1]!][0]!).toUpperCase();
}

/** Nombre de couleurs de pastille (voir --team-0… dans index.css). */
export const TEAM_COLORS = 8;
/** Couleur d'une équipe : toujours la même pour un même identifiant. */
export function teamColor(slug: string): number {
  let h = 0;
  for (const c of slug) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return h % TEAM_COLORS;
}

/** Organisation et équipe à montrer : le dernier choix s'il existe encore, sinon la première organisation entière. */
export function resolveSelection(teams: Team[], want: { org: string | null; sub: string | null }): { team: Team; sub: SubTeam | null } | null {
  const team = teams.find((t) => t.login.toLowerCase() === want.org?.toLowerCase()) ?? teams[0];
  if (!team) return null;
  const same = want.org?.toLowerCase() === team.login.toLowerCase();
  return { team, sub: (same && want.sub && team.subteams?.find((s) => s.slug === want.sub)) || null };
}
