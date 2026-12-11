// Commentaires qui vous visent (« // @momo : relis ce paragraphe ») : annoncés dans la cloche dès qu'ils arrivent
// (projet ouvert, versions des collègues récupérées, vérification régulière). Tout reste sur cet ordinateur : on ne
// regarde pas qui ouvre quel fichier, et personne n'est prévenu que vous avez lu.
// (Partie de src/actions.ts : les composants importent toujours depuis « ../actions ».)
import { api, type CommentItem } from "../api";
import { t } from "../i18n";
import { buildDirectory, type Directory } from "../lib/directory";
import { contactsOf } from "../lib/people";
import { MENTION_NAMES_PREF, mentionKey, myNames, newMentions, rememberSeen } from "../lib/mentions";
import { getProject, toast, useStore, type Notice } from "../store";
import { setPref } from "./base";
import { followJump } from "./compile";
import { openProjectAt } from "./projects";

const SEEN_KEY = "typhive-seen-mentions";

function loadSeen(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

/** En mémoire aussi : si le stockage de l'ordinateur est indisponible, on n'annonce pas deux fois pendant la séance. */
let seenCache: string[] | null = null;
const seenList = () => (seenCache ??= loadSeen());

function saveSeen(list: string[]) {
  seenCache = list;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(list)); } catch { /* stockage indisponible */ }
}

/** Vos noms pour les mentions : ceux du réglage et vos identifiants GitHub. */
export function currentMentionNames(): string[] {
  const s = useStore.getState();
  const logins = [...s.accounts.map((a) => a.login), ...(s.user ? [s.user.login] : [])];
  return myNames(s.settings.prefs, logins);
}

/**
 * Les personnes que l'on peut citer avec « @ » : vous, votre carnet d'adresses, les membres de vos équipes, et les
 * auteurs des versions du projet. Tout vient de ce que Typhive connaît déjà : rien n'est demandé à GitHub.
 */
export function directoryOf(root: string | null): Directory {
  const s = useStore.getState();
  const accounts = [...(s.user ? [s.user] : []), ...s.accounts];
  return buildDirectory({
    contacts: contactsOf(s.settings.prefs),
    me: { accounts, nicknames: myNames(s.settings.prefs, []) },
    logins: Object.values(s.teamPeople).flatMap((p) => p.everyone.map((x) => x.login)),
    authors: (root ? getProject(root)?.log ?? [] : []).map((c) => ({ name: c.author, email: c.email })),
  });
}

/** Enregistre vos autres noms (« momo »…). */
export async function setMentionNames(names: string[]) {
  await setPref(MENTION_NAMES_PREF, names);
}

function pushNotice(n: Notice, announce: boolean) {
  const cur = useStore.getState().notices;
  if (cur.some((x) => x.id === n.id)) return;
  useStore.setState({ notices: [n, ...cur].slice(0, 50) });
  if (announce) toast("info", n.title, { label: "Voir", run: () => useStore.setState({ noticesOpen: true }) });
}

const running = new Set<string>();

/**
 * Cherche dans les fichiers du projet (tels qu'enregistrés sur le disque) les commentaires qui vous visent et pas encore
 * annoncés, et les met dans la cloche. Renvoie le nombre de nouveaux.
 */
export async function checkMentions(root: string, announce = true): Promise<number> {
  const dir = directoryOf(root);
  if (!dir.people.some((p) => p.me) || running.has(root)) return 0;
  running.add(root);
  try {
    let items: CommentItem[];
    try { items = await api.scanComments(root); } catch { return 0; }
    if (!Array.isArray(items)) return 0;
    const fresh = newMentions(root, items, dir, new Set(seenList()));
    if (!fresh.length) return 0;
    saveSeen(rememberSeen(seenList(), fresh.map((c) => mentionKey(root, c))));
    const project = getProject(root)?.name ?? root.split(/[\\/]/).filter(Boolean).pop() ?? root;
    const now = new Date().toISOString();
    if (fresh.length > 3) {
      pushNotice({
        id: `mention:${root}:${now}`, kind: "mention", root, time: now,
        title: t("💬 Vous êtes cité {n} fois dans « {project} »", { n: fresh.length, project }),
        detail: fresh.slice(0, 3).map((c) => `• ${c.file}:${c.line} — ${c.message}`).join("\n"),
      }, announce);
    } else {
      for (const c of fresh) {
        pushNotice({
          id: `mention:${mentionKey(root, c)}`, kind: "mention", root, path: c.file, line: c.line, time: now,
          title: t("💬 Un commentaire vous vise dans « {file} »", { file: c.file.split("/").pop() ?? c.file }),
          detail: `${c.message || c.raw}\n${t("Projet « {name} », ligne {line}", { name: project, line: c.line })}`,
        }, announce);
      }
    }
    return fresh.length;
  } finally {
    running.delete(root);
  }
}

/** « Voir » depuis la cloche : ouvre le projet, puis le commentaire (ou la liste « Pour moi » s'il y en a plusieurs). */
export async function openMention(root: string, path?: string, line?: number) {
  await openProjectAt(root);
  if (!getProject(root)) return;
  if (path) await followJump(root, { kind: "file", file: path, line: line ?? 1, column: 1, url: null, page: 0, x: 0, y: 0 });
  else useStore.setState({ panel: "comments", sidebarOpen: true });
}
