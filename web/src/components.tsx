import type { ReactNode } from "react";
import { formatNumber } from "./i18n";
import { Icon, type IconName } from "./icons";
import type { Lang } from "./types";

export function Card(props: { children: ReactNode; className?: string; tint?: "teal" | "coral" | "gold" }) {
  return <div className={`card ${props.tint ? `tint-${props.tint}` : ""} ${props.className || ""}`}>{props.children}</div>;
}

/**
 * Staggered reveal, one item at a time.
 * Latin text animates letter by letter; Persian/Arabic text animates word by word because
 * splitting cursive letters into separate boxes breaks their joining.
 */
export function RevealText(props: { text: string; delay?: number; step?: number; className?: string }) {
  const { text, delay = 0, step = 26, className } = props;
  const cursive = /[\u0600-\u06FF]/.test(text);
  const parts = cursive ? text.split(/(\s+)/).filter((s) => s.length > 0) : Array.from(text);
  return (
    <span className={`rv-text ${className || ""}`} aria-label={text}>
      {parts.map((part, i) =>
        /^\s+$/.test(part) ? (
          <span key={i} className="rv-space" aria-hidden="true"> </span>
        ) : (
          <span
            key={i}
            className={`rv-unit ${cursive ? "rv-word" : "rv-char"}`}
            aria-hidden="true"
            style={{ animationDelay: `${delay + i * (cursive ? step * 2.2 : step)}ms` }}
          >
            {part}
          </span>
        ),
      )}
    </span>
  );
}

export function SectionTitle(props: { title: string; action?: ReactNode; hint?: string }) {
  return (
    <div className="sec-head">
      <div>
        <h2>{props.title}</h2>
        {props.hint ? <p className="sec-hint">{props.hint}</p> : null}
      </div>
      {props.action}
    </div>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "soft" | "coral" | "gold" | "danger";

export function Button(props: {
  children: ReactNode;
  onClick?: () => void;
  variant?: ButtonVariant;
  type?: "button" | "submit";
  disabled?: boolean;
  className?: string;
  size?: "sm";
  block?: boolean;
  ariaLabel?: string;
}) {
  const v = props.variant === "secondary" ? "ghost" : props.variant || "primary";
  const cls = ["btn", `btn-${v}`, props.size === "sm" ? "btn-sm" : "", props.block ? "btn-block" : "", props.className || ""].join(" ");
  return (
    <button type={props.type || "button"} disabled={props.disabled} onClick={props.onClick} className={cls} aria-label={props.ariaLabel}>
      {props.children}
    </button>
  );
}

export function IconButton(props: { icon: IconName; label: string; onClick?: () => void; tone?: "plain" | "danger"; className?: string; disabled?: boolean }) {
  return (
    <button type="button" className={`iconbtn ${props.tone === "danger" ? "danger" : ""} ${props.className || ""}`} aria-label={props.label} title={props.label} onClick={props.onClick} disabled={props.disabled}>
      <Icon name={props.icon} size={19} />
    </button>
  );
}

export function Field(props: { label: string; children: ReactNode; hint?: string; className?: string }) {
  return (
    <label className={`field ${props.className || ""}`}>
      <span className="field-label">{props.label}</span>
      {props.children}
      {props.hint ? <span className="field-hint">{props.hint}</span> : null}
    </label>
  );
}

export function Empty(props: { text: string; icon?: IconName }) {
  return (
    <div className="empty">
      {props.icon ? <Icon name={props.icon} size={28} /> : null}
      {props.text}
    </div>
  );
}

export function Badge(props: { children: ReactNode; tone?: "gold" | "muted" | "teal" | "coral" }) {
  const tone = props.tone || "teal";
  return <span className={`chip chip-${tone}`}>{props.children}</span>;
}

/** Collapsible drawer that keeps dense management forms off the main canvas. */
export function Drawer(props: { title: string; meta?: ReactNode; children: ReactNode; icon?: IconName; defaultOpen?: boolean; id?: string }) {
  return (
    <details className="disc" id={props.id} open={props.defaultOpen}>
      <summary>
        <span className="row" style={{ gap: 8 }}>
          {props.icon ? <Icon name={props.icon} size={18} /> : null}
          {props.title}
        </span>
        <span className="sum-meta">
          {props.meta}
          <Icon name="chevronRight" size={16} className="chev" />
        </span>
      </summary>
      <div className="disc-body">{props.children}</div>
    </details>
  );
}

export function Stat(props: { label: string; value: string | number; lang: Lang; persianDigits: boolean }) {
  return (
    <div className="stat">
      <b>{typeof props.value === "number" ? formatNumber(props.value, props.lang, props.persianDigits) : props.value}</b>
      <span>{props.label}</span>
    </div>
  );
}

export function Spinner(props: { label: string }) {
  return (
    <div className="spinner" role="status" aria-live="polite">
      <div className="spinner-ring" />
      {props.label}
    </div>
  );
}

/**
 * Loading state shaped like the real app: topbar, title, segmented control,
 * a clay day-timeline with coloured blocks and the dock. Shimmer instead of a bare spinner.
 */
export function AppSkeleton(props: { label: string }) {
  return (
    <>
      <span className="sr-only" role="status" aria-live="polite">{props.label}</span>
      <div className="skel-app" aria-hidden="true">
        <div className="topbar">
          <div className="brand">
            <img src="/logo.svg" className="skel-logo" alt="" width={42} height={42} />
            <span className="skel-col">
              <span className="skel skel-line" style={{ width: 104 }} />
              <span className="skel skel-line" style={{ width: 62, height: 9 }} />
            </span>
          </div>
          <div className="top-actions">
            <span className="skel skel-round" />
            <span className="skel skel-round" />
          </div>
        </div>
        <div className="skel-head">
          <span className="skel skel-title" />
          <span className="skel skel-chip" />
        </div>
        <span className="skel skel-sub" />
        <span className="skel skel-progress" />
        <div className="seg seg-wrap skel-seg">
          <span className="skel skel-seg-on" />
          <span className="skel skel-seg-off" />
          <span className="skel skel-seg-off" />
        </div>
        <div className="card skel-board">
          <div className="skel-tl">
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} className="skel-hour" style={{ top: 16 + i * 66 }}>
                <i className="skel skel-line" style={{ width: 26, height: 8 }} />
                <b className="skel-rule" />
              </span>
            ))}
            <span className="skel-block skel-violet shimmer" style={{ top: 34, insetInlineStart: "24%", width: "66%" }} />
            <span className="skel-block skel-rose shimmer" style={{ top: 104, insetInlineStart: "24%", width: "38%" }} />
            <span className="skel-block skel-butter shimmer" style={{ top: 176, insetInlineStart: "38%", width: "52%" }} />
            <span className="skel-block skel-soft shimmer" style={{ top: 248, insetInlineStart: "24%", width: "48%" }} />
            <span className="skel-now" style={{ top: 150 }} />
          </div>
        </div>
      </div>
      <div className="dock skel-dock" aria-hidden="true">
        <span className="skel skel-dock-on" />
        <span className="skel" />
        <span className="skel" />
        <span className="skel" />
      </div>
    </>
  );
}

