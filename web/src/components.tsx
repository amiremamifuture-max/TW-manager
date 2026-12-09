import type { ReactNode } from "react";
import { formatNumber } from "./i18n";
import type { Lang } from "./types";

export function Card(props: { children: ReactNode; className?: string }) {
  return <div className={`card p-4 ${props.className || ""}`}>{props.children}</div>;
}

export function SectionTitle(props: { title: string; action?: ReactNode }) {
  return <div className="flex items-center justify-between gap-3 mb-3"><h2 className="text-base font-semibold">{props.title}</h2>{props.action}</div>;
}

export function Button(props: { children: ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "danger"; type?: "button" | "submit"; disabled?: boolean; className?: string }) {
  const v = props.variant || "primary";
  return <button type={props.type || "button"} disabled={props.disabled} onClick={props.onClick} className={`btn btn-${v} disabled:opacity-50 ${props.className || ""}`}>{props.children}</button>;
}

export function Field(props: { label: string; children: ReactNode }) {
  return <div><label>{props.label}</label>{props.children}</div>;
}

export function Empty(props: { text: string }) {
  return <div className="muted text-sm py-6 text-center">{props.text}</div>;
}

export function Badge(props: { children: ReactNode; tone?: "gold" | "muted" }) {
  const cls = props.tone === "muted" ? "bg-white/5 text-[var(--muted)]" : "";
  return <span className={`chip ${cls}`}>{props.children}</span>;
}

export function Stat(props: { label: string; value: string | number; lang: Lang; persianDigits: boolean }) {
  return <Card className="p-3"><div className="muted text-xs mb-1">{props.label}</div><div className="text-xl font-semibold text-[var(--gold)]">{typeof props.value === "number" ? formatNumber(props.value, props.lang, props.persianDigits) : props.value}</div></Card>;
}

export function Spinner(props: { label: string }) {
  return <div className="flex items-center gap-3 py-10 justify-center muted"><div className="w-5 h-5 border-2 border-[var(--gold)] border-t-transparent rounded-full animate-spin" />{props.label}</div>;
}

export function ErrorBox(props: { message: string; retryLabel: string; onRetry: () => void }) {
  return <Card className="border-red-400/30"><div className="text-sm mb-3">{props.message}</div><Button variant="secondary" onClick={props.onRetry}>{props.retryLabel}</Button></Card>;
}

export function DonutChart(props: { value: number; max?: number; label: string }) {
  const max = props.max || 100;
  const pct = Math.max(0, Math.min(1, props.value / max));
  const r = 28;
  const c = 2 * Math.PI * r;
  return <svg width="88" height="88" viewBox="0 0 72 72" aria-label={props.label}>
    <circle cx="36" cy="36" r={r} stroke="rgba(154,168,191,0.2)" strokeWidth="8" fill="none" />
    <circle cx="36" cy="36" r={r} stroke="var(--gold)" strokeWidth="8" fill="none" strokeDasharray={`${c * pct} ${c}`} strokeLinecap="round" transform="rotate(-90 36 36)" />
    <text x="36" y="39" textAnchor="middle" fontSize="11" fill="var(--text)" fontWeight="700">{Math.round(pct * 100)}%</text>
  </svg>;
}

export function BarChart(props: { values: number[]; labels?: string[] }) {
  const max = Math.max(1, ...props.values);
  const w = 280;
  const h = 120;
  const gap = 8;
  const bw = (w - gap * (props.values.length + 1)) / Math.max(props.values.length, 1);
  return <svg width="100%" viewBox={`0 0 ${w} ${h}`} className="block">
    {props.values.map((v, i) => {
      const bh = (v / max) * 80;
      const x = gap + i * (bw + gap);
      const y = 95 - bh;
      return <g key={i}><rect x={x} y={y} width={bw} height={bh} rx="6" fill="var(--gold)" opacity={0.85} /><text x={x + bw / 2} y="112" textAnchor="middle" fontSize="8" fill="var(--muted)">{props.labels?.[i] || i + 1}</text></g>;
    })}
  </svg>;
}

export function LineChart(props: { values: number[] }) {
  const w = 280;
  const h = 100;
  const max = Math.max(1, ...props.values);
  const min = Math.min(0, ...props.values);
  const span = max - min || 1;
  const pts = props.values.map((v, i) => {
    const x = 10 + (i * (w - 20)) / Math.max(props.values.length - 1, 1);
    const y = h - 15 - ((v - min) / span) * (h - 30);
    return `${x},${y}`;
  }).join(" ");
  return <svg width="100%" viewBox={`0 0 ${w} ${h}`} className="block">
    <polyline points={pts} fill="none" stroke="var(--gold)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
    {props.values.map((v, i) => {
      const x = 10 + (i * (w - 20)) / Math.max(props.values.length - 1, 1);
      const y = h - 15 - ((v - min) / span) * (h - 30);
      return <circle key={i} cx={x} cy={y} r="3" fill="var(--gold)" />;
    })}
  </svg>;
}
