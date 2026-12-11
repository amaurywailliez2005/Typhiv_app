// Espace « Équipe » : petites règles sans effet de bord (dates des rappels, nom d'un projet sur GitHub…), testées seules.
import type { Reminder, Team } from "../api";
import { isInvolved } from "./team-tree";

/** Date du jour « AAAA-MM-JJ », à l'heure de l'ordinateur (pas en UTC : un rappel « pour aujourd'hui » suit l'horloge de l'utilisateur). */
export function todayIso(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Ajoute des jours à une date « AAAA-MM-JJ ». */
export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return todayIso(new Date(y!, m! - 1, d! + days));
}

export type DueState = "late" | "today" | "tomorrow" | "later" | "none";

/** Où en est l'échéance d'un rappel par rapport à aujourd'hui. */
export function dueState(due: string | null | undefined, today: string): DueState {
  if (!due) return "none";
  if (due < today) return "late";
  if (due === today) return "today";
  if (due === addDays(today, 1)) return "tomorrow";
  return "later";
}

export interface DueReminder { org: string; sub: string | null; label: string | null; reminder: Reminder; state: DueState }

/** Rappels à annoncer dans la cloche : pas encore faits, en retard, pour aujourd'hui ou pour demain, de toutes les équipes et sous-équipes. */
export function dueReminders(teams: Team[], today: string): DueReminder[] {
  const out: DueReminder[] = [];
  const scan = (org: string, sub: string | null, label: string | null, list: Reminder[]) => {
    for (const r of list) {
      if (r.done_by) continue;
      const state = dueState(r.due, today);
      if (state === "late" || state === "today" || state === "tomorrow") out.push({ org, sub, label, reminder: r, state });
    }
  };
  for (const t of teams) {
    scan(t.login, null, null, t.reminders);
    for (const s of (t.subteams ?? []).filter(isInvolved)) scan(t.login, s.slug, s.parent ? `${s.parent} › ${s.name}` : s.name, s.reminders ?? []);
  }
  return out;
}

/** Le rappel existe-t-il encore, non fait ? (`undefined` = on ne sait pas : équipe ou sous-équipe pas encore lue) */
export function reminderStillOpen(teams: Team[] | null, org: string, id: string, sub: string | null = null): boolean | undefined {
  if (!teams) return undefined;
  const t = teams.find((x) => x.login.toLowerCase() === org.toLowerCase());
  if (!t) return undefined;
  const list = sub ? t.subteams?.find((x) => x.slug === sub)?.reminders : t.reminders;
  if (!list) return undefined;
  const r = list.find((x) => x.id === id);
  return !!r && !r.done_by;
}

/**
 * Nom de dépôt GitHub tiré du nom d'un projet : GitHub n'accepte que lettres sans accent, chiffres, « - », « _ » et « . ».
 * « Mémoire de fin d'études » → « Memoire-de-fin-d-etudes ».
 */
export function repoNameFrom(name: string): string {
  const s = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[œŒ]/g, (c) => (c === "œ" ? "oe" : "OE"))
    .replace(/[æÆ]/g, (c) => (c === "æ" ? "ae" : "AE"))
    .replace(/ß/g, "ss")
    .replace(/[øØłŁđĐ]/g, (c) => ({ ø: "o", Ø: "O", ł: "l", Ł: "L", đ: "d", Đ: "D" })[c] ?? "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 100)
    .replace(/[-.]+$/g, "");
  return s || "projet";
}

/** Date d'une échéance pour l'affichage, dans la langue de l'interface (« ven. 12 déc. »). */
export function shortDate(iso: string, locale: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
}
