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
  git: "M6 3v12M18 9a3 3 0 1 0 0 .01M6 18a3 3 0 1 0 0 .01M18 12c0 4-12 1-12 3",
  snippets: "M8 6l-5 6 5 6M16 6l5 6-5 6M14 4l-4 16",
  home: "M3 11l9-8 9 8M5 9.5V20h5v-6h4v6h5V9.5",
  symbols: "M5 19l6-14 6 14M7.5 14h7M19 5v4M17 7h4",
  refs: "M6 4h10a2 2 0 0 1 2 2v14l-4-3-4 3-4-3V6a2 2 0 0 1 2-2z",
  comments: "M4 5h16v11H9l-5 4z",
  spell: "M4 17l4-10 4 10M5.5 13h5M14 15l3 3 5-7",
  outline: "M4 6h16M4 12h10M4 18h13",
  format: "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z",
  ai: "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM18 15l.9 2.1 2.1.9-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z",
  share: "M16 11a3 3 0 1 0 0-.01M8 14a3 3 0 1 0 0-.01M5 21c0-3 2-5 5-5s5 2 5 5M13 21c.5-2 2-3.5 4-3.5s3.5 1.5 4 3.5",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2 1-1 3-2-.5-1.5 1.5.5 2-3 1-1-2h-2l-1 2-3-1 .5-2L6 15.5 4 16l-1-3 2-1v-2L3 11l1-3 2 .5L7.5 7 7 5l3-1 1 2h2l1-2 3 1-.5 2L18 8.5l2-.5 1 3-2 1z",
} as const;

export function timeAgo(iso: string): string {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [u, s] of units) if (Math.abs(diff) >= s) return rtf.format(Math.round(diff / s), u);
  return "à l'instant";
}