export function ErrorBox(props: { message: string; retryLabel: string; onRetry: () => void }) {
  return (
    <div className="card error-box">
      <Icon name="flag" size={30} />
      <div style={{ fontSize: "var(--fs-sm)", fontWeight: 700 }}>{props.message}</div>
      <Button variant="primary" onClick={props.onRetry}>{props.retryLabel}</Button>
    </div>
  );
}

export function DonutChart(props: { value: number; max?: number; label: string }) {
  const max = props.max || 100;
  const pct = Math.max(0, Math.min(1, props.value / max));
  const shown = Math.round(pct * 100);
  const r = 38;
  const c = 2 * Math.PI * r;
  return (
    <div className="ring-wrap" role="img" aria-label={`${props.label}: ${shown}%`}>
      <svg viewBox="0 0 92 92" aria-hidden="true">
        <circle className="ring-track" cx="46" cy="46" r={r} fill="none" strokeWidth="8" />
        <circle className="ring-value" cx="46" cy="46" r={r} fill="none" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${c * pct} ${c}`} />
      </svg>
      <div className="ring-label">
        <span className="num">{shown}<small style={{ display: "inline", margin: 0 }}>٪</small></span>
      </div>
    </div>
  );
}

export function BarChart(props: { values: number[]; labels?: string[] }) {
  const max = Math.max(1, ...props.values);
  const peak = props.values.indexOf(Math.max(...props.values));
  return (
    <div className="bars" role="img" aria-label={props.labels?.join(", ") || "bar chart"}>
      {props.values.map((v, i) => (
        <div key={i} className={`bar-col ${i === peak ? "peak" : ""}`} title={`${props.labels?.[i] || ""}: ${Math.round(v)}`}>
          <div className="bar-fill" style={{ height: `${Math.max(4, (v / max) * 64)}px` }} />
          <div className="bar-lab">{props.labels?.[i] || i + 1}</div>
        </div>
      ))}
    </div>
  );
}

export function LineChart(props: { values: number[] }) {
  const w = 280;
  const h = 96;
  const max = Math.max(1, ...props.values);
  const min = Math.min(0, ...props.values);
  const span = max - min || 1;
  const pt = (v: number, i: number) => {
    const x = 12 + (i * (w - 24)) / Math.max(props.values.length - 1, 1);
    const y = h - 14 - ((v - min) / span) * (h - 30);
    return { x, y };
  };
  const pts = props.values.map((v, i) => { const p = pt(v, i); return `${p.x},${p.y}`; }).join(" ");
  const last = pt(props.values[props.values.length - 1] ?? 0, Math.max(0, props.values.length - 1));
  const area = `12,${h - 10} ${pts} ${last.x},${h - 10}`;
  return (
    <svg width="100%" viewBox={`0 0 ${w} ${h}`} className="block trend-svg" role="img" aria-label="Line chart">
      <title>Line chart</title>
      <polygon points={area} fill="var(--violet-wash)" />
      <polyline points={pts} fill="none" stroke="var(--violet)" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
      {props.values.map((v, i) => { const p = pt(v, i); return <circle key={i} cx={p.x} cy={p.y} r={i === props.values.length - 1 ? 5.2 : 3.6} fill={i === props.values.length - 1 ? "var(--rose-marker)" : "var(--violet)"} stroke="var(--card-top)" strokeWidth="1.6" />; })}
    </svg>
  );
}
