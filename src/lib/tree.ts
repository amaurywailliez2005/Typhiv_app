import type { Entry } from "../api";

export interface TreeNode { entry: Entry; name: string; depth: number; children: TreeNode[] }

/** Transforme la liste à plat renvoyée par Rust en arbre : dossiers d'abord, puis ordre alphabétique. */
export function buildTree(entries: Entry[]): TreeNode[] {
  const byPath = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));
  for (const entry of sorted) {
    const parts = entry.path.split("/");
    const node: TreeNode = { entry, name: parts[parts.length - 1], depth: parts.length - 1, children: [] };
    byPath.set(entry.path, node);
    const parent = parts.length > 1 ? byPath.get(parts.slice(0, -1).join("/")) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  const order = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => Number(b.entry.is_dir) - Number(a.entry.is_dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    nodes.forEach((n) => order(n.children));
  };
  order(roots);
  return roots;
}

/** Aplatit l'arbre en tenant compte des dossiers repliés. */
export function flatten(nodes: TreeNode[], collapsed: Set<string>): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (list: TreeNode[]) => {
    for (const n of list) {
      out.push(n);
      if (n.entry.is_dir && !collapsed.has(n.entry.path)) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

export const dirname = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
export const basename = (p: string) => p.slice(p.lastIndexOf("/") + 1);
export const isTypst = (p: string) => p.toLowerCase().endsWith(".typ");
