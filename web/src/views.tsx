import type { CSSProperties } from "react";
import {
  dayLabel, dayNumber, isSameDay, minutesOfDay, minutesToClock, weekdayShort, type CalendarSystem, type MonthCell,
} from "./date";
import { Icon } from "./icons";
import type { Reminder, Todo } from "./types";

export type Tr = (key: string) => string;
export type N = (value: number | string) => string;

const HOUR_PX = 60;
const SLOT_MINUTES = 45;
const DUE_BLOCK_MINUTES = 30;
const RECURRENCE_KEY: Record<string, string> = { daily: "daily", weekly: "weekly", monthly: "monthly" };

/* --------------------------------------------------------------------------
   Day timeline — hours are the axis. Every block sits at its real due time.
   -------------------------------------------------------------------------- */
type DayBlock = { key: string; kind: "todo" | "reminder"; id: number; title: string; minutes: number; done: boolean; sub: string };
type PlacedBlock = DayBlock & { col: number; colCount: number };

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
}) {
  const { date, todos, reminders, now, tr, n } = props;
  const blocks: DayBlock[] = [];
  for (const td of todos) {
    if (!td.due_at) continue;
    blocks.push({ key: `t${td.id}`, kind: "todo", id: td.id, title: td.title, minutes: minutesOfDay(new Date(td.due_at)), done: td.status === "done", sub: "" });
  }
  for (const r of reminders) {
    blocks.push({
      key: `r${r.id}`, kind: "reminder", id: r.id, title: r.text, minutes: minutesOfDay(new Date(r.due_at)),
      done: r.status === "done", sub: r.recurrence === "once" ? tr("oneTime") : tr(RECURRENCE_KEY[r.recurrence] || r.recurrence),
    });
  }
  blocks.sort((a, b) => a.minutes - b.minutes || (a.kind === "reminder" ? -1 : 1));

  // A block is ~70px tall at 60px/hour, so it visually covers ~45 minutes.
  // Blocks in the same connected cluster that would overlap share the row in
  // equal columns; separate clusters use the full width.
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
  const totalH = (endH - startH) * HOUR_PX;
  const hourLabels = Array.from({ length: endH - startH + 1 }, (_, i) => startH + i);
  const slotHours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const nowMinutes = minutesOfDay(now);
  const showNow = isSameDay(now, date) && nowMinutes >= startH * 60 && nowMinutes <= endH * 60;

  return (
    <div className="tl" style={{ "--hour": `${HOUR_PX}px` } as CSSProperties} role="group" aria-label={tr("timelineAria")}>
      <div className="tl-hours" style={{ height: totalH }} aria-hidden="true">
        {hourLabels.map((h) => (
          <span key={h} className="tl-hour num" style={{ top: (h - startH) * HOUR_PX }}>{n(minutesToClock(h * 60))}</span>
        ))}
      </div>
      <div className="tl-grid" style={{ height: totalH }}>
        {slotHours.map((h) => (
          <button
            key={h}
            type="button"
            className="tl-slot"
            style={{ top: (h - startH) * HOUR_PX }}
            aria-label={`${tr("addAtHour")} ${n(minutesToClock(h * 60))}`}
            onClick={() => props.onSlot(h)}
          >
            <span><Icon name="plus" size={13} />{tr("addAtHour")} {n(minutesToClock(h * 60))}</span>
          </button>
        ))}
        {placed.map((b) => (
          <button
            key={b.key}
            type="button"
            className={`tl-block ${b.kind === "reminder" ? "coral has-ico" : ""} ${b.done ? "done" : ""}`}
            style={{
              top: ((b.minutes - startH * 60) / 60) * HOUR_PX,
              insetInlineStart: `calc(${(b.col / b.colCount) * 100}% + 2px)`,
              width: `calc(${100 / b.colCount}% - 4px)`,
            }}
            onClick={() => {
              if (b.kind === "todo") {
                const item = todos.find((x) => x.id === b.id);
                if (item) props.onTodo(item);
              } else {
                const item = reminders.find((x) => x.id === b.id);
                if (item) props.onReminder(item);
              }
            }}
          >
            <span className="blk-title">{b.title}</span>
            <span className="blk-meta">
              <span className="num">{n(minutesToClock(b.minutes))}</span>
              {b.sub ? ` · ${b.sub}` : ""}
              {b.done ? ` · ${tr("done")}` : ""}
            </span>
            {b.kind === "reminder" ? <Icon name="bell" size={15} className="blk-ico" /> : null}
          </button>
        ))}
        {showNow ? (
          <div className="tl-now" style={{ top: ((nowMinutes - startH * 60) / 60) * HOUR_PX }}>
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
   Team week strip — the seven days of the shown week with real reminder dots.
   -------------------------------------------------------------------------- */
export function TeamWeekStrip(props: {
  days: Date[];
  selected: Date;
  reminders: Reminder[];
  today: Date;
  lang: string;
  calendar: CalendarSystem;
  n: N;
  onPick: (day: Date) => void;
}) {
  const { days, reminders, today, lang, calendar, n } = props;
  return (
    <div className="tw-strip">
      {days.map((day) => {
        const count = reminders.filter((r) => isSameDay(new Date(r.due_at), day)).length;
        const sel = isSameDay(day, props.selected);
        return (
          <button
            key={day.getTime()}
            type="button"
            className={`tw-day ${isSameDay(day, today) ? "today" : ""} ${sel ? "sel" : ""} ${count ? "has-rem" : ""}`}
            aria-label={dayLabel(day, lang, calendar, n)}
            aria-pressed={sel}
            onClick={() => props.onPick(day)}
          >
            <span>{weekdayShort(day, lang)}</span>
            <b>{n(dayNumber(day, calendar))}</b>
            <span className="tw-dots">{Array.from({ length: Math.min(3, count) }).map((_, i) => <i key={i} />)}</span>
          </button>
        );
      })}
    </div>
  );
}
