import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type TouchEvent as ReactTouchEvent } from "react";
import { api } from "./api";
import { AppSkeleton, Badge, Button, Card, DonutChart, Drawer, Empty, ErrorBox, Field, IconButton, LineChart, RevealText, SectionTitle } from "./components";
import { HeroDeck } from "./heroDeckView";
import type { HeroCard } from "./heroDeck";
import {
  addDays, dayLabel, dayNumber, isSameDay, minutesOfDay, minutesToClock, monthCells, monthOf, monthTitle,
  relativeDayLabel, shiftMonth, startOfDay, startOfWeek, weekDates, weekRangeLabel, weekStartsOnFor, weekdayLong, weekdayShort,
  type CalendarSystem,
} from "./date";
import { defaultSettings, formatNumber, isRtl, t } from "./i18n";
import { Icon, type IconName } from "./icons";
import { applyTelegramTheme, getInitData, haptic, openBotLink } from "./telegram";
import { impColor, impKey, IMP_COLORS } from "./importance";
import type { Group, GroupItem, GroupMember, Lang, Me, Reminder, Section, Settings, Tab, Table, TableEntry, TableResult, TableRule, Todo } from "./types";
import { DayTimeline, MonthPlanner, TeamWeekStrip, WeekPlanner } from "./views";

type Notice = { kind: "ok" | "err"; text: string; action?: { label: string; run: () => void | Promise<void> } } | null;
type ConfirmState = {
  title: string; body?: string; confirmLabel: string; cancelLabel: string; tone: "danger" | "primary";
  run: () => void | Promise<void>;
} | null;
type AnimDir = "next" | "prev";
const TAB_ORDER: Tab[] = ["personal", "group", "messages", "support"];
// Little candy burst when a task is ticked off.
const BURST_DOTS: { x: number; y: number; c: string }[] = [
  { x: 0, y: -34, c: "var(--violet)" }, { x: 26, y: -22, c: "var(--butter)" }, { x: -26, y: -22, c: "var(--mint)" },
  { x: 32, y: 2, c: "var(--rose-marker)" }, { x: -32, y: 2, c: "var(--violet-bright)" }, { x: 18, y: 24, c: "var(--butter)" },
  { x: -18, y: 24, c: "var(--mint)" }, { x: 0, y: -44, c: "var(--rose-marker)" },
];
// Bigger confetti for the "all done today" moment.
const CELEBRATE_DOTS: { x: number; y: number; c: string; d: number }[] = [
  { x: -96, y: -74, c: "var(--violet)", d: 0 }, { x: 92, y: -80, c: "var(--butter)", d: 0.04 }, { x: -118, y: 6, c: "var(--mint)", d: 0.02 },
  { x: 118, y: -8, c: "var(--rose-marker)", d: 0.06 }, { x: -84, y: 82, c: "var(--butter)", d: 0.08 }, { x: 88, y: 76, c: "var(--violet-bright)", d: 0.03 },
  { x: -40, y: -112, c: "var(--rose-marker)", d: 0.1 }, { x: 36, y: -114, c: "var(--mint)", d: 0.0 }, { x: 0, y: 108, c: "var(--violet)", d: 0.07 },
  { x: -132, y: -44, c: "var(--violet-bright)", d: 0.09 }, { x: 134, y: 44, c: "var(--butter)", d: 0.05 }, { x: 60, y: 102, c: "var(--rose-marker)", d: 0.11 },
];
type Tr = (key: string) => string;
type N = (value: number | string) => string;
type PersonalView = "day" | "week" | "month";

type QuickState = {
  mode: "new" | "edit";
  type: "todo" | "reminder";
  id?: number;
  title: string;
  notes: string;
  date: string; // YYYY-MM-DD, local
  time: string; // HH:MM, local; empty means "no time" for a task
  recurrence: Reminder["recurrence"];
  status?: Reminder["status"];
  delayCustomOpen?: boolean; // missed task: the custom delay picker is open
  delayCustom?: string; // datetime-local value for the custom delay
};

type TeamItemSheet = {
  mode: "new" | "edit";
  id?: number;
  title: string;
  notes: string;
  date: string; // YYYY-MM-DD, local
  time: string; // HH:MM, local
  importance: number; // 1..5 (colour tag)
};

const PRESET_STARS = [50, 100, 250, 500];
// Monochrome palette for sections / avatars (all dark enough for white labels; colour lives only in the importance tag).
// Sections keep real colours (the one place the user picks a hue besides the importance tags).
const SECTION_COLORS = ["#6c5ce7", "#e39a20", "#e8556f", "#3d8bfd", "#17a595", "#ef7f3f"];
const AVATAR_COLORS = ["#262626", "#3c3c3c", "#181818", "#525252", "#707070", "#2e2e2e"];
const THEME_SWATCH: Record<"light" | "dark", { bg: string; ink: string }> = {
  light: { bg: "#e4e4e4", ink: "#181818" },
  dark: { bg: "#262626", ink: "#fafafa" },
};
const TABLE_TYPES = ["tasks", "goals", "habits", "swot", "custom"] as const;
const PERIODS = ["daily", "weekly", "monthly"] as const;
const TYPE_KEY: Record<string, string> = { tasks: "typeTasks", goals: "typeGoals", habits: "typeHabits", swot: "typeSwot", custom: "typeCustom" };
const PERIOD_KEY: Record<string, string> = { daily: "daily", weekly: "weekly", monthly: "monthly" };
const RECURRENCE_KEY: Record<string, string> = { daily: "daily", weekly: "weekly", monthly: "monthly" };
const STATUS_KEY: Record<string, string> = { scheduled: "statusScheduled", sent: "statusSent", done: "statusDone", snoozed: "statusSnoozed", failed: "statusFailed" };
const MAX_STARS = 100000;
// Ready-made choices for the planning sheet so a task/reminder can be added in one tap.
const TASK_PRESETS = ["presetMeeting", "presetDeepWork", "presetReview", "presetFollowUp", "presetExercise", "presetStudy", "presetShopping", "presetRest"] as const;
const REMINDER_PRESETS = ["presetStandup", "presetMedicine", "presetWater", "presetLunch", "presetBill", "presetCallFamily", "presetReport", "presetSleep"] as const;
const TIME_PRESETS: { key: string; time: string }[] = [
  { key: "timeMorning", time: "09:00" },
  { key: "timeNoon", time: "12:00" },
  { key: "timeAfternoon", time: "15:00" },
  { key: "timeEvening", time: "18:00" },
  { key: "timeNight", time: "21:00" },
];
const TABLE_TEMPLATES: { key: string; titleKey: string; table_type: Table["table_type"]; period: Table["period"] }[] = [
  { key: "tplHabits", titleKey: "tplHabitsTitle", table_type: "habits", period: "daily" },
  { key: "tplTasks", titleKey: "tplTasksTitle", table_type: "tasks", period: "weekly" },
  { key: "tplGoals", titleKey: "tplGoalsTitle", table_type: "goals", period: "monthly" },
  { key: "tplSwot", titleKey: "tplSwotTitle", table_type: "swot", period: "monthly" },
];

