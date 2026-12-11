import { currentLang } from "../i18n";
import { useEffect, useState } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

export function Btn({ kind = "plain", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "plain" | "ghost" | "danger" }) {
  const k = {
    primary: "bg-acc text-[var(--on-acc)] hover:opacity-90",
    plain: "bg-raise hover:bg-line",
    ghost: "text-dim hover:text-fg",
    danger: "bg-bad text-[var(--on-acc)] hover:opacity-90",
  }[kind];
  return <button {...p} className={cx("rounded px-2.5 py-1 text-[12px] font-medium transition-colors disabled:opacity-40", k, className)} />;
}

/** Bouton qui demande un second clic pour confirmer (la fenêtre reste ouverte, contrairement à une boîte de confirmation). */
export function Armed({ label, armedLabel, danger, onRun, disabled }: { label: string; armedLabel: string; danger?: boolean; onRun: () => void | Promise<void>; disabled?: boolean }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 5000); return () => clearTimeout(t); }, [armed]);
  return (
    <Btn disabled={disabled} className={cx(armed && "!bg-bad/20 !text-bad", danger && !armed && "text-bad")} onClick={() => { if (!armed) return setArmed(true); setArmed(false); void onRun(); }}>
      {armed ? armedLabel : label}
    </Btn>
  );
}

export function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string, string?][] }) {
  return (
    <div className="flex overflow-hidden rounded border border-line">
      {options.map(([k, label, title]) => (
        <button key={k} title={title} onClick={() => onChange(k)} className={cx("px-2 py-1 text-[11px]", value === k ? "bg-acc font-medium text-[var(--on-acc)]" : "text-dim hover:text-fg")}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] text-dim">{label}</span>
      {children}
    </label>
  );
}

export function Avatar({ src, name, size = 28 }: { src?: string; name: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const initials = name.split(/[\s-]+/).map((x) => x[0]).join("").slice(0, 2).toUpperCase();
  return src && !broken ? (
    <img src={src} alt="" width={size} height={size} onError={() => setBroken(true)} className="shrink-0 rounded-full bg-raise" style={{ width: size, height: size }} />
  ) : (
    <div className="grid shrink-0 place-items-center rounded-full bg-line text-[11px] font-medium text-acc" style={{ width: size, height: size }}>{initials}</div>
  );
}

export function Icon({ d, size = 20 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

export const ICONS = {
  files: "M4 5h6l2 2h8v12H4z",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
  git: "M4.5 12a7.5 7.5 0 1 0 2.5-5.6L4 9M4 4v5h5M12 8v4.5l3 1.8",
  snippets: "M13 3L5 13.5h6L10 21l9-11h-6.5z",
  home: "M3 11l9-8 9 8M5 9.5V20h5v-6h4v6h5V9.5",
  symbols: "M4.5 19.5h4.8v-2.3a7 7 0 1 1 5.4 0v2.3h4.8",
  refs: "M12 6.5C10 5 7 4.5 3 4.5v13.5c4 0 7 .5 9 2 2-1.5 5-2 9-2V4.5c-4 0-7 .5-9 2zM12 6.5V20",
  comments: "M4 5h16v11H10l-5 4v-4H4zM8 9h8M8 12h5",
  spell: "M4 17l4-10 4 10M5.5 13h5M14 15l3 3 5-7",
  outline: "M4 6h16M9 12h11M9 18h11M4.5 12h.01M4.5 18h.01",
  format: "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z",
  contacts: "M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM3 8h4M3 12h4M3 16h4M13 12a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4M9.5 16.5c0-2 1.500-3 3.500-3s3.500 1 3.500 3",
  teams: "M12 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM12 8v8M5 16v-2a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2M5 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM19 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0",
  ai: "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM18 15l.9 2.1 2.1.9-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z",
  share: "M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM3 21c0-4 3-6.5 7-6.5s7 2.5 7 6.5M19 7v6M16 10h6",
  settings: "M18.5 10L21.1 10.4L21.1 13.6L18.5 14L18 15.2L19.5 17.3L17.3 19.5L15.2 18L14 18.5L13.6 21.1L10.4 21.1L10 18.5L8.8 18L6.7 19.5L4.5 17.3L6 15.2L5.5 14L2.9 13.6L2.9 10.4L5.5 10L6 8.8L4.5 6.7L6.7 4.5L8.8 6L10 5.5L10.4 2.9L13.6 2.9L14 5.5L15.2 6L17.3 4.5L19.5 6.7L18 8.8zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
} as const;

export function timeAgo(iso: string): string {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(currentLang(), { numeric: "auto" });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [u, s] of units) if (Math.abs(diff) >= s) return rtf.format(Math.round(diff / s), u);
  return "à l'instant";
}
