import { useState, type CSSProperties } from "react";
import {
  dayLabel, dayNumber, isSameDay, minutesOfDay, minutesToClock, weekdayShort, type CalendarSystem, type MonthCell,
} from "./date";
import { Icon } from "./icons";
import { impColor } from "./importance";
import type { Reminder, Todo } from "./types";

export type Tr = (key: string) => string;
export type N = (value: number | string) => string;

const HOUR_PX = 60;
const GAP_PX = 44;
const GAP_HEAD = 30;
const SLOT_MINUTES = 45;
const DUE_BLOCK_MINUTES = 30;
const RECURRENCE_KEY: Record<string, string> = { daily: "daily", weekly: "weekly", monthly: "monthly" };

/* --------------------------------------------------------------------------
   Day timeline — hours are the axis. Every block sits at its real due time.
   Empty runs of two hours or more fold into one tap-to-expand pill, so a day
   with a few items fits on one screen; todos carry their own done checkbox.
   -------------------------------------------------------------------------- */
type DayBlock = { key: string; kind: "todo" | "reminder"; id: number; title: string; minutes: number; done: boolean; missed: boolean; sub: string };
type PlacedBlock = DayBlock & { col: number; colCount: number };
type HourSeg = { kind: "hour"; h: number; y: number };
type GapSeg = { kind: "gap"; key: string; from: number; to: number; y: number; expanded: boolean };