function num(v: string, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function pad2(v: number) {
  return String(v).padStart(2, "0");
}
/** localStorage can throw inside restricted in-app webviews; never let that blank the app. */
function readStore(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStore(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the setting just won't persist */
  }
}
function dateInputValue(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function timeInputValue(d: Date) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
/** Local date + time fields -> ISO instant, or null when the time is empty. */
function localIso(date: string, time: string): string | null {
  if (!time) return null;
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  if (!y || !m || !d || Number.isNaN(hh) || Number.isNaN(mm)) return null;
  return new Date(y, m - 1, d, hh, mm, 0, 0).toISOString();
}
function parseJson(text: string): unknown {
  if (!text.trim()) return undefined;
  return JSON.parse(text);
}
function download(name: string, content: string) {
  const blob = new Blob([content], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
function defaultReminderTime(dateStr: string): string {
  const nowD = new Date();
  if (dateStr === dateInputValue(nowD)) {
    const next = new Date(nowD);
    next.setHours(nowD.getHours() + 1, 0, 0, 0);
    return timeInputValue(next);
  }
  return "09:00";
}
function roleKey(role?: string) {
  return role === "owner" ? "owner" : role === "co_leader" ? "coLeader" : "member";
}
/** ISO instant -> value for <input type="datetime-local"> in local time. */
function toLocalInput(d: Date) {
  return `${dateInputValue(d)}T${timeInputValue(d)}`;
}
/** A task is missed when it is still open after its time has passed. */
function isMissedTodo(todo: Todo | undefined, nowMs: number) {
  return !!todo && todo.status === "open" && !!todo.due_at && new Date(todo.due_at).getTime() < nowMs;
}
/** Delay presets for a missed task: how long from now to push it. */
const DELAY_PRESETS: { key: string; ms: number }[] = [
  { key: "delay1h", ms: 60 * 60 * 1000 },
  { key: "delay3h", ms: 3 * 60 * 60 * 1000 },
  { key: "delay6h", ms: 6 * 60 * 60 * 1000 },
  { key: "delay1d", ms: 24 * 60 * 60 * 1000 },
];

const filterDay = (iso: string | null | undefined, day: Date) => !!iso && isSameDay(new Date(iso), day);
const byDue = (a: { due_at: string | null }, b: { due_at: string | null }) => {
  const av = a.due_at ? new Date(a.due_at).getTime() : Number.MAX_SAFE_INTEGER;
  const bv = b.due_at ? new Date(b.due_at).getTime() : Number.MAX_SAFE_INTEGER;
  return av - bv;
};

export default function App() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [burst, setBurst] = useState<{ id: number; key: number } | null>(null);
  const [tabDir, setTabDir] = useState<AnimDir>("next");
  const [viewDir, setViewDir] = useState<AnimDir>("next");
  const [celebrate, setCelebrate] = useState(false);
  const touchRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>("personal");
  const [showSettings, setShowSettings] = useState(false);
  const [onboarding, setOnboarding] = useState(() => readStore("twm_onboarded") !== "1");
  const [persianDigits, setPersianDigits] = useState(() => {
    const stored = readStore("persianDigits");
    return stored === null ? true : stored === "1";
  });
  const [now, setNow] = useState(() => new Date());

  const [sections, setSections] = useState<Section[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [todos, setTodos] = useState<Todo[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);

  const [selectedTableId, setSelectedTableId] = useState<number | null>(null);
  const [tableEntries, setTableEntries] = useState<TableEntry[]>([]);
  const [tableResult, setTableResult] = useState<TableResult | null>(null);
  const [resultPeriod, setResultPeriod] = useState("");

  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [groupItems, setGroupItems] = useState<GroupItem[]>([]);
  const [teamFilter, setTeamFilter] = useState<number | "all">("all");
  const [teamItemSheet, setTeamItemSheet] = useState<TeamItemSheet | null>(null);

  const [busy, setBusy] = useState<string | null>(null);

  const [selectedDate, setSelectedDate] = useState<Date>(() => startOfDay(new Date()));
  const [personalView, setPersonalView] = useState<PersonalView>("day");
  const [weekAnchor, setWeekAnchor] = useState<Date>(() => startOfDay(new Date()));
  const [monthAnchor, setMonthAnchor] = useState<{ year: number; month: number } | null>(null);
  const [teamWeekAnchor, setTeamWeekAnchor] = useState<Date>(() => startOfDay(new Date()));
  const [teamDay, setTeamDay] = useState<Date>(() => startOfDay(new Date()));
  const [quick, setQuick] = useState<QuickState | null>(null);
  const [groupMode, setGroupMode] = useState<"create" | "join" | null>(null);

  const [sectionForm, setSectionForm] = useState({ name: "", color: SECTION_COLORS[0] });
  const [tableForm, setTableForm] = useState({ title: "", table_type: "custom" as Table["table_type"], period: "weekly" as Table["period"], section_id: "" });
  const [rulesText, setRulesText] = useState("{}");
  const [entryForm, setEntryForm] = useState({ name: "", weight: "1", score: "", description: "" });
  const [groupForm, setGroupForm] = useState({ name: "" });
  const [joinToken, setJoinToken] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [stars, setStars] = useState(100);
  const [customStars, setCustomStars] = useState("100");
  const [settingsDraft, setSettingsDraft] = useState<Settings>(defaultSettings());

  const lang: Lang = (settingsDraft.language || me?.settings.language || "en") as Lang;
  const tr: Tr = (key: string) => t(lang, key);
  const rtl = isRtl(lang);
  const n: N = (value: number | string) => formatNumber(value, lang, persianDigits);
  const calendar = (settingsDraft.calendar || "gregorian") as CalendarSystem;
  const prevIcon: IconName = rtl ? "chevronRight" : "chevronLeft";
  const nextIcon: IconName = rtl ? "chevronLeft" : "chevronRight";
  const pctSign = lang === "fa" ? "٪" : "%";
  const weekStartsOn = weekStartsOnFor(lang);
  const today = startOfDay(now);
  // The works, as cards for the WebGL hero deck on the welcome screen.
  const heroCards = useMemo<HeroCard[]>(() => [
    { title: t(lang, "heroToday"), hint: t(lang, "heroHintToday"), kind: "today" },
    { title: t(lang, "heroWeek"), hint: t(lang, "heroHintWeek"), kind: "week" },
    { title: t(lang, "heroTeam"), hint: t(lang, "heroHintTeam"), kind: "team" },
    { title: t(lang, "heroReminders"), hint: t(lang, "heroHintReminders"), kind: "reminders" },
    { title: t(lang, "heroTables"), hint: t(lang, "heroHintTables"), kind: "tables" },
    { title: t(lang, "heroFocus"), hint: t(lang, "heroHintFocus"), kind: "focus" },
  ], [lang]);
  const [heroIdx, setHeroIdx] = useState(0);
  const onHeroCard = useCallback((i: number) => setHeroIdx(i), []);

  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = rtl ? "rtl" : "ltr"; }, [lang, rtl]);
  useEffect(() => { applyTelegramTheme(settingsDraft.theme); }, [settingsDraft.theme]);
  useEffect(() => { writeStore("persianDigits", persianDigits ? "1" : "0"); }, [persianDigits]);
  useEffect(() => { if (notice) { const id = setTimeout(() => setNotice(null), notice.action ? 6500 : 2600); return () => clearTimeout(id); } }, [notice]);
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(id); }, []);
  useEffect(() => { setMonthAnchor(null); }, [calendar]);
  useEffect(() => {
    if (!quick && !showSettings && !confirm && !teamItemSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirm) setConfirm(null);
      else if (quick) setQuick(null);
      else if (teamItemSheet) setTeamItemSheet(null);
      else setShowSettings(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [quick, showSettings, confirm, teamItemSheet]);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const initData = getInitData();
      const host = window.location.hostname;
      const localPreview = host === "localhost" || host === "127.0.0.1";
      if (!initData && !localPreview) {
        setError(tr("signInError"));
        setLoading(false);
        return;
      }
      // One round-trip: the profile and every list are fetched in parallel (previously /api/me ran first).
      const [meRes, sec, tabls, tds, grps, rems] = await Promise.all([api.me(), api.sections(), api.tables(), api.todos(), api.groups(), api.reminders()]);
      setMe(meRes);
      setSettingsDraft({ ...defaultSettings(), ...meRes.settings });
      setSections(sec || []);
      setTables(tabls || []);
      setTodos(tds || []);
      setGroups(grps || []);
      setReminders(rems || []);
      if (tabls?.[0]) setSelectedTableId((cur) => cur ?? tabls[0].id);
      if (grps?.[0]) setSelectedGroupId((cur) => cur ?? grps[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("error"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadAll(); }, []);

  async function loadTableDetails(id: number) {
    try {
      setTableEntries([]);
      setTableResult(null);
      const [entries, result] = await Promise.all([api.tableEntries(id, resultPeriod || undefined), api.tableResult(id, resultPeriod || undefined).catch(() => null)]);
      setTableEntries(entries || []);
      setTableResult(result);
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : tr("error") });
    }
  }
  useEffect(() => { if (selectedTableId) void loadTableDetails(selectedTableId); }, [selectedTableId, resultPeriod]);
  useEffect(() => { setInviteLink(""); }, [selectedGroupId]);

  async function refreshMe() {
    try {
      const fresh = await api.me();
      setMe(fresh);
      setSettingsDraft((d) => ({ ...d, supporter_badge: fresh.settings.supporter_badge }));
    } catch {
      // Badge refresh is best-effort; keep the current screen if it fails.
    }
  }

  async function loadGroupDetails(id: number) {
    try {
      setMembers([]);
      setGroupItems([]);
      const [m, items] = await Promise.all([api.groupMembers(id), api.groupItems(id)]);
      setMembers(m || []);
      setGroupItems(items || []);
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : tr("error") });
    }
  }
  useEffect(() => { if (selectedGroupId) void loadGroupDetails(selectedGroupId); }, [selectedGroupId]);
  useEffect(() => { setTeamFilter("all"); }, [selectedGroupId]);

  async function run<T>(key: string, fn: () => Promise<T>, ok?: string): Promise<T | undefined> {
    setBusy(key);
    try {
      const r = await fn();
      if (ok) { setNotice({ kind: "ok", text: ok }); haptic("success"); }
      return r;
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : tr("error") });
      haptic("error");
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  /** Styled confirm sheet (replaces window.confirm for destructive actions). */
  function askConfirm(opts: { title: string; body?: string; confirmLabel?: string; tone?: "danger" | "primary"; run: () => void | Promise<void> }) {
    haptic("impact");
    setNotice(null); // a stale toast would float over the confirm sheet
    setConfirm({ title: opts.title, body: opts.body, confirmLabel: opts.confirmLabel || tr("delete"), cancelLabel: tr("cancel"), tone: opts.tone || "danger", run: opts.run });
  }

  function switchTab(id: Tab) {
    if (id === tab) return;
    setTabDir(TAB_ORDER.indexOf(id) >= TAB_ORDER.indexOf(tab) ? "next" : "prev");
    setTab(id);
    haptic("select");
  }

  function switchPersonalView(v: PersonalView) {
    if (v === personalView) return;
    const order: PersonalView[] = ["day", "week", "month"];
    setViewDir(order.indexOf(v) >= order.indexOf(personalView) ? "next" : "prev");
    setPersonalView(v);
    if (v === "week") setWeekAnchor(selectedDate);
    haptic("select");
  }

  /** Step the visible calendar (day / week / month) and slide in from the right direction. */
  function stepCalendar(delta: number) {
    setViewDir(delta > 0 ? "next" : "prev");
    haptic("select");
    if (personalView === "day") setSelectedDate(addDays(selectedDate, delta));
    else if (personalView === "week") setWeekAnchor(addDays(weekStart, 7 * delta));
    else setMonthAnchor(shiftMonth(monthView.year, monthView.month, delta));
  }

  function onSwipeStart(e: ReactTouchEvent) {
    const t = e.touches[0];
    if (t) touchRef.current = { x: t.clientX, y: t.clientY, t: Date.now() };
  }

  function onSwipeEnd(e: ReactTouchEvent) {
    const s = touchRef.current;
    touchRef.current = null;
    const t = e.changedTouches[0];
    if (!s || !t) return;
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    // Horizontal swipe only: far enough sideways, clearly not a vertical scroll, quick enough.
    if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.8 || Date.now() - s.t > 700) return;
    stepCalendar(dx < 0 ? 1 : -1); // swipe left = next
  }

  /** Toast with an Undo button: run the restore callback if the user taps it. */
  function offerUndo(text: string, restore: () => Promise<void>) {
    haptic("warn");
    setNotice({
      kind: "ok", text, action: {
        label: tr("undo"),
        run: async () => {
          try {
            setNotice(null);
            await restore();
            haptic("success");
            setNotice({ kind: "ok", text: tr("restored") });
          } catch (e) {
            haptic("error");
            setNotice({ kind: "err", text: e instanceof Error ? e.message : tr("error") });
          }
        },
      },
    });
  }

  async function saveSettings(patch?: Partial<Settings>, markOnboarded = false) {
    const body = { ...settingsDraft, ...patch };
    const res = await run("settings", () => api.patchSettings(body), tr("saved"));
    if (res) {
      const merged = { ...settingsDraft, ...res.settings };
      setSettingsDraft(merged);
      setMe((m) => (m ? { ...m, settings: { ...m.settings, ...merged } } : m));
      applyTelegramTheme(merged.theme);
      if (markOnboarded) {
        writeStore("twm_onboarded", "1");
        setOnboarding(false);
        await seedTutorialTask(merged.language || lang);
      }
    }
  }

  /** First run: drop one friendly starter task on today's timeline so a new customer learns by doing. */
  async function seedTutorialTask(forLang: Lang) {
    if (readStore("twm_tutorial_v1") === "1") return;
    try {
      const n0 = new Date();
      const at = (dayOffset: number, hour: number) => new Date(n0.getFullYear(), n0.getMonth(), n0.getDate() + dayOffset, hour, 0, 0, 0);
      let due: Date;
      if (n0.getHours() < 9) due = at(0, 9);
      else if (n0.getHours() < 21) due = at(0, n0.getHours() + 1);
      else due = at(1, 9);
      const created = await api.createTodo({
        title: t(forLang, "tutorialTitle"),
        notes: t(forLang, "tutorialNotes"),
        due_at: due.toISOString(),
        priority: "medium",
        status: "open",
      });
      setTodos((v) => [...v, created]);
      writeStore("twm_tutorial_v1", "1");
      setNotice({ kind: "ok", text: t(forLang, "tutorialAdded") });
    } catch {
      /* the app is fully usable without the starter task */
    }
  }

  function closeSettings() {
    setShowSettings(false);
    if (me) setSettingsDraft({ ...defaultSettings(), ...me.settings });
  }

  /** One-tap toggle for bot-chat notifications (optimistic, saved immediately). */
  async function toggleNotifications(checked: boolean) {
    const prev = settingsDraft.notifications_enabled;
    setSettingsDraft((d) => ({ ...d, notifications_enabled: checked }));
    haptic("select");
    const res = await run("notify", () => api.patchSettings({ notifications_enabled: checked }), checked ? tr("notifyOnToast") : tr("notifyOffToast"));
    if (res) {
      setMe((m) => (m ? { ...m, settings: { ...m.settings, notifications_enabled: checked } } : m));
    } else {
      setSettingsDraft((d) => ({ ...d, notifications_enabled: prev }));
    }
  }

  /* ---------------------------------------------------------------- quick sheet */
  function openNew(type: "todo" | "reminder", dateStr: string, time?: string) {
    haptic("tap");
    setQuick({
      mode: "new", type, title: "", notes: "", date: dateStr,
      time: time ?? (type === "reminder" ? defaultReminderTime(dateStr) : ""),
      recurrence: "once",
    });
  }
  function openTodo(todo: Todo) {
    haptic("tap");
    const d = todo.due_at ? new Date(todo.due_at) : null;
    setQuick({
      mode: "edit", type: "todo", id: todo.id, title: todo.title, notes: todo.notes || "",
      date: dateInputValue(d || selectedDate), time: d ? timeInputValue(d) : "", recurrence: "once",
      delayCustomOpen: false, delayCustom: "",
    });
  }
  function openReminder(r: Reminder) {
    haptic("tap");
    const d = new Date(r.due_at);
    setQuick({
      mode: "edit", type: "reminder", id: r.id, title: r.text, notes: "",
      date: dateInputValue(d), time: timeInputValue(d), recurrence: r.recurrence, status: r.status,
    });
  }

  async function toggleTodo(todo: Todo) {
    const next = todo.status === "done" ? "open" : "done";
    const updated = await run(`todo-${todo.id}`, () => api.patchTodo(todo.id, { status: next }));
    if (updated) {
      setTodos((v) => v.map((x) => (x.id === todo.id ? { ...x, ...updated } : x)));
      if (next === "done") {
        haptic("success");
        const key = Date.now();
        setBurst({ id: todo.id, key });
        window.setTimeout(() => setBurst((b) => (b && b.key === key ? null : b)), 700);
        // Last task of today? Celebrate.
        if (todo.due_at && isSameDay(new Date(todo.due_at), today)) {
          const todays = todos.filter((x) => x.due_at && isSameDay(new Date(x.due_at), today));
          if (todays.length > 0 && todays.every((x) => x.id === todo.id || x.status === "done")) {
            setCelebrate(true);
            haptic("success");
            window.setTimeout(() => setCelebrate(false), 2800);
          }
        }
      } else {
        haptic("tap");
      }
    }
  }

  /** Missed task: push its time to `newDue`, keep the open sheet in sync, offer Undo. */
  async function delayTodo(todo: Todo, newDue: Date) {
    const prev = todo.due_at ? new Date(todo.due_at) : null;
    const updated = await run("delay", () => api.patchTodo(todo.id, { due_at: newDue.toISOString() }));
    if (!updated) return;
    setTodos((v) => v.map((x) => (x.id === todo.id ? { ...x, ...updated } : x)));
    setQuick((q) => (q && q.type === "todo" && q.id === todo.id ? { ...q, date: dateInputValue(newDue), time: timeInputValue(newDue), delayCustomOpen: false, delayCustom: "" } : q));
    haptic("success");
    const when = `${isSameDay(newDue, today) ? tr("today") : dayLabel(newDue, lang, calendar, n)} · ${n(timeInputValue(newDue))}`;
    offerUndo(tr("delayedTo").replace("{time}", when), async () => {
      const restored = await api.patchTodo(todo.id, { due_at: (prev ?? newDue).toISOString() });
      setTodos((v) => v.map((x) => (x.id === todo.id ? { ...x, ...restored } : x)));
      if (prev) setQuick((q) => (q && q.type === "todo" && q.id === todo.id ? { ...q, date: dateInputValue(prev), time: timeInputValue(prev) } : q));
    });
  }

  async function saveQuick() {
    if (!quick || !quick.title.trim()) return;
    const title = quick.title.trim();
    const due = localIso(quick.date, quick.time);
    if (quick.type === "todo") {
      if (quick.mode === "edit") {
        const current = todos.find((x) => x.id === quick.id);
        if (current?.due_at && !quick.time) {
          setNotice({ kind: "err", text: tr("timeNeededTodo") });
          return;
        }
      }
      if (quick.mode === "new") {
        const created = await run("quick", () => api.createTodo({ title, notes: quick.notes.trim() || undefined, due_at: due, priority: "medium", status: "open" }), tr("saved"));
        if (created) {
          setTodos((v) => [...v, created]);
          setQuick(null);
        }
      } else {
        const id = quick.id as number;
        const updated = await run("quick", () => api.patchTodo(id, { title, notes: quick.notes.trim(), ...(due ? { due_at: due } : {}) }), tr("saved"));
        if (updated) {
          setTodos((v) => v.map((x) => (x.id === id ? { ...x, ...updated } : x)));
          setQuick(null);
        }
      }
      return;
    }
    if (!due) {
      setNotice({ kind: "err", text: tr("timeNeeded") });
      return;
    }
    if (quick.mode === "new") {
      const created = await run("quick", () => api.createReminder({ text: title, due_at: due, recurrence: quick.recurrence, timezone: settingsDraft.timezone || "UTC" }), tr("saved"));
      if (created) {
        setReminders((v) => [created, ...v]);
        setQuick(null);
      }
    } else {
      const id = quick.id as number;
      const updated = await run("quick", () => api.patchReminder(id, { text: title, due_at: due, recurrence: quick.recurrence }), tr("saved"));
      if (updated) {
        setReminders((v) => v.map((x) => (x.id === id ? { ...x, ...updated } : x)));
        setQuick(null);
      }
    }
  }

  async function deleteQuick() {
    if (!quick || quick.mode !== "edit" || quick.id == null) return;
    const id = quick.id;
    if (quick.type === "todo") {
      const todo = todos.find((x) => x.id === id);
      const ok = await run("quick", async () => { await api.deleteTodo(id); return true; });
      if (ok) {
        setTodos((v) => v.filter((x) => x.id !== id));
        setQuick(null);
        if (todo) offerUndo(tr("deleted"), async () => {
          const created = await api.createTodo({ title: todo.title, notes: todo.notes || "", due_at: todo.due_at, priority: todo.priority, status: todo.status, section_id: todo.section_id ?? undefined });
          setTodos((v) => [...v, created]);
        });
      }
    } else {
      const rem = reminders.find((x) => x.id === id);
      const ok = await run("quick", async () => { await api.deleteReminder(id); return true; });
      if (ok) {
        setReminders((v) => v.filter((x) => x.id !== id));
        setQuick(null);
        if (rem) offerUndo(tr("deleted"), async () => {
          const created = await api.createReminder({ text: rem.text, due_at: rem.due_at, recurrence: rem.recurrence, timezone: rem.timezone, group_id: rem.group_id ?? undefined, target_user_id: rem.target_user_id ?? undefined });
          setReminders((v) => [created, ...v]);
        });
      }
    }
  }

  async function quickReminderDone() {
    if (!quick || quick.type !== "reminder" || quick.id == null) return;
    const id = quick.id;
    const updated = await run("quick", () => api.patchReminder(id, { status: "done" }), tr("saved"));
    if (updated) {
      setReminders((v) => v.map((x) => (x.id === id ? { ...x, ...updated } : x)));
      setQuick(null);
    }
  }

  /* ---------------------------------------------------------------- sections & tables */
  async function createSection() {
    if (!sectionForm.name.trim()) return;
    const created = await run("add-section", () => api.createSection({ name: sectionForm.name.trim(), color: sectionForm.color }), tr("saved"));
    if (created) {
      setSections((v) => [...v, created]);
      setSectionForm({ name: "", color: SECTION_COLORS[(sections.length + 1) % SECTION_COLORS.length] });
    }
  }

  function deleteSection(id: number) {
    askConfirm({
      title: tr("deleteSectionTitle"), body: tr("deleteSectionBody"),
      run: async () => {
        const ok = await run(`del-sec-${id}`, async () => { await api.deleteSection(id); return true; }, tr("deleted"));
        if (ok) setSections((v) => v.filter((x) => x.id !== id));
      },
    });
  }

  async function createTable() {
    if (!tableForm.title.trim()) return;
    const created = await run("add-table", () => api.createTable({
      title: tableForm.title.trim(), table_type: tableForm.table_type, period: tableForm.period,
      section_id: tableForm.section_id ? Number(tableForm.section_id) : undefined,
    }), tr("saved"));
    if (created) {
      setTables((v) => [...v, created]);
      setTableForm({ title: "", table_type: "custom", period: "weekly", section_id: "" });
      setRulesText(JSON.stringify(created.rule || {}, null, 2));
      setSelectedTableId(created.id);
    }
  }

  function deleteTable(tbl: Table) {
    askConfirm({
      title: tr("deleteTableTitle"), body: `«${tbl.title}» — ${tr("deleteTableBody")}`,
      run: async () => {
        const ok = await run("del-table", async () => { await api.deleteTable(tbl.id); return true; }, tr("deleted"));
        if (ok) {
          setTables((v) => v.filter((x) => x.id !== tbl.id));
          if (selectedTableId === tbl.id) {
            setSelectedTableId(null);
            setTableEntries([]);
            setTableResult(null);
          }
        }
      },
    });
  }

  async function saveRules() {
    if (!selectedTable) return;
    let rules: unknown;
    try {
      rules = parseJson(rulesText);
    } catch {
      setNotice({ kind: "err", text: tr("invalidJson") });
      return;
    }
    const id = selectedTable.id;
    const updated = await run("save-rules", () => api.patchTableRules(id, (rules ?? {}) as TableRule), tr("saved"));
    if (updated) {
      setTables((v) => v.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)));
      await loadTableDetails(id);
    }
  }

  async function addEntry() {
    if (!selectedTable || !entryForm.name.trim()) return;
    const id = selectedTable.id;
    const created = await run("add-entry", () => api.createTableEntry(id, {
      name: entryForm.name.trim(), weight: entryForm.weight || "1", score: entryForm.score || "0", description: entryForm.description,
    }), tr("saved"));
    if (created) {
      setEntryForm({ name: "", weight: "1", score: "", description: "" });
      await loadTableDetails(id);
    }
  }

  function deleteEntry(entry: TableEntry) {
    askConfirm({
      title: tr("deleteEntryTitle"), body: `«${entry.name}» — ${tr("deleteEntryBody")}`,
      run: async () => {
        const ok = await run(`del-entry-${entry.id}`, async () => { await api.deleteEntry(entry.id); return true; }, tr("deleted"));
        if (ok && selectedTable) {
          setTableEntries((v) => v.filter((x) => x.id !== entry.id));
          await loadTableDetails(selectedTable.id);
        }
      },
    });
  }

  /* ---------------------------------------------------------------- team */
  async function createGroup() {
    if (!groupForm.name.trim()) return;
    const g = await run("create-group", () => api.createGroup({ name: groupForm.name.trim() }), tr("saved"));
    if (g) {
      setGroups((v) => [...v, g]);
      setSelectedGroupId(g.id);
      setGroupForm({ name: "" });
      setGroupMode(null);
    }
  }

  async function joinGroup() {
    if (!joinToken.trim()) return;
    const g = await run("join-group", () => api.joinInvite(joinToken.trim()), tr("saved"));
    if (g) {
      setGroups((v) => (v.some((x) => x.id === g.id) ? v : [...v, g]));
      setSelectedGroupId(g.id);
      setJoinToken("");
      setGroupMode(null);
    }
  }

  async function makeInvite() {
    if (!selectedGroup) return;
    const r = await run("invite", () => api.createInvite(selectedGroup.id, { expires_in_hours: 72, max_uses: 50 }), tr("saved"));
    if (r) setInviteLink(r.link);
  }

  /* ---------------------------------------------------------------- team plan items */
  function openNewTeamItem(day: Date) {
    haptic("tap");
    const dateStr = dateInputValue(day);
    setTeamItemSheet({ mode: "new", title: "", notes: "", date: dateStr, time: defaultReminderTime(dateStr), importance: 3 });
  }
  function openEditTeamItem(item: GroupItem) {
    haptic("tap");
    const d = new Date(item.due_at);
    setTeamItemSheet({
      mode: "edit", id: item.id, title: item.title, notes: item.notes || "",
      date: dateInputValue(d), time: timeInputValue(d), importance: Math.max(1, Math.min(5, Number(item.importance) || 3)),
    });
  }
  const sortItems = (list: GroupItem[]) => [...list].sort(byDue);
  async function saveTeamItem() {
    if (!selectedGroup || !teamItemSheet || !teamItemSheet.title.trim()) return;
    const due = localIso(teamItemSheet.date, teamItemSheet.time);
    if (!due) { setNotice({ kind: "err", text: tr("timeNeeded") }); haptic("error"); return; }
    const body = { title: teamItemSheet.title.trim(), notes: teamItemSheet.notes.trim(), due_at: due, importance: teamItemSheet.importance };
    if (teamItemSheet.mode === "new") {
      const created = await run("team-item", () => api.createGroupItem(selectedGroup.id, body), tr("teamItemAdded"));
      if (created) {
        setGroupItems((v) => sortItems([...v, created]));
        // Jump the strip to the day the item landed on so the member sees it immediately.
        const landed = new Date(created.due_at);
        setTeamWeekAnchor(landed); setTeamDay(landed); setTeamFilter("all");
        setTeamItemSheet(null);
      }
    } else if (teamItemSheet.id) {
      const updated = await run("team-item", () => api.patchGroupItem(selectedGroup.id, teamItemSheet.id!, body), tr("saved"));
      if (updated) {
        setGroupItems((v) => sortItems(v.map((x) => (x.id === updated.id ? { ...x, ...updated } : x))));
        const landed = new Date(updated.due_at);
        setTeamWeekAnchor(landed); setTeamDay(landed);
        setTeamItemSheet(null);
      }
    }
  }
  function deleteTeamItem() {
    if (!selectedGroup || !teamItemSheet || !teamItemSheet.id) return;
    const itemId = teamItemSheet.id;
    const groupId = selectedGroup.id;
    setTeamItemSheet(null);
    askConfirm({
      title: tr("deleteTeamItemTitle"), body: tr("deleteTeamItemBody"), confirmLabel: tr("delete"),
      run: async () => {
        const ok = await run("team-item-del", async () => { await api.deleteGroupItem(groupId, itemId); return true; }, tr("deleted"));
        if (ok) setGroupItems((v) => v.filter((x) => x.id !== itemId));
      },
    });
  }

  async function changeMemberRole(groupId: number, userId: number, role: "co_leader" | "member") {
    const updated = await run(`role-${userId}`, () => api.patchMember(groupId, userId, { role }), tr("saved"));
    if (updated) {
      setMembers((v) => v.map((x) => (x.user_id === userId ? { ...x, role: updated.role } : x)));
      // The role I just changed may unlock or lock the leaderboard for myself.
      if (me && userId === me.id) {
        setGroups((v) => v.map((g) => (g.id === groupId ? { ...g, role: updated.role } : g)));
      }
    }
  }

  function removeMember(groupId: number, userId: number) {
    const selfLeave = !!me && me.id === userId;
    askConfirm({
      title: selfLeave ? tr("leaveGroupTitle") : tr("removeMemberTitle"),
      body: selfLeave ? tr("leaveGroupBody") : tr("removeMemberBody"),
      confirmLabel: selfLeave ? tr("leave") : tr("remove"),
      run: async () => {
        const ok = await run(`del-member-${userId}`, async () => { await api.deleteMember(groupId, userId); return true; }, tr("deleted"));
        if (ok) {
          setMembers((v) => v.filter((x) => x.user_id !== userId));
          if (selfLeave) setGroups((v) => v.filter((g) => g.id !== groupId));
        }
      },
    });
  }

  /* ---------------------------------------------------------------- reminders & support */
  async function setReminderStatus(r: Reminder, status: Reminder["status"]) {
    const updated = await run(`rem-${r.id}`, () => api.patchReminder(r.id, { status }), tr("saved"));
    if (updated) setReminders((v) => v.map((x) => (x.id === r.id ? { ...x, ...updated } : x)));
  }

  async function snoozeReminder(r: Reminder) {
    const next = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const updated = await run(`snooze-${r.id}`, () => api.patchReminder(r.id, { due_at: next, status: "snoozed" }), tr("saved"));
    if (updated) setReminders((v) => v.map((x) => (x.id === r.id ? { ...x, ...updated } : x)));
  }

  async function deleteReminder(r: Reminder) {
    const ok = await run(`del-rem-${r.id}`, async () => { await api.deleteReminder(r.id); return true; });
    if (ok) {
      setReminders((v) => v.filter((x) => x.id !== r.id));
      offerUndo(tr("deleted"), async () => {
        const created = await api.createReminder({ text: r.text, due_at: r.due_at, recurrence: r.recurrence, timezone: r.timezone, group_id: r.group_id ?? undefined, target_user_id: r.target_user_id ?? undefined });
        setReminders((v) => [created, ...v]);
      });
    }
  }

  async function exportFile(format: "json" | "csv") {
    const r = await run(`export-${format}`, () => api.exportData(format), tr("download"));
    if (r) download(r.filename || `export.${format}`, r.content);
  }

  async function makeInvoice() {
    const amount = Math.min(MAX_STARS, Math.max(1, Math.floor(stars)));
    const r = await run("invoice", () => api.invoiceLink(amount));
    if (!r?.url) return;
    const tg = (window as unknown as { Telegram?: { WebApp?: { openInvoice?: (url: string, cb?: (s: string) => void) => void; openLink?: (url: string) => void } } }).Telegram?.WebApp;
    if (tg?.openInvoice) {
      tg.openInvoice(r.url, (status) => {
        if (status === "paid") {
          setNotice({ kind: "ok", text: tr("invoicePaid") });
          void refreshMe();
        }
      });
    } else if (tg?.openLink) tg.openLink(r.url);
    else window.open(r.url, "_blank");
  }

  function deleteMe() {
    askConfirm({
      title: tr("dangerTitle"), body: tr("dangerBody"), confirmLabel: tr("deleteMyData"),
      run: async () => {
        const ok = await run("delete-me", async () => { await api.deleteMe(); return true; });
        if (ok) window.location.reload();
      },
    });
  }

  if (loading) {
    return (
      <div className="app">
        <div className="app-col app-main">
          <AppSkeleton label={t(settingsDraft.language, "loading")} />
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="app">
        <div className="app-col" style={{ paddingTop: 90 }}>
          <ErrorBox message={error} retryLabel={t(settingsDraft.language, "retry")} onRetry={() => void loadAll()} />
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------------- derived view data */
  const selectedTable = tables.find((x) => x.id === selectedTableId) || null;
  const selectedGroup = groups.find((x) => x.id === selectedGroupId) || null;
  const isLeader = selectedGroup?.role === "owner" || selectedGroup?.role === "co_leader";
  const trendValues = tableResult?.result?.items?.length
    ? tableResult.result.items.map((e) => Number(e.score || 0) * Number(e.weight || 1))
    : tableEntries.slice(-8).map((e) => Number(e.score || 0));
  const doneCount = todos.filter((x) => x.status === "done").length;
  const isToday = isSameDay(selectedDate, today);

  const dueLabel = (iso: string) => {
    const d = new Date(iso);
    const base = isSameDay(d, today) ? "" : `${dayLabel(d, lang, calendar, n)} · `;
    return `${base}${n(minutesToClock(minutesOfDay(d)))}`;
  };

  async function deleteTodo(todo: Todo) {
    const ok = await run(`del-todo-${todo.id}`, async () => { await api.deleteTodo(todo.id); return true; });
    if (ok) {
      setTodos((v) => v.filter((x) => x.id !== todo.id));
      offerUndo(tr("deleted"), async () => {
        const created = await api.createTodo({ title: todo.title, notes: todo.notes || "", due_at: todo.due_at, priority: todo.priority, status: todo.status, section_id: todo.section_id ?? undefined });
        setTodos((v) => [...v, created]);
      });
    }
  }

  const renderTodoRow = (todo: Todo) => {
    const late = todo.status === "open" && !!todo.due_at && new Date(todo.due_at).getTime() < now.getTime();
    const stepDone = burst?.id === todo.id;
    return (
      <div key={todo.id} className={`task-row ${todo.status === "done" ? "done" : ""}`}>
        <span className="tick-wrap">
          <button
            type="button"
            className={`tick ${todo.status === "done" ? "on" : ""}`}
            aria-label={todo.status === "done" ? tr("markOpen") : tr("markDone")}
            aria-pressed={todo.status === "done"}
            onClick={() => void toggleTodo(todo)}
          >
            <Icon name="check" size={15} />
          </button>
          {stepDone ? (
            <span className="burst" key={burst!.key} aria-hidden="true">
              {BURST_DOTS.map((d, i) => (
                <i key={i} style={{ "--tx": `${d.x}px`, "--ty": `${d.y}px`, background: d.c } as CSSProperties} />
              ))}
            </span>
          ) : null}
        </span>
        <button type="button" className="task-open" onClick={() => openTodo(todo)}>
          <span className="task-title">{todo.title}</span>
          <span className="task-meta">
            {late ? <span className="missed-tag">{tr("missed")}</span> : null}
            <span className={`num ${late ? "late" : ""}`}>{todo.due_at ? dueLabel(todo.due_at) : tr("noTimeSet")}</span>
            {todo.notes ? <span>· {todo.notes}</span> : null}
          </span>
        </button>
        <span className="task-actions">
          <IconButton icon="trash" tone="danger" className="sm" label={`${tr("delete")} ${todo.title}`} onClick={() => void deleteTodo(todo)} />
        </span>
      </div>
    );
  };

  /* ---------------------------------------------------------------- onboarding & settings */
  const onboardingScreen = (
    <div className="welcome">
      <div className="hero">
        <div className="hero-deck-wrap">
          <span className="hero-kicker">{tr("heroKicker")}</span>
          <HeroDeck cards={heroCards} theme={settingsDraft.theme} rtl={rtl} label={tr("heroDeckLabel")} onIndex={onHeroCard} />
        </div>
        <div className="hero-meta">
          <div className="hero-caption" key={heroIdx}>
            <b>{heroCards[heroIdx]?.title}</b>
            <span>{heroCards[heroIdx]?.hint}</span>
          </div>
          <div className="hero-pips" aria-hidden="true">
            {heroCards.map((_, i) => <i key={i} className={i === heroIdx ? "on" : ""} />)}
          </div>
        </div>
      </div>
      <div className="hero-copy">
        <h1><RevealText text={tr("welcomeTitle")} delay={120} /></h1>
        <p style={{ marginTop: 6 }}>{tr("welcomeBody")}</p>
      </div>
      <Field label={tr("language")}>
        <div className="tile-row">
          {(["fa", "en"] as const).map((v) => (
            <button key={v} type="button" className="tile-btn" aria-pressed={settingsDraft.language === v} onClick={() => setSettingsDraft({ ...settingsDraft, language: v })}>
              <Icon name="globe" size={18} />{tr(v === "en" ? "english" : "persian")}
            </button>
          ))}
        </div>
      </Field>
      <Field label={tr("theme")}>
        <div className="tile-row">
          {(["light", "dark"] as const).map((v) => (
            <button key={v} type="button" className="tile-btn" aria-pressed={settingsDraft.theme === v} onClick={() => setSettingsDraft({ ...settingsDraft, theme: v })}>
              <span className="sw" style={{ background: THEME_SWATCH[v].bg }}>
                <Icon name={v === "light" ? "sun" : "moon"} size={15} style={{ color: THEME_SWATCH[v].ink }} />
              </span>
              {tr(v)}
            </button>
          ))}
        </div>
      </Field>
      <Button block onClick={() => void saveSettings(undefined, true)} disabled={busy === "settings"}>
        {busy === "settings" ? tr("loading") : tr("start")}
      </Button>
      <p className="sheet-note" style={{ textAlign: "center", marginTop: -6 }}>{tr("tutorialIntro")}</p>
    </div>
  );

  const settingsSheet = showSettings ? (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) closeSettings(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="sheet-grab" />
        <div className="sheet-head">
          <div>
            <h2 id="settings-title">{tr("settings")}</h2>
            <p className="sheet-sub">{tr("settingsHint")}</p>
          </div>
          <IconButton icon="x" label={tr("close")} onClick={closeSettings} />
        </div>
        <div className="form-grid">
          <Field label={tr("language")}>
            <div className="tile-row">
              {(["fa", "en"] as const).map((v) => (
                <button key={v} type="button" className="tile-btn" aria-pressed={settingsDraft.language === v} onClick={() => setSettingsDraft({ ...settingsDraft, language: v })}>
                  <Icon name="globe" size={18} />{tr(v === "en" ? "english" : "persian")}
                </button>
              ))}
            </div>
          </Field>
          <Field label={tr("theme")}>
            <div className="tile-row">
              {(["light", "dark"] as const).map((v) => (
                <button key={v} type="button" className="tile-btn" aria-pressed={settingsDraft.theme === v} onClick={() => setSettingsDraft({ ...settingsDraft, theme: v })}>
                  <span className="sw" style={{ background: THEME_SWATCH[v].bg }}>
                    <Icon name={v === "light" ? "sun" : "moon"} size={15} style={{ color: THEME_SWATCH[v].ink }} />
                  </span>
                  {tr(v)}
                </button>
              ))}
            </div>
          </Field>
          <div className="sheet-grid">
            <Field label={tr("timezone")}>
              <input value={settingsDraft.timezone} onChange={(e) => setSettingsDraft({ ...settingsDraft, timezone: e.target.value })} placeholder={tr("timezonePlaceholder")} />
            </Field>
            <Field label={tr("calendar")}>
              <select value={settingsDraft.calendar} onChange={(e) => setSettingsDraft({ ...settingsDraft, calendar: e.target.value as "gregorian" | "jalali" })}>
                <option value="gregorian">{tr("gregorian")}</option>
                <option value="jalali">{tr("jalali")}</option>
              </select>
            </Field>
          </div>
          <label className={`notify-row ${settingsDraft.notifications_enabled ? "on" : ""}`}>
            <span className="notify-ic"><Icon name="bell" size={20} /></span>
            <span className="notify-tx"><b>{tr("notifyTitle")}</b><span>{tr("notifyHint")}</span></span>
            <input type="checkbox" checked={settingsDraft.notifications_enabled} onChange={(e) => setSettingsDraft({ ...settingsDraft, notifications_enabled: e.target.checked })} />
          </label>
          <div>
            <label className="check-row">
              <span>{tr("persianDigits")}</span>
              <input type="checkbox" checked={persianDigits} onChange={(e) => setPersianDigits(e.target.checked)} />
            </label>
          </div>
          <div className="row"><Badge tone="muted">{rtl ? tr("rtl") : "LTR"}</Badge><span className="sheet-note">{tr("dataAndPrivacy")}: {tr("support")}</span></div>
          <Button variant="ghost" block onClick={() => { haptic("tap"); setShowSettings(false); setOnboarding(true); }}>
            <Icon name="spark" size={17} />{tr("replayWelcome")}
          </Button>
        </div>
        <div className="sheet-actions">
          <Button block onClick={() => void saveSettings()} disabled={busy === "settings"}>
            <Icon name="check" size={17} />{busy === "settings" ? tr("loading") : tr("save")}
          </Button>
        </div>
      </div>
    </div>
  ) : null;

  /* ---------------------------------------------------------------- personal view */
  const dayTodos = todos.filter((x) => filterDay(x.due_at, selectedDate));
  const dayReminders = reminders.filter((r) => filterDay(r.due_at, selectedDate));

  const upcomingToday: { kind: "todo" | "reminder"; id: number; at: number; title: string }[] = [];
  for (const td of todos) {
    if (td.status !== "done" && td.due_at && isSameDay(new Date(td.due_at), today) && new Date(td.due_at).getTime() > now.getTime()) {
      upcomingToday.push({ kind: "todo", id: td.id, at: new Date(td.due_at).getTime(), title: td.title });
    }
  }
  for (const r of reminders) {
    if (r.status !== "done" && isSameDay(new Date(r.due_at), today) && new Date(r.due_at).getTime() > now.getTime()) {
      upcomingToday.push({ kind: "reminder", id: r.id, at: new Date(r.due_at).getTime(), title: r.text });
    }
  }
  upcomingToday.sort((a, b) => a.at - b.at);
  const nextItem = upcomingToday[0] || null;

  const offTodos = isToday
    ? todos
        .filter((td) => !td.due_at || (td.status === "open" && new Date(td.due_at).getTime() < today.getTime()))
        .sort((a, b) => (a.status === b.status ? byDue(a, b) : a.status === "open" ? -1 : 1))
    : [];
  const allTodos = [...todos].sort((a, b) => (a.status === b.status ? byDue(a, b) : a.status === "open" ? -1 : 1));

  const personalTitle = personalView === "day" ? (isToday ? tr("tabToday") : weekdayLong(selectedDate, lang)) : personalView === "week" ? tr("week") : tr("month");
  const weekStart = startOfWeek(weekAnchor, weekStartsOn);
  const weekDays = weekDates(weekAnchor, weekStartsOn);
  const monthView = monthAnchor ?? monthOf(selectedDate, calendar);
  const weekHeadDays = weekDates(today, weekStartsOn).map((d) => weekdayShort(d, lang));
  const cells = monthCells(monthView.year, monthView.month, calendar, weekStartsOn);
  const todayTodos = todos.filter((x) => x.due_at && isSameDay(new Date(x.due_at), today));
  const todayDone = todayTodos.filter((x) => x.status === "done").length;
  const todayPct = todayTodos.length ? Math.round((todayDone / todayTodos.length) * 100) : 0;
  const nextInMin = nextItem ? Math.max(1, Math.round((nextItem.at - now.getTime()) / 60000)) : 0;

  const personal = (
    <div className="stack" style={{ gap: 0 }}>
      <div className="view-head">
        <div>
          <h1 className="view-title"><RevealText key={personalTitle} text={personalTitle} /></h1>
          <p className="view-sub">{dayLabel(selectedDate, lang, calendar, n)}</p>
        </div>
        <div className="view-head-side">
          <Badge tone="teal"><Icon name="check" size={13} />{tr("todos")} {n(doneCount)}/{n(todos.length)}</Badge>
        </div>
      </div>
      {personalView === "day" && isToday && todayTodos.length > 0 ? (
        <div className="day-progress" role="progressbar" aria-label={tr("todos")} aria-valuemin={0} aria-valuemax={todayTodos.length} aria-valuenow={todayDone}>
          <i style={{ width: `${todayPct}%` }} />
        </div>
      ) : null}
      <div className="seg seg-wrap" role="tablist" aria-label={tr("personal")}>
        {(["day", "week", "month"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={personalView === v}
            onClick={() => switchPersonalView(v)}
          >
            {tr(v)}
          </button>
        ))}
      </div>

      {personalView === "day" ? (
        <div className={`tab-anim slide-${viewDir} calendar-swipe`} key={`day-${selectedDate.getTime()}`} onTouchStart={onSwipeStart} onTouchEnd={onSwipeEnd}>
          <div className="weeknav">
            <button type="button" className="nb" aria-label={tr("yesterday")} onClick={() => stepCalendar(-1)}>
              <Icon name={prevIcon} size={18} />
            </button>
            <button type="button" className="pill" onClick={() => { haptic("tap"); setViewDir(selectedDate.getTime() > today.getTime() ? "prev" : "next"); setSelectedDate(today); }} disabled={isToday}>
              <Icon name="target" size={15} />{tr("today")}
            </button>
            <button type="button" className="nb" aria-label={tr("tomorrow")} onClick={() => stepCalendar(1)}>
              <Icon name={nextIcon} size={18} />
            </button>
          </div>

          {isToday && nextItem ? (
            <button
              type="button"
              className="nextup"
              onClick={() => {
                if (nextItem.kind === "todo") {
                  const item = todos.find((x) => x.id === nextItem.id);
                  if (item) openTodo(item);
                } else {
                  const item = reminders.find((x) => x.id === nextItem.id);
                  if (item) openReminder(item);
                }
              }}
            >
              <span className="nic"><Icon name={nextItem.kind === "todo" ? "clock" : "bell"} size={19} /></span>
              <span className="tx">
                <b>
                  {tr("nextUp")} <span className="num nextup-time">{n(minutesToClock(minutesOfDay(new Date(nextItem.at))))}</span>
                  <span className="nextup-in">{tr("inMinutes").replace("{m}", n(nextInMin))}</span>
                </b>
                <span>{nextItem.title}</span>
              </span>
              <Icon name={nextIcon} size={18} />
            </button>
          ) : null}

          {dayTodos.length === 0 && dayReminders.length === 0 ? (
            <div className="card tl-empty">
              <span className="tl-empty-ic"><Icon name="calendar" size={26} /></span>
              <b>{tr("emptyDayTitle")}</b>
              <span className="tl-empty-sub">{tr("emptyDayHint")}</span>
              <Button size="sm" onClick={() => openNew("todo", dateInputValue(selectedDate), "09:00")}><Icon name="plus" size={15} />{tr("addTodo")}</Button>
            </div>
          ) : null}
          <DayTimeline
            date={selectedDate}
            todos={dayTodos}
            reminders={dayReminders}
            now={now}
            rtl={rtl}
            tr={tr}
            n={n}
            onSlot={(hour) => openNew("todo", dateInputValue(selectedDate), `${pad2(hour)}:00`)}
            onTodo={openTodo}
            onReminder={openReminder}
            onToggleTodo={(todo) => void toggleTodo(todo)}
          />
          <div className="tl-legend">
            <span><i style={{ background: "var(--violet)" }} />{tr("legendTask")}</span>
            <span><i style={{ background: "var(--rose-marker)" }} />{tr("legendReminder")}</span>
            <span><i style={{ background: "var(--line-strong)" }} />{tr("legendDone")}</span>
          </div>
          {dayTodos.length === 0 && dayReminders.length === 0 ? null : (
            <p className="sec-hint" style={{ marginTop: 6 }}>{tr("timelineHint")}</p>
          )}

          {offTodos.length > 0 ? (
            <div className="section-gap">
              <SectionTitle title={tr("offTimeline")} hint={tr("offTimelineHint")} action={<Badge tone="muted">{n(offTodos.length)}</Badge>} />
              <div className="card" style={{ padding: "4px 14px" }}>
                {offTodos.map((todo) => renderTodoRow(todo))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {personalView === "week" ? (
        <div className={`tab-anim slide-${viewDir} calendar-swipe`} key={`week-${weekStart.getTime()}`} onTouchStart={onSwipeStart} onTouchEnd={onSwipeEnd}>
          <div className="weeknav">
            <button type="button" className="nb" aria-label={tr("prevWeek")} onClick={() => stepCalendar(-1)}>
              <Icon name={prevIcon} size={18} />
            </button>
            <b>{weekRangeLabel(weekStart, lang, calendar, n)}</b>
            <button type="button" className="nb" aria-label={tr("nextWeek")} onClick={() => stepCalendar(1)}>
              <Icon name={nextIcon} size={18} />
            </button>
          </div>
          <div className="card weekboard">
            <WeekPlanner
              days={weekDays}
              todos={todos}
              reminders={reminders}
              today={today}
              lang={lang}
              calendar={calendar}
              tr={tr}
              n={n}
              onPickDay={(d) => { setSelectedDate(d); setViewDir("prev"); setPersonalView("day"); haptic("select"); }}
              onAdd={(d) => openNew("todo", dateInputValue(d))}
              onTodo={openTodo}
              onReminder={openReminder}
            />
          </div>
        </div>
      ) : null}

      {personalView === "month" ? (
        <div className={`tab-anim slide-${viewDir} calendar-swipe`} key={`month-${monthView.year}-${monthView.month}`} onTouchStart={onSwipeStart} onTouchEnd={onSwipeEnd}>
          <div className="monthnav">
            <button type="button" className="nb" aria-label={tr("prevMonth")} onClick={() => stepCalendar(-1)}>
              <Icon name={prevIcon} size={18} />
            </button>
            <b>{monthTitle(monthView.year, monthView.month, lang, calendar, n)}</b>
            <button type="button" className="nb" aria-label={tr("nextMonth")} onClick={() => stepCalendar(1)}>
              <Icon name={nextIcon} size={18} />
            </button>
          </div>
          <div className="card weekboard">
            <MonthPlanner
              cells={cells}
              weekdays={weekHeadDays}
              todos={todos}
              reminders={reminders}
              today={today}
              lang={lang}
              calendar={calendar}
              tr={tr}
              n={n}
              onPick={(d) => { setSelectedDate(d); setViewDir("prev"); setPersonalView("day"); haptic("select"); }}
            />
          </div>
          <div className="tl-legend">
            <span><i style={{ background: "var(--violet)" }} />{tr("legendTask")}</span>
            <span><i style={{ background: "var(--rose-marker)" }} />{tr("legendReminder")}</span>
            <span><i style={{ background: "var(--rose-marker)", borderRadius: 99, boxShadow: "inset 0 0 0 2px var(--surface), 0 0 0 1.5px var(--rose-marker)" }} />{tr("today")}</span>
          </div>
        </div>
      ) : null}

      <div className="section-gap">
        <SectionTitle title={tr("tables")} hint={tr("scoreTablesHint")} action={<Badge tone="muted">{n(tables.length)}</Badge>} />
        {tables.length === 0 ? (
          <div className="card"><Empty text={tr("noTables")} icon="chart" /></div>
        ) : (
          <div className="card" style={{ padding: 6 }}>
            {tables.map((tbl) => (
              <button
                key={tbl.id}
                type="button"
                className={`table-row ${selectedTableId === tbl.id ? "on" : ""}`}
                aria-pressed={selectedTableId === tbl.id}
                onClick={() => {
                  const next = selectedTableId === tbl.id ? null : tbl.id;
                  setSelectedTableId(next);
                  setRulesText(JSON.stringify(tbl.rule || {}, null, 2));
                }}
              >
                <span className="tr-main">
                  <b>{tbl.title}</b>
                  <span>{tr(PERIOD_KEY[tbl.period] || tbl.period)} · {tr(TYPE_KEY[tbl.table_type] || tbl.table_type)}</span>
                </span>
                <Icon name={selectedTableId === tbl.id ? "check" : "chart"} size={18} className="tr-ico" />
              </button>
            ))}
          </div>
        )}

        {selectedTable ? (
          <Card className="section-gap">
            <SectionTitle
              title={selectedTable.title}
              hint={`${tr(PERIOD_KEY[selectedTable.period] || selectedTable.period)} · ${tr(TYPE_KEY[selectedTable.table_type] || selectedTable.table_type)}`}
              action={<IconButton icon="trash" tone="danger" label={`${tr("delete")} ${selectedTable.title}`} onClick={() => void deleteTable(selectedTable)} />}
            />
            <div className="table-hero">
              <DonutChart value={Number(tableResult?.result?.percent || 0)} max={100} label={tr("score")} />
              <div className="th-info">
                <div className="th-name">{tr("score")} <span className="num" style={{ color: "var(--violet-deep)" }}>{n(Math.round(Number(tableResult?.result?.percent || 0) * 10) / 10)}{pctSign}</span></div>
                <div className="th-meta">
                  <Badge tone={tableResult?.result?.grade ? "gold" : "muted"}>{tr("grade")}: {tableResult?.result?.grade || "—"}</Badge>
                  <Badge tone="muted">{n(tableEntries.length)} {tr("entries")}</Badge>
                </div>
                <div className="th-score">{tableResult?.period?.label ? `${tr("period")}: ${tableResult.period.label}` : tr("noData")}</div>
              </div>
            </div>
            <div className="section-gap">
              <div className="sec-hint" style={{ marginBottom: 4 }}>{tr("trend")}</div>
              {trendValues.length > 1 ? <LineChart values={trendValues} /> : <Empty text={tr("noData")} icon="chart" />}
            </div>
            <div className="section-gap">
              <SectionTitle title={tr("rows")} action={<Badge tone="muted">{n(tableEntries.length)}</Badge>} />
              {tableEntries.length === 0 ? <Empty text={tr("empty")} icon="list" /> : tableEntries.map((e) => (
                <div key={e.id} className="ledger-row">
                  <div className="lr-main">
                    <div className="lr-title">{e.name}</div>
                    {e.description ? <div className="lr-meta">{e.description}</div> : null}
                  </div>
                  <div className="lr-side">
                    <span className="score-pill num">{n(e.score)}</span>
                    <Badge tone="muted">{tr("weight")} {n(e.weight)}</Badge>
                    <IconButton icon="trash" tone="danger" className="sm" label={`${tr("delete")} ${e.name}`} onClick={() => void deleteEntry(e)} />
                  </div>
                </div>
              ))}
            </div>
            <div className="section-gap">
              <div className="sec-head"><h2 style={{ fontSize: "var(--fs-md)" }}>{tr("addRow")}</h2></div>
              <div className="form-grid two">
                <Field label={tr("name")}><input value={entryForm.name} onChange={(e) => setEntryForm({ ...entryForm, name: e.target.value })} /></Field>
                <Field label={tr("description")}><input value={entryForm.description} onChange={(e) => setEntryForm({ ...entryForm, description: e.target.value })} /></Field>
                <Field label={tr("score")}><input inputMode="decimal" value={entryForm.score} onChange={(e) => setEntryForm({ ...entryForm, score: e.target.value })} placeholder={tr("scorePlaceholder")} /></Field>
                <Field label={tr("weight")}><input inputMode="decimal" value={entryForm.weight} onChange={(e) => setEntryForm({ ...entryForm, weight: e.target.value })} /></Field>
              </div>
              <div className="form-actions" style={{ marginTop: 10 }}>
                <Button onClick={() => void addEntry()} disabled={!entryForm.name.trim() || busy === "add-entry"}><Icon name="plus" size={17} />{tr("addRow")}</Button>
              </div>
            </div>
            <div className="section-gap">
              <Drawer title={tr("rulesAndPeriod")} icon="gear" meta={tableResult?.period?.label || undefined}>
                <Field label={tr("rules")} hint={tr("rulesJsonHint")}>
                  <textarea rows={6} value={rulesText} onChange={(e) => setRulesText(e.target.value)} spellCheck={false} dir="ltr" style={{ fontFamily: "ui-monospace, Consolas, monospace", fontSize: "var(--fs-sm)" }} />
                </Field>
                <Field label={tr("period")}><input value={resultPeriod} onChange={(e) => setResultPeriod(e.target.value)} placeholder={tr("periodPlaceholder")} /></Field>
                <div className="btn-row">
                  <Button onClick={() => void saveRules()} disabled={busy === "save-rules"}><Icon name="check" size={17} />{tr("save")}</Button>
                  <Button variant="ghost" onClick={() => void loadTableDetails(selectedTable.id)}><Icon name="refresh" size={17} />{tr("refresh")}</Button>
                </div>
              </Drawer>
            </div>
          </Card>
        ) : null}

        <div className="section-gap">
          <Drawer title={tr("newTable")} icon="plus">
            <div className="preset-block">
              <span className="preset-label">{tr("readyTemplates")}</span>
              <div className="preset-row scroll">
                {TABLE_TEMPLATES.map((tpl) => {
                  const on = tableForm.title === tr(tpl.titleKey) && tableForm.table_type === tpl.table_type && tableForm.period === tpl.period;
                  return (
                    <button
                      key={tpl.key}
                      type="button"
                      className="preset-chip"
                      aria-pressed={on}
                      onClick={() => { haptic("tap"); setTableForm({ ...tableForm, title: tr(tpl.titleKey), table_type: tpl.table_type, period: tpl.period }); }}
                    >
                      {tr(tpl.titleKey)}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="form-grid two">
              <Field label={tr("tableName")} className="span-2"><input value={tableForm.title} onChange={(e) => setTableForm({ ...tableForm, title: e.target.value })} /></Field>
              <Field label={tr("sectionOptional")}>
                <select value={tableForm.section_id} onChange={(e) => setTableForm({ ...tableForm, section_id: e.target.value })}>
                  <option value="">{tr("none")}</option>
                  {sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </Field>
              <Field label={tr("kind")}>
                <select value={tableForm.table_type} onChange={(e) => setTableForm({ ...tableForm, table_type: e.target.value as Table["table_type"] })}>
                  {TABLE_TYPES.map((v) => <option key={v} value={v}>{tr(TYPE_KEY[v] || v)}</option>)}
                </select>
              </Field>
              <Field label={tr("period")}>
                <select value={tableForm.period} onChange={(e) => setTableForm({ ...tableForm, period: e.target.value as Table["period"] })}>
                  {PERIODS.map((v) => <option key={v} value={v}>{tr(PERIOD_KEY[v] || v)}</option>)}
                </select>
              </Field>
            </div>
            <Button onClick={() => void createTable()} disabled={!tableForm.title.trim() || busy === "add-table"}><Icon name="plus" size={17} />{tr("addTable")}</Button>
          </Drawer>
        </div>

        <div className="section-gap">
          <Drawer title={tr("sections")} icon="list" meta={n(sections.length)}>
            <div className="form-grid two">
              <Field label={tr("sectionName")}><input value={sectionForm.name} onChange={(e) => setSectionForm({ ...sectionForm, name: e.target.value })} /></Field>
              <Field label={tr("color")}>
                <div className="swatches">
                  {SECTION_COLORS.map((color) => (
                    <button key={color} type="button" className="swatch" aria-label={`${tr("color")} ${color}`} title={color} aria-pressed={sectionForm.color === color} onClick={() => setSectionForm({ ...sectionForm, color })} style={{ background: color }} />
                  ))}
                </div>
              </Field>
            </div>
            <Button onClick={() => void createSection()} disabled={!sectionForm.name.trim() || busy === "add-section"}><Icon name="plus" size={17} />{tr("addSection")}</Button>
            {sections.map((s) => (
              <div key={s.id} className="ledger-row">
                <div className="lr-main">
                  <div className="lr-title"><span className="section-dot" style={{ background: s.color || "#e39a20" }} />{s.name}</div>
                </div>
                <div className="lr-side"><IconButton icon="trash" tone="danger" className="sm" label={`${tr("delete")} ${s.name}`} onClick={() => void deleteSection(s.id)} /></div>
              </div>
            ))}
          </Drawer>
        </div>

        <div className="section-gap">
          <Drawer title={tr("todos")} icon="check" meta={`${n(todos.length)} · ${tr("tasksDone")} ${n(doneCount)}`}>
            <Button variant="soft" onClick={() => openNew("todo", dateInputValue(selectedDate))}><Icon name="plus" size={17} />{tr("addTodo")}</Button>
            {allTodos.length === 0 ? <Empty text={tr("empty")} icon="check" /> : allTodos.map((todo) => renderTodoRow(todo))}
          </Drawer>
        </div>
      </div>
    </div>
  );

  /* ---------------------------------------------------------------- team view */
  const groupFormFields = (
    <div className="form-grid">
      <div className="seg" role="tablist" aria-label={tr("groups")}>
        <button type="button" aria-pressed={groupMode !== "join"} onClick={() => setGroupMode("create")}>{tr("makeGroup")}</button>
        <button type="button" aria-pressed={groupMode === "join"} onClick={() => setGroupMode("join")}>{tr("joinWithCode")}</button>
      </div>
      {groupMode === "join" ? (
        <>
          <Field label={tr("joinToken")}><input value={joinToken} onChange={(e) => setJoinToken(e.target.value)} autoCapitalize="none" spellCheck={false} /></Field>
          <Button onClick={() => void joinGroup()} disabled={!joinToken.trim() || busy === "join-group"}><Icon name="link" size={17} />{tr("join")}</Button>
        </>
      ) : (
        <>
          <Field label={tr("name")}><input value={groupForm.name} onChange={(e) => setGroupForm({ name: e.target.value })} /></Field>
          <Button onClick={() => void createGroup()} disabled={!groupForm.name.trim() || busy === "create-group"}><Icon name="plus" size={17} />{tr("createGroup")}</Button>
        </>
      )}
    </div>
  );

  const teamWeekStart = startOfWeek(teamWeekAnchor, weekStartsOn);
  const teamWeekDates = weekDates(teamWeekAnchor, weekStartsOn);
  const teamDayShown = teamWeekDates.find((d) => isSameDay(d, teamDay)) || teamWeekDates[0];
  const teamWeekItems = groupItems.filter((it) => teamWeekDates.some((d) => isSameDay(new Date(it.due_at), d)));
  const teamDayAll = groupItems.filter((it) => isSameDay(new Date(it.due_at), teamDayShown)).sort(byDue);
  const teamDayItems = teamDayAll.filter((it) => teamFilter === "all" || it.user_id === teamFilter);
  const memberName = (m: { user_id: number; first_name?: string }) => m.first_name || `${tr("member")} ${n(m.user_id)}`;
  const memberColor = (userId: number) => AVATAR_COLORS[((userId % 6) + 6) % 6];
  const moveTeamWeek = (delta: number) => {
    const next = addDays(teamWeekStart, delta);
    setTeamWeekAnchor(next);
    setTeamDay(next);
  };
  // Members ordered by how many items they put on this week's plan (so active people are first in the filter).
  const weekCountByUser = new Map<number, number>();
  for (const it of teamWeekItems) weekCountByUser.set(it.user_id, (weekCountByUser.get(it.user_id) || 0) + 1);
  const filterMembers = [...members].sort((a, b) => (weekCountByUser.get(b.user_id) || 0) - (weekCountByUser.get(a.user_id) || 0));

  const groupTab = (
    <div className="stack" style={{ gap: 14 }}>
      <div className="view-head">
        <div>
          <h1 className="view-title"><RevealText text={tr("tabTeam")} /></h1>
          <p className="view-sub">{selectedGroup ? selectedGroup.name : tr("teamSub")}</p>
        </div>
        {selectedGroup ? (
          <div className="view-head-side">
            <Badge tone={isLeader ? "gold" : "muted"}><Icon name={isLeader ? "shield" : "users"} size={13} />{tr(roleKey(selectedGroup.role))}</Badge>
          </div>
        ) : null}
      </div>

      {groups.length === 0 ? (
        <Card className="hero-empty">
          <span className="he-ic"><Icon name="users" size={28} /></span>
          <h2>{tr("noGroupTitle")}</h2>
          <p>{tr("noGroupBody")}</p>
          <div className="choice-row">
            <Button onClick={() => setGroupMode(groupMode === "create" ? null : "create")}><Icon name="plus" size={17} />{tr("makeGroup")}</Button>
            <Button variant="ghost" onClick={() => setGroupMode(groupMode === "join" ? null : "join")}><Icon name="link" size={17} />{tr("joinWithCode")}</Button>
          </div>
          {groupMode ? <div className="card flat" style={{ width: "100%", maxWidth: 360, textAlign: "start" }}>{groupFormFields}</div> : null}
        </Card>
      ) : (
        <>
          <div className="pill-row scroll" role="tablist" aria-label={tr("groups")}>
            {groups.map((g) => (
              <button key={g.id} type="button" role="tab" aria-selected={selectedGroupId === g.id} className="pill" onClick={() => setSelectedGroupId(g.id)}>
                {g.name}
              </button>
            ))}
          </div>

          {selectedGroup ? (
            <>
              <div className="card weekboard team-board">
                <div className="sec-head" style={{ marginBottom: 4 }}>
                  <div>
                    <h2>{tr("teamPlan")}</h2>
                    <p className="sec-hint">{tr("teamPlanHint")}</p>
                  </div>
                  <Badge tone="muted"><Icon name="calendar" size={13} />{n(teamWeekItems.length)}</Badge>
                </div>

                <div className="weeknav" style={{ marginTop: 6 }}>
                  <button type="button" className="nb" aria-label={tr("prevWeek")} onClick={() => moveTeamWeek(-7)}>
                    <Icon name={prevIcon} size={18} />
                  </button>
                  <button type="button" className="pill" onClick={() => { setTeamWeekAnchor(today); setTeamDay(today); }}>
                    <Icon name="calendar" size={15} />{weekRangeLabel(teamWeekStart, lang, calendar, n)}
                  </button>
                  <button type="button" className="nb" aria-label={tr("nextWeek")} onClick={() => moveTeamWeek(7)}>
                    <Icon name={nextIcon} size={18} />
                  </button>
                </div>

                <TeamWeekStrip
                  days={teamWeekDates}
                  selected={teamDayShown}
                  items={groupItems}
                  today={today}
                  lang={lang}
                  calendar={calendar}
                  n={n}
                  onPick={(d) => { setTeamDay(d); haptic("select"); }}
                />

                {/* Member filter: everyone, or one person's items on the shown day. */}
                <div className="pill-row scroll team-filter" role="tablist" aria-label={tr("filterByMember")} style={{ marginTop: 12 }}>
                  <button type="button" role="tab" aria-selected={teamFilter === "all"} className="pill" onClick={() => { setTeamFilter("all"); haptic("select"); }}>
                    {tr("everyone")}
                  </button>
                  {filterMembers.map((m) => {
                    const name = memberName(m);
                    const active = teamFilter === m.user_id;
                    return (
                      <button
                        key={m.user_id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className="pill team-filter-pill"
                        onClick={() => { setTeamFilter(active ? "all" : m.user_id); haptic("select"); }}
                      >
                        <span className="av sm" style={{ background: memberColor(m.user_id) }}>{name.slice(0, 1)}</span>
                        {name}
                        {weekCountByUser.get(m.user_id) ? <span className="pill-count num">{n(weekCountByUser.get(m.user_id)!)}</span> : null}
                      </button>
                    );
                  })}
                </div>

                <div className="team-day-head">
                  <b>{isSameDay(teamDayShown, today) ? tr("today") : dayLabel(teamDayShown, lang, calendar, n)}</b>
                  <span className="num">{n(teamDayItems.length)}</span>
                </div>

                <div className="team-day-list">
                  {teamDayItems.length === 0 ? (
                    <div className="team-empty">
                      <span className="team-empty-ic"><Icon name="calendar" size={24} /></span>
                      <b>{teamDayAll.length > 0 && teamFilter !== "all" ? tr("noItemsForMember") : tr("noTeamItemsDay")}</b>
                      <span>{teamDayAll.length > 0 && teamFilter !== "all" ? tr("noItemsForMemberHint") : tr("noTeamItemsDayHint")}</span>
                    </div>
                  ) : teamDayItems.map((it, idx) => {
                    const who = it.first_name || `${tr("member")} ${n(it.user_id)}`;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        className={`team-item imp-${Math.max(1, Math.min(5, Number(it.importance) || 3))}`}
                        style={{ "--imp": impColor(it.importance), animationDelay: `${Math.min(8, idx) * 45}ms` } as CSSProperties}
                        onClick={() => { if (it.can_edit) openEditTeamItem(it); else { haptic("tap"); setNotice({ kind: "ok", text: `${who} · ${tr("onlyOwnItems")}` }); } }}
                      >
                        <span className="team-time num">{n(minutesToClock(minutesOfDay(new Date(it.due_at))))}</span>
                        <span className="team-main">
                          <b>{it.title}</b>
                          <span className="team-who">
                            <span className="av sm" style={{ background: memberColor(it.user_id) }}>{who.slice(0, 1)}</span>
                            <span className="team-who-name">{who}</span>
                            {it.notes ? <span className="team-who-notes">· {it.notes}</span> : null}
                          </span>
                        </span>
                        <span className="imp-tag" style={{ background: impColor(it.importance) }}>{tr(impKey(it.importance))}</span>
                      </button>
                    );
                  })}
                </div>

                <Button block className="team-add" onClick={() => openNewTeamItem(teamDayShown)}>
                  <Icon name="plus" size={18} stroke={2.4} />{tr("addTeamItem")}
                </Button>
              </div>

              <Drawer title={tr("membersAndRoles")} icon="users" meta={`${n(members.length)} ${tr("membersWord")}`}>
                {isLeader ? (
                  <div className="stack-sm">
                    <div className="sec-hint">{tr("inviteMember")}</div>
                    <div className="btn-row">
                      <Button size="sm" variant="soft" onClick={() => void makeInvite()} disabled={busy === "invite"}><Icon name="userPlus" size={16} />{tr("createInvite")}</Button>
                    </div>
                    {inviteLink ? (
                      <div className="invite-box">
                        <code>{inviteLink}</code>
                        <IconButton
                          icon="copy"
                          className="sm"
                          label={tr("copy")}
                          onClick={() => { void navigator.clipboard?.writeText(inviteLink); setNotice({ kind: "ok", text: tr("copied") }); }}
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {members.length === 0 ? <Empty text={tr("empty")} icon="users" /> : members.map((m) => {
                  const name = memberName(m);
                  return (
                    <div key={m.user_id} className="member-row">
                      <span className="av" style={{ background: memberColor(m.user_id) }}>{name.slice(0, 1)}</span>
                      <div className="mr-main">
                        <div className="mr-name">{name}</div>
                        <div className="mr-role">{tr(roleKey(m.role))}</div>
                      </div>
                      {isLeader ? (
                        <>
                          <select
                            value={m.role}
                            disabled={m.role === "owner"}
                            aria-label={`${tr("role")}: ${name}`}
                            onChange={(e) => void changeMemberRole(selectedGroup.id, m.user_id, e.target.value as "co_leader" | "member")}
                          >
                            {m.role === "owner" ? <option value="owner">{tr("owner")}</option> : null}
                            <option value="co_leader">{tr("coLeader")}</option>
                            <option value="member">{tr("member")}</option>
                          </select>
                          <IconButton
                            icon="trash"
                            tone="danger"
                            className="sm"
                            disabled={m.role === "owner"}
                            label={`${tr("delete")} ${name}`}
                            onClick={() => void removeMember(selectedGroup.id, m.user_id)}
                          />
                        </>
                      ) : null}
                    </div>
                  );
                })}
              </Drawer>

              <Drawer title={tr("groupsAndInvites")} icon="plus">
                {groupFormFields}
              </Drawer>
            </>
          ) : null}
        </>
      )}
    </div>
  );

  /* ---------------------------------------------------------------- team item sheet */
  const teamSheet = teamItemSheet ? (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setTeamItemSheet(null); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="team-sheet-title">
        <div className="sheet-grab" />
        <div className="sheet-head">
          <div>
            <h2 id="team-sheet-title">{teamItemSheet.mode === "new" ? tr("addTeamItem") : tr("editTeamItem")}</h2>
            <p className="sheet-sub">
              {selectedGroup?.name}
              {teamItemSheet.date ? ` · ${dayLabel(new Date(`${teamItemSheet.date}T12:00:00`), lang, calendar, n)}` : ""}
            </p>
          </div>
          <IconButton icon="x" label={tr("close")} onClick={() => setTeamItemSheet(null)} />
        </div>
        <div className="form-grid">
          <Field label={tr("title")} className="span-2">
            <input autoFocus value={teamItemSheet.title} onChange={(e) => setTeamItemSheet({ ...teamItemSheet, title: e.target.value })} placeholder={tr("teamItemPlaceholder")} maxLength={200} />
          </Field>
          <div className="sheet-grid span-2">
            <Field label={tr("whenDate")}>
              <input type="date" value={teamItemSheet.date} onChange={(e) => setTeamItemSheet({ ...teamItemSheet, date: e.target.value })} />
            </Field>
            <Field label={tr("whenTime")}>
              <input type="time" value={teamItemSheet.time} onChange={(e) => setTeamItemSheet({ ...teamItemSheet, time: e.target.value })} />
            </Field>
          </div>
          <Field label={tr("importance")} className="span-2">
            <div className="imp-picker" role="radiogroup" aria-label={tr("importance")}>
              {IMP_COLORS.map((c, i) => {
                const level = i + 1;
                const active = teamItemSheet.importance === level;
                return (
                  <button
                    key={level}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`imp-opt ${active ? "on" : ""}`}
                    style={{ "--imp": c } as CSSProperties}
                    onClick={() => { setTeamItemSheet({ ...teamItemSheet, importance: level }); haptic("select"); }}
                  >
                    <span className="imp-swatch" style={{ background: c }}>
                      {active ? <Icon name="check" size={12} stroke={3} /> : null}
                    </span>
                    <span>{tr(impKey(level))}</span>
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label={tr("notesOptional")} className="span-2">
            <input value={teamItemSheet.notes} onChange={(e) => setTeamItemSheet({ ...teamItemSheet, notes: e.target.value })} maxLength={1000} />
          </Field>
        </div>
        <div className="sheet-actions">
          {teamItemSheet.mode === "edit" ? (
            <Button variant="danger" onClick={() => deleteTeamItem()} disabled={busy === "team-item-del"} ariaLabel={tr("delete")}>
              <Icon name="trash" size={17} />{tr("delete")}
            </Button>
          ) : null}
          <Button onClick={() => void saveTeamItem()} disabled={!teamItemSheet.title.trim() || busy === "team-item"}>
            <Icon name="check" size={17} />{busy === "team-item" ? tr("loading") : tr("save")}
          </Button>
        </div>
      </div>
    </div>
  ) : null;

  /* ---------------------------------------------------------------- reminders view */
  const upcomingReminders = [...reminders].sort(byDue);
  const reminderDays: { date: Date; items: Reminder[] }[] = [];
  for (const r of upcomingReminders) {
    const d = startOfDay(new Date(r.due_at));
    const last = reminderDays[reminderDays.length - 1];
    if (last && isSameDay(last.date, d)) last.items.push(r);
    else reminderDays.push({ date: d, items: [r] });
  }

  const messagesTab = (
    <div className="stack" style={{ gap: 14 }}>
      <div className="view-head">
        <div>
          <h1 className="view-title"><RevealText text={tr("tabReminders")} /></h1>
          <p className="view-sub">{tr("remindersSub")}</p>
        </div>
        <div className="view-head-side">
          <button type="button" className="round-add" aria-label={tr("addQuick")} title={tr("addQuick")} onClick={() => openNew("reminder", dateInputValue(today))}>
            <Icon name="plus" size={22} stroke={2.4} />
          </button>
        </div>
      </div>

      <label className={`notify-row ${settingsDraft.notifications_enabled ? "on" : ""}`}>
        <span className="notify-ic"><Icon name="bell" size={20} /></span>
        <span className="notify-tx"><b>{tr("notifyTitle")}</b><span>{tr("notifyHint")}</span></span>
        <input
          type="checkbox"
          checked={settingsDraft.notifications_enabled}
          disabled={busy === "notify"}
          onChange={(e) => void toggleNotifications(e.target.checked)}
        />
      </label>

      {reminderDays.length === 0 ? (
        <Card>
          <Empty text={tr("noReminders")} icon="bell" />
          <div className="row" style={{ justifyContent: "center" }}>
            <Button onClick={() => openNew("reminder", dateInputValue(today))}><Icon name="plus" size={17} />{tr("addReminder")}</Button>
          </div>
        </Card>
      ) : reminderDays.map((g) => {
        const isDayToday = isSameDay(g.date, today);
        return (
          <div key={g.date.getTime()} className="rem-day">
            <div className={`rem-day-head ${isDayToday ? "today" : ""}`}>
              <span>{relativeDayLabel(g.date, today, lang, calendar, n, { today: tr("today"), tomorrow: tr("tomorrow"), yesterday: tr("yesterday") })}</span>
              <span className="line" />
              <span className="num">{n(g.items.length)}</span>
            </div>
            {g.items.map((r) => (
              <div key={r.id} className="rem-item">
                <div className="rem-time num">{n(minutesToClock(minutesOfDay(new Date(r.due_at))))}</div>
                <div className={`rem-card ${r.status === "done" ? "done" : ""}`}>
                  <button type="button" className="rem-open" onClick={() => openReminder(r)}>
                    <span className="rem-text">{r.text}</span>
                    <span className="rem-meta">
                      <Badge tone={r.status === "done" ? "muted" : r.status === "failed" ? "coral" : "gold"}>{tr(STATUS_KEY[r.status] || r.status)}</Badge>
                      <Badge tone="muted">{r.recurrence === "once" ? tr("oneTime") : tr(RECURRENCE_KEY[r.recurrence] || r.recurrence)}</Badge>
                      {r.group_id ? <Badge tone="coral"><Icon name="users" size={12} />{tr("teamReminder")}</Badge> : null}
                      <span className="num" style={{ fontSize: "var(--fs-xs)" }}>{r.timezone}</span>
                    </span>
                  </button>
                  <div className="rem-actions">
                    {r.status !== "done" ? (
                      <Button size="sm" variant="soft" onClick={() => void setReminderStatus(r, "done")}><Icon name="check" size={15} />{tr("done")}</Button>
                    ) : null}
                    <Button size="sm" variant="ghost" onClick={() => void snoozeReminder(r)}><Icon name="clock" size={15} />{tr("snooze30")}</Button>
                    <IconButton icon="send" className="sm" label={`${tr("openBot")}: ${r.text}`} onClick={() => openBotLink(`reminder_${r.id}`)} />
                    <IconButton icon="trash" tone="danger" className="sm" label={`${tr("delete")} ${r.text}`} onClick={() => void deleteReminder(r)} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );

  /* ---------------------------------------------------------------- support view */
  const supportTab = (
    <div className="stack" style={{ gap: 14 }}>
      <div className="view-head">
        <div>
          <h1 className="view-title"><RevealText text={tr("support")} /></h1>
          <p className="view-sub">{tr("supportTitle")}</p>
        </div>
      </div>

      <Card className="support-hero">
        <span className="sun-badge"><Icon name="heart" size={26} /></span>
        <h2>{tr("supportHeroTitle")}</h2>
        <p>{tr("supportBody")}</p>
        {me?.settings.supporter_badge ? (
          <div className="row" style={{ justifyContent: "center", marginTop: 10 }}>
            <Badge tone="gold"><Icon name="spark" size={13} />{tr("badgeOn")}</Badge>
          </div>
        ) : null}
      </Card>

      <Card>
        <SectionTitle title={tr("chooseAmount")} hint={`${n(1)}–${n(MAX_STARS)} ${tr("starsWord")}`} />
        <div className="star-grid">
          {PRESET_STARS.map((v) => (
            <button key={v} type="button" className="star-opt num" aria-pressed={stars === v} onClick={() => { setStars(v); setCustomStars(String(v)); }}>
              <Icon name="spark" size={15} />{n(v)}
            </button>
          ))}
        </div>
        <div className="form-grid two section-gap" style={{ alignItems: "end" }}>
          <Field label={`${tr("customAmount")} (${tr("starsWord")})`}>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_STARS}
              value={customStars}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9]/g, "");
                setCustomStars(raw);
                const parsed = Math.floor(num(raw, 1));
                setStars(Math.min(MAX_STARS, Math.max(1, parsed)));
              }}
            />
          </Field>
          <Button onClick={() => void makeInvoice()} disabled={busy === "invoice"}><Icon name="send" size={17} />{tr("createInvoice")}</Button>
        </div>
        <p className="sheet-note" style={{ marginTop: 8 }}>{tr("maxStarsHint")}</p>
      </Card>

      <Card>
        <SectionTitle title={tr("exportData")} hint={tr("dataAndPrivacy")} />
        <div className="btn-row">
          <Button variant="ghost" onClick={() => void exportFile("json")}><Icon name="download" size={17} />{tr("exportJson")}</Button>
          <Button variant="ghost" onClick={() => void exportFile("csv")}><Icon name="download" size={17} />{tr("exportCsv")}</Button>
        </div>
        <div className="hr" style={{ margin: "14px 0" }} />
        <div className="sec-head" style={{ marginBottom: 4 }}>
          <h2 style={{ fontSize: "var(--fs-md)", color: "var(--rose-ink)" }}>{tr("dangerTitle")}</h2>
        </div>
        <p className="sheet-note">{tr("dangerBody")}</p>
        <div style={{ marginTop: 10 }}>
          <Button variant="danger" onClick={() => void deleteMe()} disabled={busy === "delete-me"}><Icon name="trash" size={17} />{tr("deleteMyData")}</Button>
        </div>
      </Card>
    </div>
  );

  /* ---------------------------------------------------------------- quick add / edit sheet */
  const editingTodoHasTime = quick?.type === "todo" && quick.mode === "edit" && !!todos.find((x) => x.id === quick.id)?.due_at;
  const quickTodo = quick?.type === "todo" && quick.mode === "edit" ? todos.find((x) => x.id === quick.id) : undefined;
  const quickMissed = isMissedTodo(quickTodo, now.getTime());
  const quickSheet = quick ? (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setQuick(null); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="quick-title">
        <div className="sheet-grab" />
        <div className="sheet-head">
          <div>
            <h2 id="quick-title">
              {quick.mode === "new"
                ? (quick.type === "todo" ? tr("quickTitleTodo") : tr("quickTitleReminder"))
                : `${tr("edit")} · ${quick.type === "todo" ? tr("quickTodo") : tr("quickReminder")}`}
            </h2>
            <p className="sheet-sub">
              {quick.date ? dayLabel(new Date(`${quick.date}T12:00:00`), lang, calendar, n) : ""}{quick.time ? ` · ${n(quick.time)}` : ""}
            </p>
          </div>
          <IconButton icon="x" label={tr("close")} onClick={() => setQuick(null)} />
        </div>
        {quick.mode === "new" ? (
          <div className="seg" role="tablist" aria-label={tr("addQuick")}>
            <button type="button" role="tab" aria-selected={quick.type === "todo"} onClick={() => { haptic("select"); setQuick({ ...quick, type: "todo", time: "" }); }}>
              <Icon name="check" size={16} />{tr("quickTodo")}
            </button>
            <button type="button" role="tab" aria-selected={quick.type === "reminder"} onClick={() => { haptic("select"); setQuick({ ...quick, type: "reminder", time: quick.time || defaultReminderTime(quick.date) }); }}>
              <Icon name="bell" size={16} />{tr("quickReminder")}
            </button>
          </div>
        ) : null}
        {quickMissed && quickTodo ? (
          <div className="missed-box" role="group" aria-label={tr("missed")}>
            <div className="missed-head">
              <span className="missed-tag"><Icon name="clock" size={13} />{tr("missed")}</span>
              <span className="missed-when">{tr("wasDue")} {dueLabel(quickTodo.due_at as string)}</span>
            </div>
            <p className="missed-hint">{tr("missedHint")}</p>
            <div className="delay-row" role="group" aria-label={tr("delayFor")}>
              {DELAY_PRESETS.map((d) => (
                <button key={d.key} type="button" className="delay-chip" disabled={busy === "delay"} onClick={() => void delayTodo(quickTodo, new Date(Date.now() + d.ms))}>
                  {tr(d.key)}
                </button>
              ))}
              <button
                type="button"
                className="delay-chip custom"
                aria-expanded={!!quick.delayCustomOpen}
                aria-pressed={!!quick.delayCustomOpen}
                onClick={() => {
                  haptic("select");
                  setQuick({ ...quick, delayCustomOpen: !quick.delayCustomOpen, delayCustom: quick.delayCustom || toLocalInput(new Date(Date.now() + 2 * 60 * 60 * 1000)) });
                }}
              >
                <Icon name="clock" size={14} />{tr("delayCustom")}
              </button>
            </div>
            {quick.delayCustomOpen ? (
              <div className="delay-custom">
                <input
                  type="datetime-local"
                  aria-label={tr("delayTo")}
                  value={quick.delayCustom || ""}
                  min={toLocalInput(new Date(Date.now() + 60 * 1000))}
                  onChange={(e) => setQuick({ ...quick, delayCustom: e.target.value })}
                />
                <Button
                  size="sm"
                  disabled={busy === "delay"}
                  onClick={() => {
                    const d = quick.delayCustom ? new Date(quick.delayCustom) : null;
                    if (!d || Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) {
                      setNotice({ kind: "err", text: tr("delayFuture") });
                      haptic("error");
                      return;
                    }
                    void delayTodo(quickTodo, d);
                  }}
                >
                  <Icon name="check" size={15} />{tr("delayApply")}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="preset-block" style={{ marginBottom: 13 }}>
          <span className="preset-label">{tr("quickPicks")}</span>
          <div className="preset-row scroll">
            {(quick.type === "todo" ? TASK_PRESETS : REMINDER_PRESETS).map((key) => {
              const label = tr(key);
              return (
                <button
                  key={key}
                  type="button"
                  className="preset-chip"
                  aria-pressed={quick.title === label}
                  onClick={() => { haptic("tap"); setQuick({ ...quick, title: label, ...(quick.type === "reminder" && !quick.time ? { time: defaultReminderTime(quick.date) } : null) }); }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="form-grid">
          <Field label={quick.type === "todo" ? tr("title") : tr("body")}>
            <input
              autoFocus
              value={quick.title}
              onChange={(e) => setQuick({ ...quick, title: e.target.value })}
              placeholder={quick.type === "todo" ? tr("quickTitleTodo") : tr("quickTitleReminder")}
            />
          </Field>
          {quick.type === "todo" ? (
            <Field label={tr("notesOptional")}>
              <textarea rows={2} value={quick.notes} onChange={(e) => setQuick({ ...quick, notes: e.target.value })} />
            </Field>
          ) : null}
          <div className="sheet-grid">
            <Field label={tr("whenDate")}>
              <input type="date" value={quick.date} onChange={(e) => setQuick({ ...quick, date: e.target.value })} />
            </Field>
            <Field label={tr("whenTime")}>
              <input type="time" value={quick.time} onChange={(e) => setQuick({ ...quick, time: e.target.value })} />
            </Field>
          </div>
          <div className="preset-block">
            <span className="preset-label">{tr("quickDays")}</span>
            <div className="preset-row">
              {([{ key: "today", d: today }, { key: "tomorrow", d: addDays(today, 1) }]).map(({ key, d }) => {
                const val = dateInputValue(d);
                return (
                  <button
                    key={key}
                    type="button"
                    className="preset-chip"
                    aria-pressed={quick.date === val}
                    onClick={() => { haptic("tap"); setQuick({ ...quick, date: val }); }}
                  >
                    <Icon name="calendar" size={14} />{tr(key)}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="preset-block">
            <span className="preset-label">{tr("quickTimes")}</span>
            <div className="preset-row scroll">
              {TIME_PRESETS.map((tp) => (
                <button
                  key={tp.key}
                  type="button"
                  className="preset-chip time"
                  aria-pressed={quick.time === tp.time}
                  onClick={() => { haptic("tap"); setQuick({ ...quick, time: tp.time }); }}
                >
                  <Icon name="clock" size={14} />{tr(tp.key)} · {n(tp.time)}
                </button>
              ))}
            </div>
          </div>
          {quick.type === "todo" && !editingTodoHasTime ? (
            <p className="sheet-note" style={{ marginTop: -4 }}>{tr("noTimeHint")}</p>
          ) : null}
          {quick.type === "reminder" ? (
            <Field label={tr("recurring")}>
              <select value={quick.recurrence} onChange={(e) => setQuick({ ...quick, recurrence: e.target.value as Reminder["recurrence"] })}>
                <option value="once">{tr("oneTime")}</option>
                <option value="daily">{tr("daily")}</option>
                <option value="weekly">{tr("weekly")}</option>
                <option value="monthly">{tr("monthly")}</option>
              </select>
            </Field>
          ) : null}
        </div>
        <div className="sheet-actions">
          {quick.mode === "edit" && quick.type === "reminder" && quick.status !== "done" ? (
            <Button variant="soft" onClick={() => void quickReminderDone()} disabled={busy === "quick"}>
              <Icon name="check" size={17} />{tr("done")}
            </Button>
          ) : null}
          {quick.mode === "edit" ? (
            <Button variant="danger" onClick={() => void deleteQuick()} disabled={busy === "quick"} ariaLabel={tr("delete")}>
              <Icon name="trash" size={17} />{tr("delete")}
            </Button>
          ) : null}
          <Button onClick={() => void saveQuick()} disabled={busy === "quick" || !quick.title.trim()}>
            <Icon name={quick.type === "todo" ? "check" : "bell"} size={17} />
            {busy === "quick" ? tr("loading") : quick.type === "todo" ? tr("saveTodo") : tr("saveReminder")}
          </Button>
        </div>
      </div>
    </div>
  ) : null;

  /* ---------------------------------------------------------------- confirm dialog */
  const confirmSheet = confirm ? (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setConfirm(null); }}>
      <div className="sheet confirm-sheet" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby={confirm.body ? "confirm-body" : undefined}>
        <div className="sheet-grab" />
        <div className="confirm-body">
          <span className={`confirm-ic ${confirm.tone === "danger" ? "danger" : ""}`}><Icon name={confirm.tone === "danger" ? "trash" : "flag"} size={24} /></span>
          <h2 id="confirm-title">{confirm.title}</h2>
          {confirm.body ? <p id="confirm-body" className="sheet-note">{confirm.body}</p> : null}
        </div>
        <div className="sheet-actions">
          <Button variant="ghost" onClick={() => setConfirm(null)}>{confirm.cancelLabel}</Button>
          <Button variant={confirm.tone === "danger" ? "coral" : "primary"} onClick={() => { const act = confirm.run; setConfirm(null); haptic("impact"); void act(); }}>{confirm.confirmLabel}</Button>
        </div>
      </div>
    </div>
  ) : null;

  /* ---------------------------------------------------------------- shell */
  const body = tab === "personal" ? personal : tab === "group" ? groupTab : tab === "messages" ? messagesTab : supportTab;
  const dockItems: { id: Tab; label: string; icon: IconName }[] = [
    { id: "personal", label: tr("tabToday"), icon: "calendar" },
    { id: "group", label: tr("tabTeam"), icon: "users" },
    { id: "messages", label: tr("tabReminders"), icon: "bell" },
    { id: "support", label: tr("support"), icon: "heart" },
  ];

  return (
    <div className="app" dir={rtl ? "rtl" : "ltr"}>
      <main className="app-col app-main" id="main">
        {onboarding ? onboardingScreen : (
          <>
            <header className="topbar">
              <div className="brand">
                <span className="brand-mark"><img className="brand-logo" src="/logo.svg" alt="" width={42} height={42} /></span>
                <span className="brand-text">
                  <span className="brand-name">{tr("appName")}</span>
                  <span className="brand-sub">
                    {me?.first_name ? `${tr("you")}: ${me.first_name}` : ""}
                    {me?.settings.supporter_badge ? " · ★" : ""}
                  </span>
                </span>
              </div>
              <div className="top-actions">
                <button
                  type="button"
                  className="round-add"
                  aria-label={tr("addQuick")}
                  title={tr("addQuick")}
                  onClick={() => openNew("todo", dateInputValue(tab === "personal" ? selectedDate : today))}
                >
                  <Icon name="plus" size={22} stroke={2.4} />
                </button>
                <button type="button" className="iconbtn" aria-label={tr("settings")} title={tr("settings")} onClick={() => { haptic("tap"); setShowSettings(true); }}>
                  <Icon name="gear" size={19} />
                </button>
              </div>
            </header>
            <div className={`tab-anim slide-${tabDir}`} key={tab}>{body}</div>
          </>
        )}
      </main>

      {!onboarding ? (
        <nav className="dock" aria-label={tr("appName")}>
          <span className="dock-pill" aria-hidden="true" style={{ insetInlineStart: `calc(8px + ${Math.max(0, TAB_ORDER.indexOf(tab))} * ((100% - 34px) / 4 + 6px))` }} />
          {dockItems.map((it) => (
            <button key={it.id} type="button" aria-current={tab === it.id ? "page" : undefined} onClick={() => switchTab(it.id)}>
              <Icon name={it.icon} size={22} />
              <span>{it.label}</span>
            </button>
          ))}
        </nav>
      ) : null}

      {notice ? (
        <div className={`toast ${notice.kind === "err" ? "err" : ""} ${notice.action ? "has-action" : ""}`} role="status" aria-live="polite">
          <Icon name={notice.kind === "err" ? "flag" : "check"} size={16} />
          <span className="toast-text">{notice.text}</span>
          {notice.action ? (
            <button type="button" className="toast-action" onClick={() => { haptic("tap"); void notice.action!.run(); }}>{notice.action.label}</button>
          ) : null}
        </div>
      ) : null}
      {celebrate ? (
        <div className="celebrate" role="status" aria-live="polite" onClick={() => setCelebrate(false)}>
          <div className="celebrate-card">
            <span className="celebrate-ic"><Icon name="spark" size={30} /></span>
            <b>{tr("allDoneTitle")}</b>
            <span className="celebrate-sub">{tr("allDoneBody")}</span>
            <span className="celebrate-burst" aria-hidden="true">
              {CELEBRATE_DOTS.map((d, i) => (
                <i key={i} style={{ "--tx": `${d.x}px`, "--ty": `${d.y}px`, background: d.c, animationDelay: `${d.d}s` } as CSSProperties} />
              ))}
            </span>
          </div>
        </div>
      ) : null}
      {confirmSheet}
      {quickSheet}
      {teamSheet}
      {settingsSheet}
    </div>
  );
}
