import type { PackageFetch } from "../api";

export type PackageSummary =
  | { kind: "none" }
  | { kind: "already"; total: number }
  | { kind: "done"; total: number; fresh: number; failed: PackageFetch[] };

/** Résume le résultat d'un téléchargement de paquets pour un message clair. */
export function summarizePackages(rep: PackageFetch[]): PackageSummary {
  if (rep.length === 0) return { kind: "none" };
  const failed = rep.filter((r) => !r.ok);
  const ok = rep.filter((r) => r.ok);
  if (failed.length === 0 && ok.every((r) => r.cached)) return { kind: "already", total: ok.length };
  return { kind: "done", total: ok.length, fresh: ok.filter((r) => !r.cached).length, failed };
}
