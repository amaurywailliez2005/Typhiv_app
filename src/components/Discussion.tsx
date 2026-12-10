// Fenêtre d'une discussion d'équipe : le message de départ, les réponses, et la zone pour répondre.
// Les réponses déjà lues restent consultables hors ligne (copie gardée sur l'ordinateur).
import { useEffect, useMemo, useState } from "react";
import type { Message } from "../api";
import { errMsg } from "../api";
import { markTopicSeen, openExternal, replyTopic, setTopicOpen, topicMessages } from "../actions";
import { t } from "../i18n";
import { spaceRepo, subLabel } from "../lib/discussions";
import { applyTopics, pendingReplies } from "../lib/outbox";
import { personName } from "../lib/people";
import { useStore } from "../store";
import { Dialog, closeModal } from "./Dialog";
import { PendingBadge } from "./TeamSection";
import { Btn, timeAgo } from "./ui";

export function DiscussionModal({ org, sub, number }: { org: string; sub: string | null; number: number }) {
  const teams = useStore((s) => s.teams);
  const online = useStore((s) => s.online);
  const prefs = useStore((s) => s.settings.prefs);
  const team = teams?.teams.find((x) => x.login.toLowerCase() === org.toLowerCase());
  const space = sub ? team?.subteams?.find((s) => s.slug === sub) : team;
  const outbox = useStore((s) => s.outbox);
  const known = space?.topics?.find((x) => x.number === number);
  // Clore / rouvrir et réponses écrits hors ligne : déjà visibles, marqués « ⏳ en attente d'envoi ».
  const topic = useMemo(() => (known ? applyTopics([known], outbox, org, sub)[0] : undefined), [known, outbox, org, sub]);
  const waiting = useMemo(() => pendingReplies(outbox, org, sub, number), [outbox, org, sub, number]);
  const where = sub ? t("Équipe {org} › {sub}", { org, sub: space && "slug" in space ? subLabel(space) : sub }) : t("Équipe {org}", { org });
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const me = useStore((s) => s.user?.login ?? "");
  const nick = (login: string) => personName(prefs, `@${login}`, null, login);

  // D'abord la copie gardée sur l'ordinateur (instantané), puis la version à jour sur GitHub.
  useEffect(() => {
    let alive = true;
    void topicMessages(org, sub, number, false).then((l) => { if (alive && l.length) setMessages(l); }).catch(() => {});
    void topicMessages(org, sub, number, true)
      .then((l) => { if (alive) { setMessages(l); setError(null); } })
      .catch((e) => { if (alive) { setError(errMsg(e)); setMessages((m) => m ?? []); } });
    return () => { alive = false; };
  }, [org, sub, number, known?.updated]);

  // Ouvrir la discussion = l'avoir lue (jusqu'à sa dernière activité).
  useEffect(() => { if (known) markTopicSeen(org, sub, known); }, [org, sub, known]);

  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    const m = await replyTopic(org, sub, number, body);
    setBusy(false);
    if (!m) return;
    setText("");
    if (m !== "queued") setMessages((l) => (l && !l.some((x) => x.id === m.id) ? [...l, m] : l ?? [m]));
  };
  const toggle = async () => { if (!topic) return; setBusy(true); await setTopicOpen(org, sub, number, !topic.open); setBusy(false); };
  const url = `https://github.com/${org}/${spaceRepo(sub)}/issues/${number}`;

  if (!topic) {
    return (
      <Dialog title="Discussion" wide>
        <p className="text-[12px] text-dim">{teams ? "Cette discussion est introuvable : elle a peut-être été supprimée, ou vous n'avez plus accès à cet espace." : "Chargement…"}</p>
        <div className="mt-3 flex justify-end"><Btn kind="ghost" onClick={closeModal}>Fermer</Btn></div>
      </Dialog>
    );
  }
  return (
    <Dialog title={t("Discussion : {title}", { title: topic.title })} wide>
      <div className="mb-2 flex items-center gap-2 text-[11px] text-dim">
        <span data-no-i18n>{where}</span>
        {!topic.open && <span className="rounded bg-line px-1">close</span>}
        {topic.pendingOpen && <PendingBadge id={topic.pendingOpen.id} error={topic.pendingOpen.error} label={topic.open ? "⏳ réouverture en attente" : "⏳ clôture en attente"} />}
        <button className="ml-auto hover:text-fg" title="Ouvrir cette discussion sur GitHub" onClick={() => void openExternal(url)}>Voir sur GitHub ↗</button>
      </div>
      <div className="space-y-2">
        <Bubble author={nick(topic.author)} when={topic.created} body={topic.body} first />
        {messages === null && <div className="text-[12px] text-dim">Chargement des réponses…</div>}
        {messages?.map((m) => <Bubble key={m.id} author={nick(m.author)} when={m.created} body={m.body} />)}
        {waiting.map((w) => <Bubble key={w.id} author={nick(me)} when={w.created} body={w.op.body} pending={<PendingBadge id={w.id} error={w.error ?? null} />} />)}
        {error && <div className="text-[11px] text-warn" data-no-i18n>{messages?.length ? t("Impossible de relire la discussion sur GitHub : voici les dernières réponses connues.") : error}</div>}
      </div>
      <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={20000} disabled={busy}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
          placeholder={online ? t("Votre réponse (Ctrl + Entrée pour envoyer)") : t("Hors ligne : votre réponse sera gardée et envoyée au retour d'internet (Ctrl + Entrée).")}
          className="w-full resize-y px-2 py-1.5 text-[12px]" aria-label="Votre réponse" />
        <div className="flex items-center gap-2">
          <Btn type="button" kind="ghost" disabled={busy} onClick={() => void toggle()}
            title={topic.open ? "La discussion reste lisible, mais n'apparaît plus parmi les discussions en cours" : "Remettre cette discussion parmi les discussions en cours"}>
            {topic.open ? "Clore la discussion" : "Rouvrir la discussion"}
          </Btn>
          <Btn type="button" kind="ghost" className="ml-auto" onClick={closeModal}>Fermer</Btn>
          <Btn type="submit" kind="primary" disabled={busy || !text.trim()}>{busy ? "Envoi…" : "Répondre"}</Btn>
        </div>
      </form>
    </Dialog>
  );
}

function Bubble({ author, when, body, first, pending }: { author: string; when: string; body: string; first?: boolean; pending?: React.ReactNode }) {
  return (
    <div className={first ? "rounded border border-line bg-raise p-2" : "rounded bg-raise/60 p-2"}>
      <div className="mb-0.5 text-[11px] text-dim"><span className="font-medium text-fg" data-no-i18n>{author}</span> · {timeAgo(when)}{pending}</div>
      {body.trim() ? <div className="whitespace-pre-wrap break-words text-[12px] [overflow-wrap:anywhere]" data-no-i18n>{body}</div> : <div className="text-[12px] italic text-dim">(sans texte)</div>}
    </div>
  );
}
