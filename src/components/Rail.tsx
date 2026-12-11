// Boutons de la barre de gauche : une pastille de couleur, un dessin simple et le nom écrit dessous.
// Les noms se cachent dans les réglages, ou d'eux-mêmes quand la fenêtre est trop basse (index.css, « .rail »).
import type { ReactNode } from "react";
import { t } from "../i18n";
import type { Panel } from "../store";
import { Icon, ICONS, cx } from "./ui";

type RailKey = Panel | "home" | "teams" | "contacts" | "bell" | "theme" | "settings" | "help";

/** Nom court, couleur (variable --team-N ; `null` : gris). Deux voisins n'ont jamais la même couleur dans l'ordre de départ. */
export const RAIL: Record<RailKey, { name: string; color: number | null }> = {
  home: { name: "Accueil", color: 5 },
  teams: { name: "Équipes", color: 4 },
  contacts: { name: "Contacts", color: 6 },
  files: { name: "Fichiers", color: 0 },
  search: { name: "Recherche", color: 5 },
  git: { name: "Versions", color: 3 },
  snippets: { name: "Snippets", color: 2 },
  symbols: { name: "Symboles", color: 4 },
  refs: { name: "Biblio", color: 7 },
  comments: { name: "Commentaires", color: 6 },
  spell: { name: "Orthographe", color: 1 },
  outline: { name: "Plan", color: 0 },
  format: { name: "Format", color: 3 },
  share: { name: "Partage", color: 5 },
  ai: { name: "Assistant", color: 4 },
  bell: { name: "Notifications", color: 2 },
  theme: { name: "Thème", color: null },
  settings: { name: "Réglages", color: null },
  help: { name: "Aide", color: null },
};

export function RailButton({ k, title, active, badge, icon, small, className, ...rest }: {
  k: RailKey; title: string; active?: boolean; badge?: number; icon?: ReactNode; /** bas de la barre : sans nom, deux par ligne */ small?: boolean; className?: string;
  onClick: () => void; onMouseDown?: (e: React.MouseEvent) => void; "data-panel-btn"?: string; "data-tour"?: string;
}) {
  const { name, color } = RAIL[k];
  return (
    <button {...rest} title={title} aria-label={name} aria-pressed={active} className={cx("rail-btn", active && "is-active", className)}
      style={{ "--c": color === null ? "var(--dim)" : `var(--team-${color})` } as React.CSSProperties}>
      <span className="rail-tile">
        {icon ?? <Icon d={ICONS[k as keyof typeof ICONS]} size={18} />}
        {!!badge && <span className="rail-badge" data-no-i18n>{badge > 99 ? "99+" : badge}</span>}
      </span>
      {!small && <span className="rail-name" data-no-i18n>{t(name)}</span>}
    </button>
  );
}
