import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { Badge, BarChart, Button, Card, DonutChart, Empty, ErrorBox, Field, LineChart, SectionTitle, Spinner, Stat } from "./components";
import { defaultSettings, formatNumber, isRtl, t } from "./i18n";
import { applyTelegramTheme, getInitData, openBotLink } from "./telegram";
import type { Group, GroupMember, Lang, LeaderboardRow, Me, Reminder, Section, Settings, Tab, Table, TableEntry, TableResult, TableRule, Todo } from "./types";

type Notice = { kind: "ok" | "err"; text: string } | null;

const PRESET_STARS = [50, 100, 250, 500];
const SECTION_COLORS = ["#d7b46a", "#4ea8de", "#56c596", "#f28f6b", "#b084f5", "#f06b9a"];

function num(v: string, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function toLocalInput(v?: string | null) {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v: string) {
  if (!v) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toISOString();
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

export default function App() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>("personal");
  const [showSettings, setShowSettings] = useState(false);
  const [onboarding, setOnboarding] = useState(() => localStorage.getItem("twm_onboarded") !== "1");
  const [persianDigits, setPersianDigits] = useState(localStorage.getItem("persianDigits") === "1");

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
  const [groupTables, setGroupTables] = useState<Table[]>([]);
  const [selectedGroupTableId, setSelectedGroupTableId] = useState<number | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [groupEntries, setGroupEntries] = useState<TableEntry[]>([]);

  const [busy, setBusy] = useState<string | null>(null);

  const [sectionForm, setSectionForm] = useState({ name: "", color: SECTION_COLORS[0] });
  const [tableForm, setTableForm] = useState({ title: "", table_type: "custom" as Table["table_type"], period: "weekly" as Table["period"], section_id: "" });
  const [rulesText, setRulesText] = useState("{}");
  const [entryForm, setEntryForm] = useState({ name: "", weight: "1", score: "", description: "" });
  const [todoForm, setTodoForm] = useState({ title: "", notes: "", due_at: "" });
  const [groupForm, setGroupForm] = useState({ name: "" });
  const [joinToken, setJoinToken] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [groupTableForm, setGroupTableForm] = useState({ title: "", table_type: "custom" as Table["table_type"], period: "weekly" as Table["period"] });
  const [groupEntryForm, setGroupEntryForm] = useState({ name: "", weight: "1", score: "", description: "" });
  const [reminderForm, setReminderForm] = useState({ text: "", due_at: "", recurrence: "once" as Reminder["recurrence"] });
  const [stars, setStars] = useState(100);
  const [customStars, setCustomStars] = useState("250");
  const [settingsDraft, setSettingsDraft] = useState<Settings>(defaultSettings());

  const lang: Lang = (settingsDraft.language || me?.settings.language || "en") as Lang;
  const tr = (key: string) => t(lang, key);
  const rtl = isRtl(lang);
  const n = (value: number | string) => formatNumber(value, lang, persianDigits);

  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = rtl ? "rtl" : "ltr"; }, [lang, rtl]);
  useEffect(() => { applyTelegramTheme(settingsDraft.theme); }, [settingsDraft.theme]);
  useEffect(() => { localStorage.setItem("persianDigits", persianDigits ? "1" : "0"); }, [persianDigits]);
  useEffect(() => { if (notice) { const id = setTimeout(() => setNotice(null), 2200); return () => clearTimeout(id); } }, [notice]);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const initData = getInitData();
      if (!initData) {
        setError(tr("signInError"));
        setLoading(false);
        return;
      }
      const meRes = await api.me();
      setMe(meRes);
      const s = { ...defaultSettings(), ...meRes.settings };
      setSettingsDraft(s);
      const [sec, tabls, tds, grps, rems] = await Promise.all([api.sections(), api.tables(), api.todos(), api.groups(), api.reminders()]);
      setSections(sec || []);
      setTables(tabls || []);
      setTodos(tds || []);
      setGroups(grps || []);
      setReminders(rems || []);
      if (tabls?.[0] && !selectedTableId) setSelectedTableId(tabls[0].id);
      if (grps?.[0] && !selectedGroupId) setSelectedGroupId(grps[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("error"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadAll(); }, []);

  async function loadTableDetails(id: number) {
    try {
      const [entries, result] = await Promise.all([api.tableEntries(id, resultPeriod || undefined), api.tableResult(id, resultPeriod || undefined).catch(() => null)]);
      setTableEntries(entries || []);
      setTableResult(result);
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : tr("error") });
    }
  }
  useEffect(() => { if (selectedTableId) void loadTableDetails(selectedTableId); }, [selectedTableId, resultPeriod]);

  async function loadGroupDetails(id: number) {
    try {
      const gt = await api.groupTables(id).catch(() => []);
      setGroupTables(gt || []);
      const tableId = selectedGroupTableId && gt?.some((t) => t.id === selectedGroupTableId) ? selectedGroupTableId : gt?.[0]?.id ?? null;
      if (tableId !== selectedGroupTableId) setSelectedGroupTableId(tableId);
      const [m, lb, ge] = await Promise.all([
        api.groupMembers(id).catch(() => []),
        tableId ? api.leaderboard(id, tableId).catch(() => []) : Promise.resolve([]),
        tableId ? api.groupEntries(id, tableId).catch(() => []) : Promise.resolve([])
      ]);
      setMembers(m || []);
      setLeaderboard(lb || []);
      setGroupEntries(ge || []);
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : tr("error") });
    }
  }
  useEffect(() => { if (selectedGroupId) void loadGroupDetails(selectedGroupId); }, [selectedGroupId, selectedGroupTableId]);

  async function run<T>(key: string, fn: () => Promise<T>, ok?: string): Promise<T | undefined> {
    setBusy(key);
    try {
      const r = await fn();
      if (ok) setNotice({ kind: "ok", text: ok });
      return r;
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : tr("error") });
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  async function saveSettings(patch?: Partial<Settings>, markOnboarded = false) {
    const body = { ...settingsDraft, ...patch };
    const res = await run("settings", () => api.patchSettings(body), tr("saved"));
    if (res) {
      const merged = { ...settingsDraft, ...res.settings };
      setSettingsDraft(merged);
      setMe((m) => m ? { ...m, settings: { ...m.settings, ...merged } } : m);
      applyTelegramTheme(merged.theme);
      if (markOnboarded) {
        localStorage.setItem("twm_onboarded", "1");
        setOnboarding(false);
      }
    }
  }

  const selectedTable = useMemo(() => tables.find((x) => x.id === selectedTableId) || null, [tables, selectedTableId]);
  const selectedGroup = useMemo(() => groups.find((x) => x.id === selectedGroupId) || null, [groups, selectedGroupId]);
  const trendValues = tableResult?.result?.items?.length ? tableResult.result.items.map((e) => Number(e.score || 0) * Number(e.weight || 1)) : tableEntries.slice(-8).map((e) => Number(e.score || 0));
  const doneCount = todos.filter((x) => x.status === "done").length;

  if (loading) return <div className="min-h-screen flex items-center justify-center p-6"><Spinner label={t(settingsDraft.language, "loading")} /></div>;
  if (error) return <div className="min-h-screen flex items-center justify-center p-6"><div className="max-w-md w-full"><ErrorBox message={error} retryLabel={t(settingsDraft.language, "retry")} onRetry={() => void loadAll()} /></div></div>;
  const header = (
    <div className="flex items-center justify-between gap-3 mb-4">
      <div>
        <div className="text-xs uppercase tracking-[0.2em] text-[var(--gold)]">{tr("overview")}</div>
        <h1 className="text-2xl font-bold">{tr("appName")}</h1>
        <div className="muted text-sm">{me?.first_name ? `${tr("you")}: ${me.first_name}` : ""} {me?.settings.supporter_badge ? "• ⭐" : ""}</div>
      </div>
      <Button variant="secondary" onClick={() => setShowSettings((v) => !v)}>{tr("settings")}</Button>
    </div>
  );

  const onboardingCard = onboarding && (
    <Card className="mb-4 border-[var(--gold)]/40">
      <SectionTitle title={tr("onboardingTitle")} />
      <p className="muted text-sm mb-4">{tr("onboardingBody")}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={tr("language")}>
          <div className="grid grid-cols-2 gap-2">
            {(["en", "fa"] as const).map((value) => (
              <Button key={value} variant={settingsDraft.language === value ? "primary" : "secondary"} className="w-full" onClick={() => setSettingsDraft({ ...settingsDraft, language: value })}>
                {tr(value === "en" ? "english" : "persian")}
              </Button>
            ))}
          </div>
        </Field>
        <Field label={tr("theme")}>
          <div className="grid grid-cols-2 gap-2">
            {(["light", "dark"] as const).map((value) => (
              <Button key={value} variant={settingsDraft.theme === value ? "primary" : "secondary"} className="w-full" onClick={() => setSettingsDraft({ ...settingsDraft, theme: value })}>
                {tr(value)}
              </Button>
            ))}
          </div>
        </Field>
      </div>
      <div className="mt-4 flex gap-2">
        <Button onClick={() => void saveSettings(undefined, true)} disabled={busy === "settings"}>{busy === "settings" ? tr("loading") : tr("continue")}</Button>
      </div>
    </Card>
  );

  const settingsPanel = showSettings && (
    <Card className="mb-4">
      <SectionTitle title={tr("settings")} action={<Button variant="secondary" onClick={() => setShowSettings(false)}>{tr("close")}</Button>} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={tr("language")}>
          <div className="grid grid-cols-2 gap-2">
            {(["en", "fa"] as const).map((value) => (
              <Button key={value} variant={settingsDraft.language === value ? "primary" : "secondary"} className="w-full" onClick={() => setSettingsDraft({ ...settingsDraft, language: value })}>
                {tr(value === "en" ? "english" : "persian")}
              </Button>
            ))}
          </div>
        </Field>
        <Field label={tr("theme")}>
          <div className="grid grid-cols-2 gap-2">
            {(["light", "dark"] as const).map((value) => (
              <Button key={value} variant={settingsDraft.theme === value ? "primary" : "secondary"} className="w-full" onClick={() => setSettingsDraft({ ...settingsDraft, theme: value })}>
                {tr(value)}
              </Button>
            ))}
          </div>
        </Field>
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
      <div className="mt-4 flex flex-wrap gap-4 items-center">
        <label className="flex items-center gap-2 text-sm text-[var(--text)] m-0">
          <input type="checkbox" style={{ width: 18, height: 18 }} checked={settingsDraft.notifications_enabled} onChange={(e) => setSettingsDraft({ ...settingsDraft, notifications_enabled: e.target.checked })} />
          {tr("notifications")}
        </label>
        <label className="flex items-center gap-2 text-sm text-[var(--text)] m-0">
          <input type="checkbox" style={{ width: 18, height: 18 }} checked={persianDigits} onChange={(e) => setPersianDigits(e.target.checked)} />
          {tr("persianDigits")}
        </label>
        <span className="chip">{rtl ? tr("rtl") : "LTR"}</span>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => void saveSettings()} disabled={busy === "settings"}>{busy === "settings" ? tr("loading") : tr("save")}</Button>
        <Button variant="secondary" onClick={() => void run("export-json", async () => { const r = await api.exportData("json"); download(r.filename || "export.json", r.content); }, tr("download"))}>{tr("exportJson")}</Button>
        <Button variant="secondary" onClick={() => void run("export-csv", async () => { const r = await api.exportData("csv"); download(r.filename || "export.csv", r.content); }, tr("download"))}>{tr("exportCsv")}</Button>
        <Button variant="danger" onClick={() => { if (window.confirm(tr("deleteConfirm"))) void run("delete-me", async () => { await api.deleteMe(); window.location.reload(); }); }}>{tr("deleteMyData")}</Button>
      </div>
    </Card>
  );
  const personal = (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Stat label={tr("sections")} value={sections.length} lang={lang} persianDigits={persianDigits} />
        <Stat label={tr("todos")} value={`${n(doneCount)}/${n(todos.length)}`} lang={lang} persianDigits={persianDigits} />
      </div>

      <Card>
        <SectionTitle title={tr("sections")} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
          <Field label={tr("name")}><input value={sectionForm.name} onChange={(e) => setSectionForm({ ...sectionForm, name: e.target.value })} /></Field>
          <Field label={tr("color")}>
            <div className="flex flex-wrap gap-2">
              {SECTION_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={`${tr("color")} ${color}`}
                  title={color}
                  onClick={() => setSectionForm({ ...sectionForm, color })}
                  className={`w-9 h-9 rounded-full border-2 transition-transform ${sectionForm.color === color ? "border-[var(--text)] scale-110" : "border-transparent hover:scale-105"}`}
                  style={{ background: color }}
                />
              ))}
            </div>
          </Field>
        </div>
        <Button onClick={() => void run("add-section", async () => { if (!sectionForm.name.trim()) return; const created = await api.createSection({ name: sectionForm.name.trim(), color: sectionForm.color }); setSections((v) => [...v, created]); setSectionForm({ name: "", color: SECTION_COLORS[sections.length % SECTION_COLORS.length] }); }, tr("saved"))} disabled={busy === "add-section"}>{tr("addSection")}</Button>
        <div className="mt-4 space-y-2">
          {sections.length === 0 ? <Empty text={tr("empty")} /> : sections.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--card2)]">
              <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full shrink-0" style={{ background: s.color || "var(--gold)" }} /><span className="font-medium">{s.name}</span></div>
              <Button variant="danger" onClick={() => void run(`del-sec-${s.id}`, async () => { await api.deleteSection(s.id); setSections((v) => v.filter((x) => x.id !== s.id)); }, tr("deleted"))}>{tr("delete")}</Button>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <SectionTitle title={tr("tables")} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
          <Field label={tr("tableName")}><input value={tableForm.title} onChange={(e) => setTableForm({ ...tableForm, title: e.target.value })} /></Field>
          <Field label={tr("sectionOptional")}>
            <select value={tableForm.section_id} onChange={(e) => setTableForm({ ...tableForm, section_id: e.target.value })}>
              <option value="">{tr("none")}</option>
              {sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label={tr("kind")}>
            <select value={tableForm.table_type} onChange={(e) => setTableForm({ ...tableForm, table_type: e.target.value as Table["table_type"] })}>
              {["tasks", "goals", "habits", "swot", "custom"].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </Field>
          <Field label={tr("period")}>
            <select value={tableForm.period} onChange={(e) => setTableForm({ ...tableForm, period: e.target.value as Table["period"] })}>
              {["daily", "weekly", "monthly"].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </Field>
        </div>
        <Button onClick={() => void run("add-table", async () => {
          if (!tableForm.title.trim()) return;
          const created = await api.createTable({ title: tableForm.title.trim(), table_type: tableForm.table_type, period: tableForm.period, section_id: tableForm.section_id ? Number(tableForm.section_id) : undefined });
          setTables((v) => [...v, created]); setTableForm({ title: "", table_type: "custom", period: "weekly", section_id: "" }); setSelectedTableId(created.id); setRulesText(JSON.stringify(created.rule || {}, null, 2));
        }, tr("saved"))}>{tr("addTable")}</Button>

        <div className="mt-4 grid grid-cols-1 gap-2">
          {tables.length === 0 ? <Empty text={tr("empty")} /> : tables.map((tbl) => (
            <button key={tbl.id} onClick={() => { setSelectedTableId(tbl.id); setRulesText(JSON.stringify(tbl.rule || {}, null, 2)); }} className={`text-left p-3 rounded-xl border ${selectedTableId === tbl.id ? "border-[var(--gold)] bg-[rgba(215,180,106,0.08)]" : "border-[var(--border)] bg-[var(--card2)]"}`}>
              <div className="flex items-center justify-between gap-2"><span className="font-medium">{tbl.title}</span><Badge tone="muted">{tbl.table_type}</Badge></div>
              <div className="muted text-xs mt-1">{tbl.period}</div>
            </button>
          ))}
        </div>
      </Card>

      {selectedTable && (
        <Card>
          <SectionTitle title={`${tr("manage")}: ${selectedTable.title}`} action={<Button variant="danger" onClick={() => void run("del-table", async () => { await api.deleteTable(selectedTable.id); setTables((v) => v.filter((x) => x.id !== selectedTable.id)); setSelectedTableId(null); }, tr("deleted"))}>{tr("delete")}</Button>} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
            <Field label={tr("rules")}>
              <textarea rows={5} value={rulesText} onChange={(e) => setRulesText(e.target.value)} />
            </Field>
            <div className="space-y-3">
              <Field label={tr("period")}><input value={resultPeriod} onChange={(e) => setResultPeriod(e.target.value)} placeholder="2026-W15 / 2026-04" /></Field>
              <div className="flex gap-2 flex-wrap">
                <Button variant="secondary" onClick={() => void run("save-rules", async () => { const rules = parseJson(rulesText); const updated = await api.patchTableRules(selectedTable.id, (rules ?? {}) as TableRule); setTables((v) => v.map((x) => x.id === updated.id ? { ...x, ...updated } : x)); }, tr("saved"))}>{tr("save")}</Button>
                <Button variant="secondary" onClick={() => void loadTableDetails(selectedTable.id)}>{tr("refresh")}</Button>
              </div>
              <div className="flex items-center gap-4">
                <DonutChart value={Number(tableResult?.result?.percent || 0)} max={100} label={tr("score")} />
                <div>
                  <div className="muted text-xs">{tr("score")}</div>
                  <div className="text-xl font-semibold text-[var(--gold)]">{n(Number(tableResult?.result?.percent || 0))}</div>
                  <div className="mt-1"><Badge>{tr("grade")}: {tableResult?.result?.grade || "-"}</Badge></div>
                </div>
              </div>
            </div>
          </div>

          <div className="mb-4">
            <div className="muted text-xs mb-2">{tr("trend")}</div>
            {trendValues.length > 1 ? <LineChart values={trendValues} /> : <Empty text={tr("noData")} />}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
            <Field label={tr("name")}><input value={entryForm.name} onChange={(e) => setEntryForm({ ...entryForm, name: e.target.value })} /></Field>
            <Field label={tr("score")}><input value={entryForm.score} onChange={(e) => setEntryForm({ ...entryForm, score: e.target.value })} placeholder={tr("scorePlaceholder")} /></Field>
            <Field label="weight"><input value={entryForm.weight} onChange={(e) => setEntryForm({ ...entryForm, weight: e.target.value })} /></Field>
            <Field label={tr("description")}><input value={entryForm.description} onChange={(e) => setEntryForm({ ...entryForm, description: e.target.value })} /></Field>
          </div>
          <Button onClick={() => void run("add-entry", async () => {
            if (!entryForm.name.trim()) return;
            const created = await api.createTableEntry(selectedTable.id, { name: entryForm.name.trim(), weight: entryForm.weight || "1", score: entryForm.score || "0", description: entryForm.description });
            setTableEntries((v) => [created, ...v]); setEntryForm({ name: "", weight: "1", score: "", description: "" }); await loadTableDetails(selectedTable.id);
          }, tr("saved"))}>{tr("addRow")}</Button>

          <div className="mt-4 space-y-2">
            {tableEntries.length === 0 ? <Empty text={tr("empty")} /> : tableEntries.map((e) => (
              <div key={e.id} className="p-3 rounded-xl bg-[var(--card2)] flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap"><Badge tone="muted">#{n(e.id)}</Badge><span className="font-medium">{e.name}</span><Badge>{tr("score")}: {n(e.score)}</Badge><Badge tone="muted">w {n(e.weight)}</Badge></div>
                  {e.description ? <div className="text-xs muted">{e.description}</div> : null}
                </div>
                <Button variant="danger" onClick={() => void run(`del-entry-${e.id}`, async () => { await api.deleteEntry(e.id); setTableEntries((v) => v.filter((x) => x.id !== e.id)); }, tr("deleted"))}>{tr("delete")}</Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <SectionTitle title={tr("todos")} />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
          <Field label={tr("title")}><input value={todoForm.title} onChange={(e) => setTodoForm({ ...todoForm, title: e.target.value })} /></Field>
          <Field label={tr("notes")}><input value={todoForm.notes} onChange={(e) => setTodoForm({ ...todoForm, notes: e.target.value })} /></Field>
          <Field label={tr("dueAt")}><input type="datetime-local" value={todoForm.due_at} onChange={(e) => setTodoForm({ ...todoForm, due_at: e.target.value })} /></Field>
        </div>
        <Button onClick={() => void run("add-todo", async () => {
          if (!todoForm.title.trim()) return;
          const created = await api.createTodo({ title: todoForm.title.trim(), notes: todoForm.notes || undefined, due_at: fromLocalInput(todoForm.due_at) || null, priority: "medium", status: "open" });
          setTodos((v) => [created, ...v]); setTodoForm({ title: "", notes: "", due_at: "" });
        }, tr("saved"))}>{tr("addTodo")}</Button>
        <div className="mt-4 space-y-2">
          {todos.length === 0 ? <Empty text={tr("empty")} /> : todos.map((todo) => (
            <div key={todo.id} className="p-3 rounded-xl bg-[var(--card2)] flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className={`font-medium ${todo.status === "done" ? "line-through opacity-60" : ""}`}>{todo.title}</span>
                  <Badge tone={todo.status === "done" ? "muted" : "gold"}>{todo.status === "done" ? tr("done") : tr("open")}</Badge>
                </div>
                {todo.notes ? <div className="muted text-sm mt-1">{todo.notes}</div> : null}
                {todo.due_at ? <div className="muted text-xs mt-1">{new Date(todo.due_at).toLocaleString(lang === "fa" ? "fa-IR" : "en-US")}</div> : null}
              </div>
              <div className="flex gap-2 flex-wrap justify-end">
                <Button variant="secondary" onClick={() => void run(`todo-${todo.id}`, async () => { const updated = await api.patchTodo(todo.id, { status: todo.status === "done" ? "open" : "done" }); setTodos((v) => v.map((x) => x.id === todo.id ? { ...x, ...updated } : x)); })}>{todo.status === "done" ? tr("markOpen") : tr("markDone")}</Button>
                <Button variant="danger" onClick={() => void run(`del-todo-${todo.id}`, async () => { await api.deleteTodo(todo.id); setTodos((v) => v.filter((x) => x.id !== todo.id)); }, tr("deleted"))}>{tr("delete")}</Button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
  const groupTab = (
    <div className="space-y-4">
      <Card>
        <SectionTitle title={tr("groups")} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
          <Field label={tr("name")}><input value={groupForm.name} onChange={(e) => setGroupForm({ name: e.target.value })} /></Field>
          <div className="flex items-end"><Button onClick={() => void run("create-group", async () => { if (!groupForm.name.trim()) return; const g = await api.createGroup({ name: groupForm.name.trim() }); setGroups((v) => [...v, g]); setSelectedGroupId(g.id); setGroupForm({ name: "" }); }, tr("saved"))}>{tr("createGroup")}</Button></div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={tr("joinToken")}><input value={joinToken} onChange={(e) => setJoinToken(e.target.value)} /></Field>
          <div className="flex items-end gap-2">
            <Button variant="secondary" onClick={() => void run("join-group", async () => { if (!joinToken.trim()) return; const g = await api.joinInvite(joinToken.trim()); setGroups((v) => v.some((x) => x.id === g.id) ? v : [...v, g]); setSelectedGroupId(g.id); setJoinToken(""); }, tr("saved"))}>{tr("join")}</Button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {groups.length === 0 ? <Empty text={tr("empty")} /> : groups.map((g) => (
            <button key={g.id} onClick={() => setSelectedGroupId(g.id)} className={`px-3 py-2 rounded-xl border ${selectedGroupId === g.id ? "border-[var(--gold)] bg-[rgba(215,180,106,0.08)]" : "border-[var(--border)] bg-[var(--card2)]"}`}>
              {g.name}
            </button>
          ))}
        </div>
      </Card>

      {selectedGroup && (
        <>
          <Card>
            <SectionTitle title={`${tr("manage")}: ${selectedGroup.name}`} action={<Badge tone="muted">{selectedGroup.role || tr("member")}</Badge>} />
            <div className="flex flex-wrap gap-2 items-end">
              <Button variant="secondary" onClick={() => void run("invite", async () => {
                const r = await api.createInvite(selectedGroup.id, { expires_in_hours: 72, max_uses: 50 });
                setInviteLink(r.link);
              }, tr("saved"))}>{tr("createInvite")}</Button>
              {inviteLink ? <Button variant="secondary" onClick={() => { void navigator.clipboard?.writeText(inviteLink); setNotice({ kind: "ok", text: tr("copied") }); }}>{tr("copy")}</Button> : null}
            </div>
            {inviteLink ? <div className="mt-3 p-3 rounded-xl bg-[var(--card2)] text-sm break-all"><span className="muted">{tr("inviteLink")}: </span>{inviteLink}</div> : null}
            <p className="muted text-sm mt-3">{tr("myEntriesOnly")}</p>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <SectionTitle title={tr("members")} />
              <div className="space-y-2">
                {members.length === 0 ? <Empty text={tr("empty")} /> : members.map((m) => (
                  <div key={m.user_id} className="p-3 rounded-xl bg-[var(--card2)] flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium">{m.first_name || `${tr("member")} ${n(m.user_id)}`}</div>
                      <div className="muted text-xs">{tr("role")}: {m.role}</div>
                    </div>
                    <div className="flex gap-2 flex-wrap justify-end">
                      <select value={m.role} disabled={m.role === "owner"} onChange={(e) => void run(`role-${m.user_id}`, async () => { const updated = await api.patchMember(selectedGroup.id, m.user_id, { role: e.target.value as "co_leader" | "member" }); setMembers((v) => v.map((x) => x.user_id === m.user_id ? { ...x, role: updated.role } : x)); }, tr("saved"))} style={{ width: 130 }}>
                        {m.role === "owner" ? <option value="owner">{tr("owner")}</option> : null}
                        <option value="co_leader">co-leader</option>
                        <option value="member">{tr("member")}</option>
                      </select>
                      <Button variant="danger" disabled={m.role === "owner"} onClick={() => void run(`del-member-${m.user_id}`, async () => { await api.deleteMember(selectedGroup.id, m.user_id); setMembers((v) => v.filter((x) => x.user_id !== m.user_id)); }, tr("deleted"))}>{tr("delete")}</Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <SectionTitle title={tr("leaderboard")} />
              {leaderboard.length === 0 ? <Empty text={tr("empty")} /> : (
                <>
                  <BarChart values={leaderboard.slice(0, 6).map((r) => Number(r.percent || 0))} labels={leaderboard.slice(0, 6).map((r) => (r.first_name || String(r.user_id)).slice(0, 6))} />
                  <div className="mt-3 space-y-2">
                    {leaderboard.map((r, i) => (
                      <div key={`${r.user_id}-${i}`} className="flex items-center justify-between p-2 rounded-lg bg-[var(--card2)]">
                        <div className="flex items-center gap-2"><Badge>{n(i + 1)}</Badge><span>{r.first_name || `${tr("member")} ${n(r.user_id)}`}</span></div>
                        <div className="font-semibold text-[var(--gold)]">{n(Number(r.percent || 0))}% <span className="muted text-xs">{r.grade}</span></div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </Card>
          </div>

          <Card>
            <SectionTitle title={tr("groupTables")} />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
              <Field label={tr("tableName")}><input value={groupTableForm.title} onChange={(e) => setGroupTableForm({ ...groupTableForm, title: e.target.value })} /></Field>
              <Field label={tr("kind")}>
                <select value={groupTableForm.table_type} onChange={(e) => setGroupTableForm({ ...groupTableForm, table_type: e.target.value as Table["table_type"] })}>
                  {["tasks", "goals", "habits", "swot", "custom"].map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </Field>
              <Field label={tr("period")}>
                <select value={groupTableForm.period} onChange={(e) => setGroupTableForm({ ...groupTableForm, period: e.target.value as Table["period"] })}>
                  {["daily", "weekly", "monthly"].map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </Field>
            </div>
            <Button onClick={() => void run("group-table", async () => { if (!groupTableForm.title.trim()) return; await api.createGroupTable(selectedGroup.id, { title: groupTableForm.title.trim(), table_type: groupTableForm.table_type, period: groupTableForm.period }); setGroupTableForm({ title: "", table_type: "custom", period: "weekly" }); await loadGroupDetails(selectedGroup.id); }, tr("saved"))}>{tr("addTable")}</Button>
            <div className="mt-4 flex flex-wrap gap-2">
              {groupTables.length === 0 ? <Empty text={tr("empty")} /> : groupTables.map((t) => (
                <button key={t.id} onClick={() => setSelectedGroupTableId(t.id)} className={`px-3 py-2 rounded-xl border ${selectedGroupTableId === t.id ? "border-[var(--gold)] bg-[rgba(215,180,106,0.08)]" : "border-[var(--border)] bg-[var(--card2)]"}`}>{t.title}</button>
              ))}
            </div>
          </Card>

          <Card>
            <SectionTitle title={tr("groupEntries")} />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
              <Field label={tr("selectTable")}>
                <select value={selectedGroupTableId ?? ""} onChange={(e) => setSelectedGroupTableId(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">{tr("none")}</option>
                  {groupTables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                </select>
              </Field>
              <Field label={tr("name")}><input value={groupEntryForm.name} onChange={(e) => setGroupEntryForm({ ...groupEntryForm, name: e.target.value })} /></Field>
              <Field label={tr("score")}><input value={groupEntryForm.score} onChange={(e) => setGroupEntryForm({ ...groupEntryForm, score: e.target.value })} /></Field>
              <Field label="weight"><input value={groupEntryForm.weight} onChange={(e) => setGroupEntryForm({ ...groupEntryForm, weight: e.target.value })} /></Field>
            </div>
            <Field label={tr("description")}><textarea rows={2} value={groupEntryForm.description} onChange={(e) => setGroupEntryForm({ ...groupEntryForm, description: e.target.value })} /></Field>
            <Button onClick={() => void run("group-entry", async () => {
              if (!selectedGroupTableId || !groupEntryForm.name.trim()) return;
              await api.createGroupEntry(selectedGroup.id, selectedGroupTableId, { name: groupEntryForm.name.trim(), weight: groupEntryForm.weight || "1", score: groupEntryForm.score || "0", description: groupEntryForm.description });
              setGroupEntryForm({ name: "", weight: "1", score: "", description: "" });
              await loadGroupDetails(selectedGroup.id);
            }, tr("saved"))}>{tr("addEntry")}</Button>
            <div className="mt-4 space-y-2">
              {groupEntries.length === 0 ? <Empty text={tr("empty")} /> : groupEntries.map((e) => (
                <div key={e.id} className="p-3 rounded-xl bg-[var(--card2)]">
                  <div className="flex items-center gap-2 mb-1 flex-wrap"><Badge tone="muted">#{n(e.id)}</Badge><span className="font-medium">{e.first_name ? `${e.first_name}: ` : ""}{e.name}</span>{e.table_id ? <Badge tone="muted">{tr("tableName")}: {n(e.table_id)}</Badge> : null}<Badge>{n(e.score)}</Badge><Badge tone="muted">w {n(e.weight)}</Badge></div>
                  {e.description ? <div className="text-xs muted">{e.description}</div> : null}
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
  const messagesTab = (
    <div className="space-y-4">
      <Card>
        <SectionTitle title={tr("reminders")} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
          <Field label={tr("title")}><input value={reminderForm.text} onChange={(e) => setReminderForm({ ...reminderForm, text: e.target.value })} /></Field>
          <Field label={tr("remindAt")}><input type="datetime-local" value={reminderForm.due_at} onChange={(e) => setReminderForm({ ...reminderForm, due_at: e.target.value })} /></Field>
          <Field label={tr("recurring")}>
            <select value={reminderForm.recurrence} onChange={(e) => setReminderForm({ ...reminderForm, recurrence: e.target.value as Reminder["recurrence"] })}>
              <option value="once">{tr("oneTime")}</option>
              <option value="daily">daily</option>
              <option value="weekly">weekly</option>
              <option value="monthly">monthly</option>
            </select>
          </Field>
        </div>
        <Button onClick={() => void run("add-reminder", async () => {
          const due = fromLocalInput(reminderForm.due_at);
          if (!reminderForm.text.trim() || !due) return;
          const created = await api.createReminder({ text: reminderForm.text.trim(), due_at: due, recurrence: reminderForm.recurrence, timezone: settingsDraft.timezone || "UTC" });
          setReminders((v) => [created, ...v]);
          setReminderForm({ text: "", due_at: "", recurrence: "once" });
        }, tr("saved"))}>{tr("addReminder")}</Button>
      </Card>

      <div className="space-y-3">
        {reminders.length === 0 ? <Card><Empty text={tr("empty")} /></Card> : reminders.map((r) => (
          <Card key={r.id}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="font-semibold">{r.text}</div>
                  <Badge tone={r.status === "done" ? "muted" : "gold"}>{r.status}</Badge>
                  <Badge tone="muted">{r.recurrence === "once" ? tr("oneTime") : r.recurrence}</Badge>
                </div>
                <div className="muted text-xs mt-2">
                  {new Date(r.due_at).toLocaleString(lang === "fa" ? "fa-IR" : "en-US")} • {r.timezone}
                </div>
              </div>
              <Button variant="danger" onClick={() => void run(`del-rem-${r.id}`, async () => { await api.deleteReminder(r.id); setReminders((v) => v.filter((x) => x.id !== r.id)); }, tr("deleted"))}>{tr("delete")}</Button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void run(`done-rem-${r.id}`, async () => { const updated = await api.patchReminder(r.id, { status: "done" }); setReminders((v) => v.map((x) => x.id === r.id ? { ...x, ...updated } : x)); }, tr("saved"))}>{tr("done")}</Button>
              <Button variant="secondary" onClick={() => void run(`snooze-rem-${r.id}`, async () => { const next = new Date(Date.now() + 30 * 60 * 1000).toISOString(); const updated = await api.patchReminder(r.id, { due_at: next, status: "snoozed" }); setReminders((v) => v.map((x) => x.id === r.id ? { ...x, ...updated } : x)); }, tr("saved"))}>{tr("snooze")}</Button>
              <Button variant="secondary" onClick={() => openBotLink(`reminder_${r.id}`)}>{tr("openBot")}</Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
  const supportTab = (
    <div className="space-y-4">
      <Card>
        <SectionTitle title={tr("supportTitle")} action={me?.settings.supporter_badge ? <Badge>⭐ {tr("supporterBadge")}</Badge> : undefined} />
        <p className="muted text-sm mb-4">{tr("supportBody")}</p>
        <div className="flex flex-wrap gap-2 mb-4">
          {PRESET_STARS.map((v) => (
            <button key={v} onClick={() => { setStars(v); setCustomStars(String(v)); }} className={`px-4 py-2 rounded-xl border ${stars === v ? "border-[var(--gold)] bg-[rgba(215,180,106,0.12)] text-[var(--gold)]" : "border-[var(--border)] bg-[var(--card2)]"}`}>
              {n(v)} ⭐
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <Field label={tr("customStars")}>
            <input value={customStars} onChange={(e) => { setCustomStars(e.target.value); setStars(Math.max(1, num(e.target.value, 1))); }} />
          </Field>
          <Button onClick={() => void run("invoice", async () => {
            const amount = Math.max(1, Math.floor(stars));
            const r = await api.invoiceLink(amount);
            if (r?.url) {
              const tg = (window as unknown as { Telegram?: { WebApp?: { openInvoice?: (url: string, cb?: (s: string) => void) => void; openLink?: (url: string) => void } } }).Telegram?.WebApp;
              if (tg?.openInvoice) tg.openInvoice(r.url, () => undefined);
              else if (tg?.openLink) tg.openLink(r.url);
              else window.open(r.url, "_blank");
            }
          }, tr("saved"))}>{tr("createInvoice")}</Button>
        </div>
      </Card>

      <Card>
        <SectionTitle title={tr("exportData")} />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => void run("export-json2", async () => { const r = await api.exportData("json"); download(r.filename || "export.json", r.content); }, tr("download"))}>{tr("exportJson")}</Button>
          <Button variant="secondary" onClick={() => void run("export-csv2", async () => { const r = await api.exportData("csv"); download(r.filename || "export.csv", r.content); }, tr("download"))}>{tr("exportCsv")}</Button>
        </div>
      </Card>
    </div>
  );

  const body = tab === "personal" ? personal : tab === "group" ? groupTab : tab === "messages" ? messagesTab : supportTab;

  return (
    <div className={rtl ? "rtl" : ""}>
      <div className="max-w-5xl mx-auto px-4 pt-5 safe-bottom">
        {header}
        {notice && <div className={`mb-4 p-3 rounded-xl text-sm ${notice.kind === "ok" ? "bg-emerald-500/15 text-emerald-200 border border-emerald-500/20" : "bg-red-500/15 text-red-200 border border-red-500/20"}`}>{notice.text}</div>}
        {onboardingCard}
        {settingsPanel}
        <div className="fade-in" key={tab}>{body}</div>
      </div>

      <nav className="tabbar">
        <div className="max-w-5xl mx-auto grid grid-cols-4 gap-1 px-2 py-2">
          {([
            ["personal", tr("personal"), "◔"],
            ["group", tr("group"), "◍"],
            ["messages", tr("messages"), "◌"],
            ["support", tr("support"), "★"]
          ] as const).map(([id, label, icon]) => (
            <button key={id} onClick={() => setTab(id)} className={`py-2 rounded-xl text-xs font-medium ${tab === id ? "text-[var(--gold)] bg-[rgba(215,180,106,0.1)]" : "text-[var(--muted)]"}`}>
              <div className="text-base leading-none mb-1">{icon}</div>
              <div>{label}</div>
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
