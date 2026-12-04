import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { setPref } from "../actions";
import { useStore } from "../store";
import { Btn } from "./ui";

interface Step { target?: string; title: string; text: string }

const STEPS: Step[] = [
  { title: "Bienvenue dans Typhive", text: "Un éditeur Typst gratuit qui fonctionne sur votre ordinateur, même sans Internet. Cette visite de 30 secondes montre les endroits importants." },
  { target: "files", title: "Vos fichiers", text: "La barre de gauche donne accès aux fichiers, à la recherche, aux snippets (morceaux de code prêts à l'emploi), aux symboles, à la bibliographie, aux commentaires et à l'orthographe." },
  { target: "editor", title: "L'éditeur", text: "Écrivez ici. Tapez le début d'un snippet puis Tab pour l'insérer. Les erreurs sont soulignées et expliquées en français." },
  { target: "preview", title: "L'aperçu en direct", text: "Le document se met à jour pendant que vous tapez. Cliquez dans l'aperçu pour retrouver l'endroit correspondant dans le code." },
  { target: "git", title: "Versions (Git)", text: "Enregistrez des versions de votre travail, comparez-les, revenez en arrière. Typhive s'occupe de Git pour vous." },
  { target: "share", title: "Partager et collaborer", text: "Publiez le projet sur GitHub et invitez des collaborateurs. Vous pouvez travailler seul : le mode local est dans les réglages." },
  { target: "bell", title: "Notifications", text: "Vous voyez ici les invitations reçues et les nouvelles versions ajoutées par vos collaborateurs." },
  { target: "settings", title: "Réglages et aide", text: "Langue, raccourcis, orthographe, sauvegardes… La touche F1 ouvre l'aide à tout moment, et vous pouvez relancer cette visite depuis l'aide." },
];

/** Place la bulle dans la fenêtre, même si la cible touche un bord ; `h` = hauteur réelle de la bulle. */
export function placeCard(rect: { left: number; top: number; right: number; bottom: number } | null, W: number, h: number, vw: number, vh: number) {
  const M = 12;
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  if (!rect) return { left: Math.round(vw / 2 - W / 2), top: Math.round(Math.max(M, vh / 2 - h / 2)) };
  const roomRight = vw - rect.right - M * 2;
  const left = roomRight >= W ? rect.right + M : rect.left - W - M >= M ? rect.left - W - M : clamp(rect.left, M, vw - W - M);
  return { left: Math.round(clamp(left, M, vw - W - M)), top: Math.round(clamp(rect.top, M, vh - h - M)) };
}

/** Cadre de mise en évidence : toujours entièrement dans la fenêtre (une cible qui touche le bord ne perd plus son cadre). */
export function frameOf(rect: { left: number; top: number; right: number; bottom: number }, vw: number, vh: number) {
  const pad = 3, edge = 2;
  const left = Math.max(edge, rect.left - pad), top = Math.max(edge, rect.top - pad);
  const right = Math.min(vw - edge, rect.right + pad), bottom = Math.min(vh - edge, rect.bottom + pad);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

const selector = (t?: string) => (t === "editor" ? ".cm-editor" : t ? `[data-tour="${t}"]` : null);

/** Étape suivante (dir = 1) ou précédente (dir = -1) qui existe à l'écran ; null s'il n'y en a plus.
 *  Une étape absente (pas de projet ouvert, mode local…) est sautée dans le sens où l'on va : « Précédent » recule vraiment. */
export function stepAfter(from: number, dir: 1 | -1, has: (i: number) => boolean, n: number): number | null {
  for (let i = from + dir; i >= 0 && i < n; i += dir) if (has(i)) return i;
  return null;
}

const shown = (i: number) => { const sel = selector(STEPS[i]?.target); return !sel || !!document.querySelector(sel); };

export function Tour() {
  const idx = useStore((s) => s.tour);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = idx === null ? null : STEPS[idx];
  const card = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(220);
  useLayoutEffect(() => { if (card.current) setCardH(card.current.offsetHeight); });

  // Une étape dont la cible n'existe pas (pas de projet ouvert, mode local…) est sautée, en avançant.
  useEffect(() => {
    if (idx === null || !step || shown(idx)) return;
    useStore.setState({ tour: stepAfter(idx, 1, shown, STEPS.length) ?? stepAfter(idx, -1, shown, STEPS.length) });
  }, [idx, step]);

  useLayoutEffect(() => {
    if (idx === null || !step) return;
    const measure = () => { const sel = selector(step.target); const el = sel ? document.querySelector(sel) : null; setRect(el ? el.getBoundingClientRect() : null); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [idx, step]);

  if (idx === null || !step) return null;
  const close = () => { useStore.setState({ tour: null }); void setPref("tourDone", true); };
  const next = stepAfter(idx, 1, shown, STEPS.length);
  const prev = stepAfter(idx, -1, shown, STEPS.length);
  const last = next === null;
  // Le compteur ne compte que les étapes visibles maintenant (sans projet ouvert : « 2 / 3 », pas « 7 / 8 »).
  const visible = STEPS.map((_, i) => i).filter(shown);
  const pos1 = visible.indexOf(idx) + 1;
  const W = 340;
  const pos = placeCard(rect, W, cardH, innerWidth, innerHeight);
  const frame = rect ? frameOf(rect, innerWidth, innerHeight) : null;
  return (
    <div className="fixed inset-0 z-[80]" role="dialog" aria-label="Visite guidée">
      {frame ? <div className="pointer-events-none absolute rounded-md ring-2 ring-acc" style={{ ...frame, boxShadow: "0 0 0 9999px rgba(0,0,0,.55)" }} /> : <div className="absolute inset-0 bg-black/55" />}
      <div ref={card} className="absolute rounded-lg border border-line bg-pane p-4 shadow-2xl" style={{ ...pos, width: W }}>
        <div className="mb-1 text-[11px] text-dim" data-no-i18n>{pos1 || idx + 1} / {visible.length || STEPS.length}</div>
        <h3 className="text-[14px] font-semibold">{step.title}</h3>
        <p className="mt-1 text-[13px] text-dim">{step.text}</p>
        <div className="mt-3 flex items-center gap-2">
          <Btn kind="ghost" onClick={close}>Passer</Btn>
          <div className="ml-auto flex gap-2">
            {prev !== null && <Btn onClick={() => useStore.setState({ tour: prev })}>Précédent</Btn>}
            <Btn kind="primary" onClick={() => (next === null ? close() : useStore.setState({ tour: next }))}>{last ? "Terminer" : "Suivant"}</Btn>
          </div>
        </div>
      </div>
    </div>
  );
}