export function DayTimeline(props: {
  date: Date;
  todos: Todo[];
  reminders: Reminder[];
  now: Date;
  rtl: boolean;
  tr: Tr;
  n: N;
  onSlot: (hour: number) => void;
  onTodo: (todo: Todo) => void;
  onReminder: (r: Reminder) => void;
  onToggleTodo: (todo: Todo) => void;
}) {
  const { date, todos, reminders, now, tr, n } = props;
  const [openGaps, setOpenGaps] = useState<Record<string, boolean>>({});

  const blocks: DayBlock[] = [];
  for (const td of todos) {
    if (!td.due_at) continue;
    const due = new Date(td.due_at);
    blocks.push({
      key: `t${td.id}`, kind: "todo", id: td.id, title: td.title, minutes: minutesOfDay(due), done: td.status === "done",
      missed: td.status !== "done" && due.getTime() < now.getTime(), sub: "",
    });
  }
  for (const r of reminders) {
    blocks.push({
      key: `r${r.id}`, kind: "reminder", id: r.id, title: r.text, minutes: minutesOfDay(new Date(r.due_at)),
      done: r.status === "done", missed: false, sub: r.recurrence === "once" ? tr("oneTime") : tr(RECURRENCE_KEY[r.recurrence] || r.recurrence),
    });
  }
  blocks.sort((a, b) => a.minutes - b.minutes || (a.kind === "reminder" ? -1 : 1));

  // A block is ~45 minutes tall at 60px/hour. Blocks in the same connected
  // cluster that would overlap share the row in equal columns.
  const placed: PlacedBlock[] = [];
  let cluster: PlacedBlock[] = [];
  let colEnds: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const count = Math.max(1, colEnds.length);
    for (const p of cluster) p.colCount = count;
    cluster = [];
    colEnds = [];
    clusterEnd = -1;
  };
  for (const b of blocks) {
    if (cluster.length && b.minutes >= clusterEnd) flush();
    let col = colEnds.findIndex((end) => end <= b.minutes);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(0);
    }
    colEnds[col] = b.minutes + SLOT_MINUTES;
    const p: PlacedBlock = { ...b, col, colCount: 1 };
    placed.push(p);
    cluster.push(p);
    clusterEnd = Math.max(clusterEnd, b.minutes + SLOT_MINUTES);
  }
  flush();

  // The visible window is 07:00–23:00, widened when an item sits outside it.
  let startH = 7;
  let endH = 23;
  if (blocks.length) {
    const minutes = blocks.map((b) => b.minutes);
    startH = Math.max(0, Math.min(7, Math.floor(Math.min(...minutes) / 60)));
    endH = Math.min(24, Math.max(23, Math.ceil((Math.max(...minutes) + DUE_BLOCK_MINUTES) / 60)));
  }
  if (endH <= startH) endH = startH + 1;
  const nowMinutes = minutesOfDay(now);
  const showNowBase = isSameDay(now, date) && nowMinutes >= startH * 60 && nowMinutes <= endH * 60;

  // Hours touched by an item (or by the "now" line) always stay visible.
  const busy = new Set<number>();
  for (const b of placed) {
    const from = b.minutes;
    const to = Math.min(24 * 60, b.minutes + SLOT_MINUTES);
    for (let hh = startH; hh < endH; hh++) {
      if (from < (hh + 1) * 60 && to > hh * 60) busy.add(hh);
    }
  }
  if (showNowBase) busy.add(Math.floor(nowMinutes / 60));

  // Walk the hours and fold empty runs (>= 2h) into a gap segment.
  const segs: (HourSeg | GapSeg)[] = [];
  const yOfHour: Record<number, number> = {};
  let y = 0;
  let h = startH;
  while (h < endH) {
    if (!busy.has(h)) {
      let j = h;
      while (j < endH && !busy.has(j)) j++;
      if (j - h >= 2) {
        const key = `${h}-${j}`;
        const expanded = !!openGaps[key];
        segs.push({ kind: "gap", key, from: h, to: j, y, expanded });
        if (expanded) {
          y += GAP_HEAD;
          for (let k = h; k < j; k++) {
            segs.push({ kind: "hour", h: k, y });
            yOfHour[k] = y;
            y += HOUR_PX;
          }
        } else {
          y += GAP_PX;
        }
        h = j;
        continue;
      }
    }
    segs.push({ kind: "hour", h, y });
    yOfHour[h] = y;
    y += HOUR_PX;
    h++;
  }
  const totalH = y;
  const yForMinutes = (minutes: number): number | null => {
    const hh = Math.floor(minutes / 60);
    const base = yOfHour[hh];
    if (base === undefined) return null;
    return base + ((minutes - hh * 60) / 60) * HOUR_PX;
  };
  const nowY = showNowBase ? yForMinutes(nowMinutes) : null;
  const hourSegs = segs.filter((s): s is HourSeg => s.kind === "hour");
  const gapSegs = segs.filter((s): s is GapSeg => s.kind === "gap");
  const toggleGap = (key: string) => setOpenGaps((g) => ({ ...g, [key]: !g[key] }));

  return (
    <div className="tl" style={{ "--hour": `${HOUR_PX}px` } as CSSProperties} role="group" aria-label={tr("timelineAria")}>
      <div className="tl-hours" style={{ height: totalH }} aria-hidden="true">
        {hourSegs.map((s) => (
          <span key={s.h} className="tl-hour num" style={{ top: s.y }}>{n(minutesToClock(s.h * 60))}</span>
        ))}
      </div>
      <div className="tl-grid" style={{ height: totalH }}>
        {hourSegs.map((s) => (
          <span key={`rule${s.h}`} className="tl-rule" style={{ top: s.y }} aria-hidden="true" />
        ))}
        {hourSegs.map((s) => (
          <button
            key={`slot${s.h}`}
            type="button"
            className="tl-slot"
            style={{ top: s.y }}
            aria-label={`${tr("addAtHour")} ${n(minutesToClock(s.h * 60))}`}
            onClick={() => props.onSlot(s.h)}
          >
            <span><Icon name="plus" size={13} />{tr("addAtHour")} {n(minutesToClock(s.h * 60))}</span>
          </button>
        ))}
        {gapSegs.map((g) => (
          <button
            key={g.key}
            type="button"
            className={`tl-gap ${g.expanded ? "open" : ""}`}
            style={{ top: g.y, height: g.expanded ? GAP_HEAD : GAP_PX }}
            aria-expanded={g.expanded}
            onClick={() => toggleGap(g.key)}
          >
            <span>
              <Icon name={g.expanded ? "chevronUp" : "chevronDown"} size={14} />
              {tr("emptyHours").replace("{m}", n(g.to - g.from))}
              <i className="num">{n(minutesToClock(g.from * 60))}–{n(minutesToClock(g.to * 60))}</i>
            </span>
          </button>
        ))}
        {placed.map((b) => {
          const top = yForMinutes(b.minutes);
          if (top === null) return null;
          const todoItem = b.kind === "todo" ? todos.find((x) => x.id === b.id) : undefined;
          const open = () => {
            if (b.kind === "todo") {
              if (todoItem) props.onTodo(todoItem);
            } else {
              const item = reminders.find((x) => x.id === b.id);
              if (item) props.onReminder(item);
            }
          };
          return (
            <div
              key={b.key}
              role="button"
              tabIndex={0}
              className={`tl-block ${b.kind === "reminder" ? "coral has-ico" : "has-tick"} ${b.done ? "done" : ""} ${b.missed ? "missed" : ""}`}
              style={{
                top,
                insetInlineStart: `calc(${(b.col / b.colCount) * 100}% + 2px)`,
                width: `calc(${100 / b.colCount}% - 4px)`,
              }}
              onClick={open}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                open();
              }}
            >
              <span className="blk-title">{b.title}</span>
              <span className="blk-meta">
                {b.missed ? <span className="blk-flag">{tr("missed")}</span> : null}
                <span className="num">{n(minutesToClock(b.minutes))}</span>
                {b.sub ? ` · ${b.sub}` : ""}
                {b.done ? ` · ${tr("done")}` : ""}
              </span>
              {b.kind === "reminder" ? (
                <Icon name="bell" size={15} className="blk-ico" />
              ) : (
                <button
                  type="button"
                  className={`blk-tick ${b.done ? "on" : ""}`}
                  aria-label={`${b.done ? tr("markOpen") : tr("markDone")}: ${b.title}`}
                  aria-pressed={b.done}
                  onClick={(e) => { e.stopPropagation(); if (todoItem) props.onToggleTodo(todoItem); }}
                >
                  <Icon name="check" size={13} stroke={3} />
                </button>
              )}
            </div>
          );
        })}
        {nowY !== null ? (
          <div className="tl-now" style={{ top: nowY }}>
            <em className="num">{tr("now")} {n(minutesToClock(nowMinutes))}</em>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------
   Week planner — seven day rows, each with its real timed items.
   -------------------------------------------------------------------------- */
type WeekItem = { key: string; kind: "todo" | "reminder"; id: number; title: string; minutes: number; done: boolean };

export function WeekPlanner(props: {
  days: Date[];
  todos: Todo[];
  reminders: Reminder[];
  today: Date;
  lang: string;
  calendar: CalendarSystem;
  tr: Tr;
  n: N;
  onPickDay: (date: Date) => void;
  onAdd: (date: Date) => void;
  onTodo: (todo: Todo) => void;
  onReminder: (r: Reminder) => void;
}) {
  const { days, todos, reminders, today, lang, calendar, tr, n } = props;
  return (
    <div>
      {days.map((day) => {
        const items: WeekItem[] = [];
        for (const td of todos) {
          if (td.due_at && isSameDay(new Date(td.due_at), day)) {
            items.push({ key: `t${td.id}`, kind: "todo", id: td.id, title: td.title, minutes: minutesOfDay(new Date(td.due_at)), done: td.status === "done" });
          }
        }
        for (const r of reminders) {
          if (isSameDay(new Date(r.due_at), day)) {
            items.push({ key: `r${r.id}`, kind: "reminder", id: r.id, title: r.text, minutes: minutesOfDay(new Date(r.due_at)), done: r.status === "done" });
          }
        }
        items.sort((a, b) => a.minutes - b.minutes);
        return (
          <div key={day.getTime()} className="wk-day">
            <button
              type="button"
              className={`wk-day-btn ${isSameDay(day, today) ? "today" : ""}`}
              onClick={() => props.onPickDay(day)}
              aria-label={dayLabel(day, lang, calendar, n)}
            >
              <span className="wk-num">{n(dayNumber(day, calendar))}</span>
              <span>{weekdayShort(day, lang)}</span>
            </button>
            <div className="wk-day-items">
              {items.length === 0 ? (
                <button type="button" className="wk-item wk-add" onClick={() => props.onAdd(day)}>
                  <Icon name="plus" size={15} />
                  <span className="wi-title">{tr("addQuick")}</span>
                </button>
              ) : items.map((it) => (
                <button
                  key={it.key}
                  type="button"
                  className={`wk-item ${it.kind === "reminder" ? "rem" : ""} ${it.done ? "done" : ""}`}
                  onClick={() => {
                    if (it.kind === "todo") {
                      const x = todos.find((v) => v.id === it.id);
                      if (x) props.onTodo(x);
                    } else {
                      const x = reminders.find((v) => v.id === it.id);
                      if (x) props.onReminder(x);
                    }
                  }}
                >
                  <span className="wi-time num">{n(minutesToClock(it.minutes))}</span>
                  <span className="wi-title">{it.title}</span>
                  {it.kind === "reminder" ? <Icon name="bell" size={14} /> : null}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------------------------
   Month grid — six rows of seven days; dots mark days that hold real items.
   -------------------------------------------------------------------------- */
export function MonthPlanner(props: {
  cells: MonthCell[];
  weekdays: string[];
  todos: Todo[];
  reminders: Reminder[];
  today: Date;
  lang: string;
  calendar: CalendarSystem;
  tr: Tr;
  n: N;
  onPick: (date: Date) => void;
}) {
  const { tr, n, lang, calendar } = props;
  const marks = new Map<string, { t: boolean; r: boolean }>();
  const keyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  for (const td of props.todos) {
    if (!td.due_at) continue;
    const k = keyOf(new Date(td.due_at));
    const m = marks.get(k) || { t: false, r: false };
    m.t = true;
    marks.set(k, m);
  }
  for (const r of props.reminders) {
    const k = keyOf(new Date(r.due_at));
    const m = marks.get(k) || { t: false, r: false };
    m.r = true;
    marks.set(k, m);
  }
  return (
    <div className="monthgrid" role="grid">
      {props.weekdays.map((w, i) => <span key={i} className="mwd" role="columnheader">{w}</span>)}
      {props.cells.map((cell) => {
        const m = marks.get(keyOf(cell.date));
        return (
          <button
            key={cell.key}
            type="button"
            className={`mcell ${cell.inMonth ? "" : "out"} ${isSameDay(cell.date, props.today) ? "today" : ""}`}
            onClick={() => props.onPick(cell.date)}
            aria-label={dayLabel(cell.date, lang, calendar, n)}
          >
            <span className="dnum">{n(cell.day)}</span>
            <span className="dots">{m?.t ? <i /> : null}{m?.r ? <i className="rem" /> : null}</span>
          </button>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------------------------
   Team week strip — the seven days of the shown week; dots are colour-coded by
   the importance tag of the team items planned on each day (most important first).
   -------------------------------------------------------------------------- */
export function TeamWeekStrip(props: {
  days: Date[];
  selected: Date;
  items: { due_at: string; importance?: number }[];
  today: Date;
  lang: string;
  calendar: CalendarSystem;
  n: N;
  onPick: (day: Date) => void;
}) {
  const { days, items, today, lang, calendar, n } = props;
  return (
    <div className="tw-strip">
      {days.map((day) => {
        const dayItems = items.filter((it) => isSameDay(new Date(it.due_at), day));
        // Show up to 3 dots, most important first, so the strip doubles as a priority heat-map.
        const dots = dayItems.map((it) => Math.max(1, Math.min(5, Number(it.importance) || 3))).sort((a, b) => b - a).slice(0, 3);
        const sel = isSameDay(day, props.selected);
        return (
          <button
            key={day.getTime()}
            type="button"
            className={`tw-day ${isSameDay(day, today) ? "today" : ""} ${sel ? "sel" : ""} ${dots.length ? "has-rem" : ""}`}
            aria-label={`${dayLabel(day, lang, calendar, n)}${dots.length ? ` — ${n(dayItems.length)}` : ""}`}
            aria-pressed={sel}
            onClick={() => props.onPick(day)}
          >
            <span>{weekdayShort(day, lang)}</span>
            <b>{n(dayNumber(day, calendar))}</b>
            <span className="tw-dots">{dots.map((imp, i) => <i key={i} style={{ background: impColor(imp) }} />)}</span>
          </button>
        );
      })}
    </div>
  );
}
