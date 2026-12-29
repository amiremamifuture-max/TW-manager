// Time & Work Manager — Cloudflare Worker backend + static Mini App host.
// Port of the FastAPI service (backend/app/main.py, access.py, services.py, core/scoring.py) to Workers + D1.
import { EMBEDDED_ASSETS } from "./embedded-assets";

export interface Env {
  DB: D1Database;
  APP_URL: string;
  BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
  BOT_USERNAME?: string;
  ADMIN_USER_IDS?: string;
  /** Test-only override of the Bot API origin (defaults to https://api.telegram.org). */
  TG_API_BASE?: string;
}

type TgUser = { id: number; first_name?: string; username?: string; language_code?: string };
type Dict = Record<string, any>;

/* ------------------------------------------------------------------ errors / http helpers */

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function bad(status: number, message: string): never {
  throw new ApiError(status, message);
}

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

function nowIso(): string {
  return new Date().toISOString();
}

function errorResponse(e: unknown): Response {
  if (e instanceof ApiError) return json({ detail: e.message }, e.status);
  console.error("Unhandled error:", e instanceof Error ? e.stack || e.message : String(e));
  return json({ detail: "Internal server error" }, 500);
}

/* ------------------------------------------------------------------ validation helpers */

function isPlainObject(v: unknown): v is Dict {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function needString(v: unknown, field: string, min = 1, max = 5000): string {
  if (typeof v !== "string") bad(422, `${field}: Input should be a valid string`);
  const s = v as string;
  if (s.length < min) bad(422, `${field}: String should have at least ${min} character${min === 1 ? "" : "s"}`);
  if (s.length > max) bad(422, `${field}: String should have at most ${max} characters`);
  return s;
}

function optString(v: unknown, field: string, def: string, max = 5000): string {
  if (v === undefined || v === null) return def;
  if (typeof v !== "string") bad(422, `${field}: Input should be a valid string`);
  const s = v as string;
  if (s.length > max) bad(422, `${field}: String should have at most ${max} characters`);
  return s;
}

function needEnum<T extends string>(v: unknown, field: string, allowed: readonly T[], def?: T): T {
  if (v === undefined || v === null) {
    if (def !== undefined) return def;
    bad(422, `${field}: Field required`);
  }
  if (typeof v !== "string" || !allowed.includes(v as T)) bad(422, `${field}: Input should be one of ${allowed.join(", ")}`);
  return v as T;
}

function optInt(v: unknown, field: string, def: number, min = -100000, max = 100000): number {
  if (v === undefined || v === null) return def;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n)) bad(422, `${field}: Input should be a valid integer`);
  if (n < min || n > max) bad(422, `${field}: Input should be between ${min} and ${max}`);
  return n;
}

/** Importance 1..5 (team plan colour tag). */
function importanceOf(v: unknown, def?: number): number {
  if (v === undefined || v === null) {
    if (def !== undefined) return def;
    bad(422, "importance: Field required");
  }
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n)) bad(422, "importance: Input should be a valid integer");
  if (n < 1 || n > 5) bad(422, "importance: Input should be between 1 and 5");
  return n;
}

function optBool(v: unknown, field: string, def: boolean): boolean {
  if (v === undefined || v === null) return def;
  if (typeof v !== "boolean") bad(422, `${field}: Input should be a valid boolean`);
  return v as boolean;
}

/** Datetime string -> ISO-8601 UTC ("...Z"). Naive values are treated as UTC. */
function toInstant(v: unknown, field: string): string {
  if (typeof v !== "string" || !v.trim()) bad(422, `${field}: Input should be a valid datetime`);
  let s = (v as string).trim();
  if (!/([zZ]|[+-]\d{2}:?\d{2})$/.test(s)) s += "Z";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) bad(422, `${field}: Input should be a valid datetime`);
  return d.toISOString();
}

function normInstant(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  let s = v.trim();
  if (!/([zZ]|[+-]\d{2}:?\d{2})$/.test(s)) s = s.replace(" ", "T") + "Z";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? v : d.toISOString();
}

function parseBody(raw: string): Dict {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    if (!isPlainObject(data)) bad(422, "Body should be a JSON object");
    return data;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    bad(400, "Invalid JSON payload");
  }
}

/* ------------------------------------------------------------------ Telegram initData auth */

const encoder = new TextEncoder();

async function hmacSha256(key: BufferSource, msg: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, encoder.encode(msg));
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyInitData(initData: string, token: string): Promise<TgUser> {
  if (!initData) bad(401, "Missing Telegram authentication");
  if (!token) bad(401, "Missing Telegram authentication");
  const values = new URLSearchParams(initData);
  const receivedHash = values.get("hash");
  if (!receivedHash) bad(401, "Missing Telegram authentication");
  const pairs: [string, string][] = [];
  values.forEach((value, key) => {
    if (key !== "hash") pairs.push([key, value]);
  });
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheck = pairs.map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = await hmacSha256(encoder.encode("WebAppData"), token);
  const expected = toHex(await hmacSha256(secret, dataCheck));
  if (!timingSafeEqual(expected, receivedHash!)) bad(401, "Invalid Telegram signature");
  let authDate = 0;
  let user: any = null;
  try {
    authDate = Number(values.get("auth_date"));
    user = JSON.parse(values.get("user") || "null");
  } catch {
    bad(401, "Malformed Telegram authentication");
  }
  const now = Date.now() / 1000;
  if (!authDate || Number.isNaN(authDate)) bad(401, "Malformed Telegram authentication");
  if (now - authDate > 86400) bad(401, "Expired Telegram authentication");
  if (authDate - now > 300) bad(401, "Invalid Telegram authentication time");
  if (!isPlainObject(user) || typeof user.id !== "number" || !Number.isInteger(user.id)) bad(401, "Invalid Telegram user");
  return user as TgUser;
}

async function authenticate(request: Request, env: Env): Promise<TgUser> {
  const initData = (request.headers.get("X-Telegram-Init-Data") || "").trim();
  return verifyInitData(initData, env.BOT_TOKEN);
}

/* ------------------------------------------------------------------ scoring engine (port of core/scoring.py) */

type GradeBand = { min_percent: string; label: string };
type Rule = {
  score_min: string; score_max: string; weight_min: string; weight_max: string; weight_default: string;
  aggregation: string; normalize_percent: boolean; formula: string; grade_scale: GradeBand[];
};

const Q_DECIMALS = 4;
const q = (x: number): string => (Object.is(x, -0) ? 0 : x).toFixed(Q_DECIMALS);
const AGGREGATIONS = ["weighted_sum", "weighted_average", "plain_sum", "product", "formula"] as const;
const DEFAULT_GRADE_SCALE: GradeBand[] = [
  { min_percent: "97", label: "A+" }, { min_percent: "93", label: "A" }, { min_percent: "90", label: "A-" },
  { min_percent: "87", label: "B+" }, { min_percent: "83", label: "B" }, { min_percent: "80", label: "B-" },
  { min_percent: "77", label: "C+" }, { min_percent: "73", label: "C" }, { min_percent: "70", label: "C-" },
  { min_percent: "60", label: "D" }, { min_percent: "0", label: "F" },
];

function D(value: unknown): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) bad(422, `Invalid number: ${value}`);
    return value;
  }
  const s = String(value ?? "").trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) bad(422, `Invalid number: ${value}`);
  const n = Number(s);
  if (!Number.isFinite(n)) bad(422, `Invalid number: ${value}`);
  return n;
}

class FormulaParser {
  private pos = 0;
  private readonly s: string;
  constructor(s: string) {
    this.s = s;
  }
  private ws() {
    while (this.pos < this.s.length && /\s/.test(this.s[this.pos])) this.pos++;
  }
  private peek(): string {
    this.ws();
    return this.s[this.pos] || "";
  }
  parse(): void {
    this.expr();
    this.ws();
    if (this.pos !== this.s.length) bad(422, "Invalid formula syntax");
  }
  private expr(): void {
    this.term();
    for (;;) {
      const c = this.peek();
      if (c === "+" || c === "-") { this.pos++; this.term(); } else return;
    }
  }
  private term(): void {
    this.unary();
    for (;;) {
      const c = this.peek();
      if (c === "*" || c === "/") { this.pos++; this.unary(); } else return;
    }
  }
  private unary(): void {
    const c = this.peek();
    if (c === "+" || c === "-") { this.pos++; this.unary(); return; }
    this.primary();
  }
  private primary(): void {
    this.ws();
    const c = this.s[this.pos] || "";
    if (c === "(") {
      this.pos++;
      this.expr();
      if (this.peek() !== ")") bad(422, "Invalid formula syntax");
      this.pos++;
      return;
    }
    const rest = this.s.slice(this.pos);
    const num = /^(\d+\.?\d*|\.\d+)/.exec(rest);
    if (num) { this.pos += num[0].length; return; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (id) {
      if (id[0] !== "weight" && id[0] !== "score") bad(422, "Formula may only use weight and score");
      this.pos += id[0].length;
      return;
    }
    bad(422, "Invalid formula syntax");
  }
}

function validateFormula(formula: unknown): string {
  if (typeof formula !== "string" || !formula || formula.length > 200) bad(422, "Invalid formula");
  new FormulaParser(formula as string).parse();
  return formula as string;
}

function evalFormulaStep(formula: string, weight: number, score: number): number {
  // Safe recursive-descent evaluator (same grammar as FormulaParser).
  let pos = 0;
  const s = formula;
  const ws = () => { while (pos < s.length && /\s/.test(s[pos])) pos++; };
  const peek = () => { ws(); return s[pos] || ""; };
  const expr = (): number => {
    let v = term();
    for (;;) {
      const c = peek();
      if (c === "+") { pos++; v += term(); }
      else if (c === "-") { pos++; v -= term(); }
      else return v;
    }
  };
  const term = (): number => {
    let v = unary();
    for (;;) {
      const c = peek();
      if (c === "*") { pos++; v *= unary(); }
      else if (c === "/") {
        pos++;
        const r = unary();
        if (r === 0) bad(422, "Division by zero in formula");
        v /= r;
      } else return v;
    }
  };
  const unary = (): number => {
    const c = peek();
    if (c === "+") { pos++; return unary(); }
    if (c === "-") { pos++; return -unary(); }
    return primary();
  };
  const primary = (): number => {
    ws();
    const c = s[pos] || "";
    if (c === "(") {
      pos++;
      const v = expr();
      if (peek() !== ")") bad(422, "Invalid formula syntax");
      pos++;
      return v;
    }
    const rest = s.slice(pos);
    const num = /^(\d+\.?\d*|\.\d+)/.exec(rest);
    if (num) { pos += num[0].length; return Number(num[0]); }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (id) {
      if (id[0] !== "weight" && id[0] !== "score") bad(422, "Formula may only use weight and score");
      pos += id[0].length;
      return id[0] === "weight" ? weight : score;
    }
    bad(422, "Invalid formula syntax");
  };
  const out = expr();
  ws();
  if (pos !== s.length) bad(422, "Invalid formula syntax");
  return out;
}

function validateBands(bands: GradeBand[]): void {
  if (bands.length > 50) bad(422, "Too many grade bands");
  for (const b of bands) {
    if (typeof b.min_percent !== "string" || Number.isNaN(Number(b.min_percent))) bad(422, "Invalid grade band threshold");
    D(b.min_percent);
    if (typeof b.label !== "string" || !b.label.trim() || b.label.length > 32) bad(422, "Grade band labels must be 1-32 characters");
  }
}

function validateRule(rule: Rule, bands?: GradeBand[]): void {
  const smin = D(rule.score_min), smax = D(rule.score_max), wmin = D(rule.weight_min), wmax = D(rule.weight_max), wdef = D(rule.weight_default);
  if (smin > smax) bad(422, "score_min must be <= score_max");
  if (wmin > wmax) bad(422, "weight_min must be <= weight_max");
  if (!(wmin <= wdef && wdef <= wmax)) bad(422, "weight_default must be within weight range");
  if (!(AGGREGATIONS as readonly string[]).includes(rule.aggregation)) bad(422, "Unsupported aggregation");
  if (rule.aggregation === "formula") validateFormula(rule.formula);
  if (bands) validateBands(bands);
}

function effectiveBands(rule: Rule): GradeBand[] {
  const bands = rule.grade_scale && rule.grade_scale.length ? rule.grade_scale : DEFAULT_GRADE_SCALE;
  validateBands(bands);
  return bands;
}

function gradeFor(percent: number, bands: GradeBand[]): string {
  const sorted = [...bands].sort((a, b) => D(b.min_percent) - D(a.min_percent));
  for (const band of sorted) if (percent >= D(band.min_percent)) return band.label;
  return "F";
}

function calcEntries(entries: { weight: unknown; score: unknown; name?: string; description?: string }[], rule: Rule): Dict {
  const bands = effectiveBands(rule);
  validateRule(rule, bands);
  const smin = D(rule.score_min), smax = D(rule.score_max), wmin = D(rule.weight_min), wmax = D(rule.weight_max);
  const rows = entries.map((e) => {
    const weight = D(e.weight);
    const score = D(e.score);
    if (weight < wmin || weight > wmax) bad(422, `Weight out of range: ${e.weight}`);
    if (score < smin || score > smax) bad(422, `Score out of range: ${e.score}`);
    return { name: e.name ?? "", description: e.description ?? "", weight, score };
  });
  const items = rows.map((r) => ({ name: r.name, description: r.description, weight: q(r.weight), score: q(r.score), weighted: q(r.weight * r.score) }));
  if (!rows.length) return { items: [], total: "0", max_possible: "0", percent: "0", grade: "F", count: 0 };
  const weights = rows.map((r) => r.weight);
  const scores = rows.map((r) => r.score);
  const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
  let total = 0;
  let maxPossible = 0;
  switch (rule.aggregation) {
    case "weighted_sum":
      total = sum(weights.map((w, i) => w * scores[i]));
      maxPossible = sum(weights.map((w) => w * smax));
      break;
    case "weighted_average": {
      const wt = sum(weights);
      if (wt === 0) bad(422, "Total weight cannot be zero for weighted average");
      total = sum(weights.map((w, i) => w * scores[i])) / wt;
      maxPossible = smax;
      break;
    }
    case "plain_sum":
      total = sum(scores);
      maxPossible = smax * scores.length;
      break;
    case "product":
      total = 1; maxPossible = 1;
      weights.forEach((w, i) => { total *= w * scores[i]; maxPossible *= w * smax; });
      break;
    default: {
      const formula = validateFormula(rule.formula);
      total = sum(weights.map((w, i) => evalFormulaStep(formula, w, scores[i])));
      maxPossible = sum(weights.map((w) => evalFormulaStep(formula, w, smax)));
    }
  }
  let percent = 0;
  if (maxPossible === 0) percent = 0;
  else if (rule.normalize_percent) percent = (total / maxPossible) * 100;
  else percent = total;
  return { items, total: q(total), max_possible: q(maxPossible), percent: q(percent), grade: gradeFor(percent, bands), count: items.length };
}

/* ------------------------------------------------------------------ period labels */

function periodLabel(period: string, when: Date = new Date()): string {
  const y = when.getUTCFullYear(), m = when.getUTCMonth(), d = when.getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  if (period === "daily") return `${y}-${pad(m + 1)}-${pad(d)}`;
  if (period === "monthly") return `${y}-${pad(m + 1)}`;
  const t = new Date(Date.UTC(y, m, d));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${pad(week)}`;
}

function nextDue(dueAtIso: string, recurrence: string): string | null {
  if (recurrence === "once") return null;
  const d = new Date(dueAtIso);
  if (recurrence === "daily") d.setUTCDate(d.getUTCDate() + 1);
  else if (recurrence === "weekly") d.setUTCDate(d.getUTCDate() + 7);
  else if (recurrence === "monthly") {
    const day = Math.min(d.getUTCDate(), 28);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + 1);
    d.setUTCDate(day);
  } else return null;
  return d.toISOString();
}

/* ------------------------------------------------------------------ DB helpers */

async function dbAll<T = any>(env: Env, sql: string, ...args: unknown[]): Promise<T[]> {
  const res = await env.DB.prepare(sql).bind(...args).all<T>();
  return (res.results || []) as T[];
}

async function dbFirst<T = any>(env: Env, sql: string, ...args: unknown[]): Promise<T | null> {
  return (await env.DB.prepare(sql).bind(...args).first<T>()) as T | null;
}

async function dbRun(env: Env, sql: string, ...args: unknown[]): Promise<D1Result> {
  return env.DB.prepare(sql).bind(...args).run();
}

type UserRow = {
  id: number; username: string | null; first_name: string; language: string; theme: string;
  timezone: string; calendar: string; notifications_enabled?: number; supporter_badge?: number;
};

async function ensureUser(env: Env, tg: TgUser): Promise<UserRow> {
  const first = String(tg.first_name ?? "");
  const username = tg.username ?? null;
  let row = await dbFirst<UserRow>(env, "SELECT * FROM users WHERE id = ?", tg.id);
  if (!row) {
    await dbRun(
      env,
      "INSERT INTO users (id, username, first_name, language, theme, timezone, calendar, notifications_enabled, supporter_badge, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?)",
      tg.id, username, first, "en", "dark", "UTC", "gregorian", nowIso(),
    );
    row = await dbFirst<UserRow>(env, "SELECT * FROM users WHERE id = ?", tg.id);
  } else if (row.first_name !== first || (row.username ?? null) !== username) {
    await dbRun(env, "UPDATE users SET first_name = ?, username = ? WHERE id = ?", first, username, tg.id);
    row = { ...row, first_name: first, username };
  }
  return row as UserRow;
}

function userPayload(u: UserRow): Dict {
  return {
    id: u.id,
    first_name: u.first_name || "",
    username: u.username ?? null,
    settings: {
      language: u.language || "en",
      theme: u.theme || "dark",
      timezone: u.timezone || "UTC",
      calendar: u.calendar || "gregorian",
      notifications_enabled: u.notifications_enabled === undefined || u.notifications_enabled === null ? true : !!u.notifications_enabled,
      supporter_badge: !!u.supporter_badge,
    },
  };
}

async function audit(env: Env, actor: number | null, action: string, opts: { groupId?: number | null; tableId?: number | null; details?: string } = {}): Promise<void> {
  await dbRun(
    env,
    "INSERT INTO audit_log (actor_user_id, group_id, table_id, action, details, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    actor, opts.groupId ?? null, opts.tableId ?? null, action, opts.details ?? "", nowIso(),
  );
}

async function getGroupRole(env: Env, groupId: number, userId: number): Promise<string | null> {
  const m = await dbFirst<{ role: string }>(env, "SELECT role FROM group_members WHERE group_id = ? AND user_id = ?", groupId, userId);
  return m ? m.role : null;
}

async function requireGroupMember(env: Env, groupId: number, userId: number): Promise<string> {
  const role = await getGroupRole(env, groupId, userId);
  if (!role) bad(403, "Not a group member");
  return role as string;
}

async function requireGroupLeader(env: Env, groupId: number, userId: number): Promise<string> {
  const role = await requireGroupMember(env, groupId, userId);
  if (role !== "owner" && role !== "co_leader") bad(403, "Leader role required");
  return role;
}

async function ensureSectionOwner(env: Env, sectionId: number, userId: number): Promise<Dict> {
  const s = await dbFirst<Dict>(env, "SELECT * FROM sections WHERE id = ?", sectionId);
  if (!s || s.user_id !== userId) bad(403, "Section not found");
  return s as Dict;
}

type TableRow = { id: number; owner_user_id: number | null; group_id: number | null; section_id: number | null; title: string; table_type: string; period: string; is_group: number };

async function getTableRow(env: Env, tableId: number): Promise<TableRow> {
  const t = await dbFirst<TableRow>(env, "SELECT * FROM tables WHERE id = ?", tableId);
  if (!t) bad(404, "Table not found");
  return t as TableRow;
}

async function ensureTableAccess(env: Env, table: TableRow, userId: number, write = false): Promise<string> {
  if (table.is_group) {
    const role = table.group_id ? await getGroupRole(env, table.group_id, userId) : null;
    if (!role) bad(403, "Table not found");
    if (write && role !== "owner" && role !== "co_leader") bad(403, "Leader role required");
    return role as string;
  }
  if (table.owner_user_id !== userId) bad(403, "Table not found");
  return "owner";
}

function ruleFromRow(r: Dict | null): Rule {
  let bands: GradeBand[] = [];
  if (r && typeof r.grade_scale === "string" && r.grade_scale) {
    try {
      const parsed = JSON.parse(r.grade_scale);
      if (Array.isArray(parsed)) bands = parsed.map((b: any) => ({ min_percent: String(b?.min_percent ?? "0"), label: String(b?.label ?? "") }));
    } catch {
      bands = [];
    }
  }
  return {
    score_min: r?.score_min ?? "0", score_max: r?.score_max ?? "10",
    weight_min: r?.weight_min ?? "0", weight_max: r?.weight_max ?? "10", weight_default: r?.weight_default ?? "1",
    aggregation: r?.aggregation ?? "weighted_sum",
    normalize_percent: r ? !!r.normalize_percent : true,
    formula: r?.formula ?? "weight*score",
    grade_scale: bands,
  };
}

function tablePayload(t: TableRow, ruleRow: Dict | null): Dict {
  return {
    id: t.id, title: t.title, table_type: t.table_type, period: t.period,
    section_id: t.section_id ?? null, group_id: t.group_id ?? null, is_group: !!t.is_group,
    rule: ruleFromRow(ruleRow),
  };
}

async function ruleRowFor(env: Env, tableId: number): Promise<Dict | null> {
  return dbFirst<Dict>(env, "SELECT * FROM table_rules WHERE table_id = ?", tableId);
}

function parseRuleInput(v: unknown): Rule {
  const r: Dict = isPlainObject(v) ? v : {};
  const str = (k: string, def: string, max = 32): string => {
    const x = r[k];
    if (x === undefined || x === null) return def;
    if (typeof x !== "string") bad(422, `${k}: Input should be a valid string`);
    if ((x as string).length > max) bad(422, `${k}: String should have at most ${max} characters`);
    return x as string;
  };
  const aggregation = needEnum(r.aggregation, "aggregation", AGGREGATIONS, "weighted_sum");
  const normalize = optBool(r.normalize_percent, "normalize_percent", true);
  const formula = r.formula === undefined || r.formula === null || r.formula === "" ? "weight*score" : str("formula", "weight*score", 200);
  const gs = r.grade_scale === undefined || r.grade_scale === null ? [] : r.grade_scale;
  if (!Array.isArray(gs)) bad(422, "grade_scale: Input should be a valid list");
  if (gs.length > 50) bad(422, "Too many grade bands");
  const bands: GradeBand[] = gs.map((b: unknown) => {
    if (!isPlainObject(b) || !("min_percent" in b) || !("label" in b)) bad(422, "Each grade band needs min_percent and label");
    const bb = b as Dict;
    if (typeof bb.min_percent !== "string" || !bb.min_percent.length) bad(422, "min_percent: Input should be a valid string");
    if (bb.min_percent.length > 32) bad(422, "min_percent: String should have at most 32 characters");
    if (typeof bb.label !== "string" || !bb.label.length) bad(422, "label: Input should be a valid string");
    if (bb.label.length > 32) bad(422, "label: String should have at most 32 characters");
    return { min_percent: bb.min_percent, label: bb.label };
  });
  const rule: Rule = {
    score_min: str("score_min", "0"), score_max: str("score_max", "10"),
    weight_min: str("weight_min", "0"), weight_max: str("weight_max", "10"), weight_default: str("weight_default", "1"),
    aggregation, normalize_percent: normalize, formula, grade_scale: bands,
  };
  validateRule(rule);
  effectiveBands(rule);
  return rule;
}

async function saveRule(env: Env, tableId: number, rule: Rule): Promise<void> {
  await dbRun(
    env,
    `INSERT INTO table_rules (table_id, score_min, score_max, weight_min, weight_max, weight_default, aggregation, normalize_percent, formula, grade_scale)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(table_id) DO UPDATE SET score_min=excluded.score_min, score_max=excluded.score_max, weight_min=excluded.weight_min,
       weight_max=excluded.weight_max, weight_default=excluded.weight_default, aggregation=excluded.aggregation,
       normalize_percent=excluded.normalize_percent, formula=excluded.formula, grade_scale=excluded.grade_scale`,
    tableId, rule.score_min, rule.score_max, rule.weight_min, rule.weight_max, rule.weight_default,
    rule.aggregation, rule.normalize_percent ? 1 : 0, rule.formula, JSON.stringify(rule.grade_scale),
  );
}

async function createTable(env: Env, ownerUserId: number, groupId: number | null, body: Dict, isGroup: boolean): Promise<TableRow> {
  const title = needString(body.title, "title", 1, 120);
  const tableType = needEnum(body.table_type, "table_type", ["tasks", "goals", "habits", "swot", "custom"] as const, "custom");
  const period = needEnum(body.period, "period", ["daily", "weekly", "monthly"] as const, "weekly");
  let sectionId: number | null = null;
  if (!isGroup && body.section_id !== undefined && body.section_id !== null) {
    if (typeof body.section_id !== "number" || !Number.isInteger(body.section_id)) bad(422, "section_id: Input should be a valid integer");
    await ensureSectionOwner(env, body.section_id as number, ownerUserId);
    sectionId = body.section_id as number;
  }
  const rule = parseRuleInput(body.rule);
  const res = await dbRun(
    env,
    "INSERT INTO tables (owner_user_id, group_id, section_id, title, table_type, period, is_group, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ownerUserId, groupId, sectionId, title, tableType, period, isGroup ? 1 : 0, nowIso(),
  );
  const tableId = Number(res.meta.last_row_id);
  await saveRule(env, tableId, rule);
  await dbRun(env, "INSERT INTO table_periods (table_id, label, created_at) VALUES (?, ?, ?)", tableId, periodLabel(period), nowIso());
  return (await getTableRow(env, tableId)) as TableRow;
}

async function findPeriod(env: Env, table: TableRow, label?: string | null): Promise<{ row: Dict | null; label: string }> {
  const lbl = label && String(label).trim() ? String(label) : periodLabel(table.period);
  const row = await dbFirst<Dict>(env, "SELECT * FROM table_periods WHERE table_id = ? AND label = ?", table.id, lbl);
  return { row: row || null, label: lbl };
}

async function getOrCreatePeriod(env: Env, table: TableRow, label?: string | null): Promise<Dict> {
  const found = await findPeriod(env, table, label);
  if (found.row) return found.row;
  const res = await dbRun(env, "INSERT INTO table_periods (table_id, label, created_at) VALUES (?, ?, ?)", table.id, found.label, nowIso());
  return { id: Number(res.meta.last_row_id), label: found.label };
}

function entryPayload(e: Dict): Dict {
  return { id: e.id, name: e.name, weight: e.weight, score: e.score, description: e.description, position: e.position, user_id: e.user_id };
}

function parseEntryInput(body: Dict): { name: string; weight: string; score: string; description: string; position: number; period_label: string | null } {
  return {
    name: needString(body.name, "name", 1, 200),
    weight: optString(body.weight, "weight", "1", 32),
    score: optString(body.score, "score", "0", 32),
    description: optString(body.description, "description", "", 2000),
    position: optInt(body.position, "position", 0),
    period_label: body.period_label === undefined || body.period_label === null ? null : optString(body.period_label, "period_label", "", 32),
  };
}

/* ------------------------------------------------------------------ Telegram bot helpers (webhook) */

async function tgApi(env: Env, method: string, body: Dict): Promise<Dict> {
  const base = (env.TG_API_BASE || "https://api.telegram.org").replace(/\/+$/, "");
  const res = await fetch(`${base}/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return (await res.json().catch(() => ({}))) as Dict;
}

function menuKeyboard(env: Env): Dict | null {
  const url = env.APP_URL || "";
  if (!url.startsWith("https://")) return null;
  return { inline_keyboard: [[{ text: "Open Time & Work Manager", web_app: { url } }]] };
}

async function sendMenu(env: Env, chatId: number): Promise<void> {
  const kb = menuKeyboard(env);
  await tgApi(env, "sendMessage", { chat_id: chatId, text: "Open your workspace", ...(kb ? { reply_markup: kb } : {}) });
}

async function joinByToken(env: Env, token: string, userId: number): Promise<Dict> {
  const invite = await dbFirst<Dict>(env, "SELECT * FROM invite_links WHERE token = ?", token);
  if (!invite || invite.revoked) bad(403, "Invite invalid");
  if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) bad(403, "Invite expired");
  if (invite.max_uses !== null && invite.max_uses !== undefined && invite.uses >= invite.max_uses) bad(403, "Invite limit reached");
  const group = await dbFirst<Dict>(env, "SELECT * FROM groups WHERE id = ?", invite.group_id);
  if (!group) bad(403, "Invite invalid");
  const existing = await dbFirst(env, "SELECT id FROM group_members WHERE group_id = ? AND user_id = ?", invite.group_id, userId);
  if (!existing) {
    await dbRun(env, "INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)", invite.group_id, userId, nowIso());
    await dbRun(env, "UPDATE invite_links SET uses = uses + 1 WHERE id = ?", invite.id);
  }
  return group;
}

async function handleUpdate(update: Dict, env: Env): Promise<void> {
  const message = update.message;
  const from: TgUser | undefined = message?.from;
  if (message && from) {
    const text: string = message.text || "";
    if (text.startsWith("/start")) {
      const existed = await dbFirst(env, "SELECT id FROM users WHERE id = ?", from.id);
      await ensureUser(env, from);
      const arg = text.split(/\s+/)[1] || "";
      if (!existed) {
        await tgApi(env, "sendMessage", {
          chat_id: message.chat.id, text: "Choose your language / زبان را انتخاب کنید",
          reply_markup: { inline_keyboard: [[{ text: "English", callback_data: "language:en" }, { text: "فارسی", callback_data: "language:fa" }]] },
        });
        return;
      }
      if (arg.startsWith("join_")) {
        try {
          const g = await joinByToken(env, arg.slice(5), from.id);
          await audit(env, from.id, "member_joined", { groupId: g.id, details: String(from.id) });
          await tgApi(env, "sendMessage", { chat_id: message.chat.id, text: `Joined ${g.name}` });
        } catch (e) {
          await tgApi(env, "sendMessage", { chat_id: message.chat.id, text: `Could not join: ${e instanceof Error ? e.message : "error"}` });
        }
        return;
      }
      await sendMenu(env, message.chat.id);
      return;
    }
    if (/^\/(menu|help|todo|remind)/.test(text)) {
      await ensureUser(env, from);
      await sendMenu(env, message.chat.id);
      return;
    }
    if (message.successful_payment) {
      const sp = message.successful_payment;
      const user = await ensureUser(env, from);
      const existing = await dbFirst(env, "SELECT id FROM payments WHERE telegram_charge_id = ?", sp.telegram_payment_charge_id);
      if (!existing) {
        await dbRun(env, "INSERT INTO payments (user_id, amount_stars, currency, telegram_charge_id, payload, status, created_at) VALUES (?, ?, ?, ?, ?, 'paid', ?)", user.id, sp.total_amount, sp.currency || "XTR", sp.telegram_payment_charge_id, sp.invoice_payload || "", nowIso());
        await dbRun(env, "UPDATE users SET supporter_badge = 1 WHERE id = ?", user.id);
      }
      await tgApi(env, "sendMessage", { chat_id: message.chat.id, text: "Thank you for supporting Time & Work Manager!" });
      return;
    }
  }
  const callback = update.callback_query;
  if (callback?.data && callback.message && callback.from) {
    const data: string = callback.data;
    if (data.startsWith("language:")) {
      const language = data.slice(9);
      if (language === "en" || language === "fa") {
        await ensureUser(env, callback.from);
        await dbRun(env, "UPDATE users SET language = ? WHERE id = ?", language, callback.from.id);
        await tgApi(env, "editMessageText", {
          chat_id: callback.message.chat.id, message_id: callback.message.message_id,
          text: language === "fa" ? "پوسته را انتخاب کنید" : "Choose your theme",
          reply_markup: { inline_keyboard: [[{ text: "Light", callback_data: "theme:light" }, { text: "Dark", callback_data: "theme:dark" }]] },
        });
      }
    } else if (data.startsWith("theme:")) {
      const theme = data.slice(6);
      if (theme === "light" || theme === "dark") {
        await ensureUser(env, callback.from);
        await dbRun(env, "UPDATE users SET theme = ? WHERE id = ?", theme, callback.from.id);
        await tgApi(env, "editMessageText", { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text: "Setup complete. Use /menu to open the app." });
      }
    } else if (data.startsWith("reminder:")) {
      const [, action, rawId] = data.split(":");
      const id = Number(rawId);
      if (Number.isInteger(id)) {
        const r = await dbFirst<Dict>(env, "SELECT * FROM reminders WHERE id = ?", id);
        const allowed = r && (r.user_id === callback.from.id || r.target_user_id === callback.from.id ||
          (r.group_id && r.target_user_id == null && (await getGroupRole(env, r.group_id, callback.from.id))));
        if (r && allowed) {
          const cu = await dbFirst<Dict>(env, "SELECT language FROM users WHERE id = ?", callback.from.id);
          const L = botLabels((cu && cu.language) || "en");
          if (action === "done") {
            await dbRun(env, "UPDATE reminders SET status = 'done' WHERE id = ?", id);
            await tgApi(env, "editMessageText", { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text: `✅ ${r.text} — ${L.reminderDone}` });
          } else if (action === "snooze") {
            await dbRun(env, "UPDATE reminders SET due_at = ?, status = 'scheduled' WHERE id = ?", new Date(Date.now() + 10 * 60000).toISOString(), id);
            await tgApi(env, "editMessageText", { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text: L.snoozed });
          }
        }
      }
    } else if (data.startsWith("todo:")) {
      // "✅ Done" button on a task reminder: mark the task done from the chat.
      const [, action, rawId] = data.split(":");
      const id = Number(rawId);
      if (action === "done" && Number.isInteger(id)) {
        const t = await dbFirst<Dict>(env, "SELECT * FROM todos WHERE id = ?", id);
        if (t && t.user_id === callback.from.id) {
          await dbRun(env, "UPDATE todos SET status = 'done' WHERE id = ?", id);
          const cu = await dbFirst<Dict>(env, "SELECT language FROM users WHERE id = ?", callback.from.id);
          const L = botLabels((cu && cu.language) || "en");
          await tgApi(env, "editMessageText", { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text: `✅ ${t.title} — ${L.todoDone}` });
        }
      }
    }
    await tgApi(env, "answerCallbackQuery", { callback_query_id: callback.id });
    return;
  }
  const pcq = update.pre_checkout_query;
  if (pcq) {
    const ok = pcq.currency === "XTR" && typeof pcq.invoice_payload === "string" && pcq.invoice_payload.startsWith("support:") &&
      Number.isInteger(pcq.total_amount) && pcq.total_amount >= 1 && pcq.total_amount <= 100000;
    await tgApi(env, "answerPreCheckoutQuery", ok
      ? { pre_checkout_query_id: pcq.id, ok: true }
      : { pre_checkout_query_id: pcq.id, ok: false, error_message: "This invoice is not valid." });
  }
}

/** Localized wording for the messages the bot sends in the chat. */
function botLabels(lang: string) {
  const fa = lang === "fa";
  return {
    done: fa ? "✅ انجام شد" : "✅ Done",
    snooze: fa ? "۱۰ دقیقه بعد" : "Snooze 10m",
    open: fa ? "باز کردن برنامه" : "Open app",
    todoLead: fa ? "وقت انجام این کار است." : "It's time to do this.",
    todoDone: fa ? "انجام شد" : "Done",
    reminderDone: fa ? "یادآور انجام شد." : "Reminder marked as done.",
    snoozed: fa ? "۱۰ دقیقهٔ دیگر یادآوری می‌شود." : "Reminder snoozed for 10 minutes.",
  };
}

type NotifyUser = { id: number; language?: string | null; timezone?: string | null; notifications_enabled?: number | boolean | null };

function chatEnabled(u: NotifyUser | null | undefined): boolean {
  if (!u) return true;
  return !(u.notifications_enabled === 0 || u.notifications_enabled === false);
}

function localTime(iso: string, timezone?: string | null): string {
  try {
    return new Date(iso).toLocaleTimeString("en-GB", { timeZone: timezone || "UTC", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function openAppRow(env: Env, lang: string): Dict[][] {
  const url = env.APP_URL || "";
  if (!url.startsWith("https://")) return [];
  return [[{ text: botLabels(lang).open, web_app: { url } }]];
}

async function deliverReminders(env: Env): Promise<void> {
  if (!env.BOT_TOKEN) return;
  const now = nowIso();
  const due = await dbAll<Dict>(env, "SELECT * FROM reminders WHERE status = 'scheduled' AND due_at <= ? ORDER BY due_at LIMIT 100", now);
  for (const r of due) {
    const chatId = r.target_user_id ?? r.user_id;
    const recipient = await dbFirst<NotifyUser>(env, "SELECT id, language, timezone, notifications_enabled FROM users WHERE id = ?", chatId);
    if (!chatEnabled(recipient)) {
      // Chat notifications are switched off for this user: advance the schedule silently.
      const next = nextDue(r.due_at, r.recurrence || "once");
      if (next) await dbRun(env, "UPDATE reminders SET due_at = ?, last_sent_at = ?, attempts = 0, last_error = '' WHERE id = ?", next, now, r.id);
      else await dbRun(env, "UPDATE reminders SET status = 'sent', last_sent_at = ?, last_error = '' WHERE id = ?", now, r.id);
      continue;
    }
    const L = botLabels(recipient?.language || "en");
    try {
      const time = localTime(r.due_at, r.timezone || recipient?.timezone);
      const text = `⏰ ${time ? `${time} — ` : ""}${r.text}`;
      const keyboard: Dict[][] = [[{ text: L.done, callback_data: `reminder:done:${r.id}` }, { text: L.snooze, callback_data: `reminder:snooze:${r.id}` }], ...openAppRow(env, recipient?.language || "en")];
      const sent = await tgApi(env, "sendMessage", { chat_id: chatId, text, reply_markup: { inline_keyboard: keyboard } });
      if (!sent.ok) throw new Error(sent.description || "Telegram sendMessage failed");
      const next = nextDue(r.due_at, r.recurrence || "once");
      if (next) await dbRun(env, "UPDATE reminders SET due_at = ?, last_sent_at = ?, attempts = 0, last_error = '' WHERE id = ?", next, now, r.id);
      else await dbRun(env, "UPDATE reminders SET status = 'sent', last_sent_at = ?, attempts = attempts + 1, last_error = '' WHERE id = ?", now, r.id);
    } catch (e) {
      const attempts = Number(r.attempts || 0) + 1;
      await dbRun(env, "UPDATE reminders SET attempts = ?, last_error = ?, status = ? WHERE id = ?", attempts, e instanceof Error ? e.message : String(e), attempts >= 5 ? "failed" : "scheduled", r.id);
    }
  }
}

/** When a task's time arrives, send the owner a bot-chat message with a Done button. */
async function deliverTodos(env: Env): Promise<void> {
  if (!env.BOT_TOKEN) return;
  const now = nowIso();
  let due: Dict[];
  try {
    due = await dbAll<Dict>(env, "SELECT * FROM todos WHERE status = 'open' AND notified_at IS NULL AND due_at IS NOT NULL AND due_at <= ? ORDER BY due_at LIMIT 100", now);
  } catch (e) {
    // notified_at column missing (migration 0004 not applied yet): skip silently, reminders keep working.
    console.error("todo notify skipped:", e instanceof Error ? e.message : String(e));
    return;
  }
  for (const t of due) {
    const user = await dbFirst<NotifyUser>(env, "SELECT id, language, timezone, notifications_enabled FROM users WHERE id = ?", t.user_id);
    if (!chatEnabled(user)) {
      // Notifications off: remember that we skipped it so it never fires later.
      await dbRun(env, "UPDATE todos SET notified_at = ? WHERE id = ?", now, t.id);
      continue;
    }
    const lang = user?.language || "en";
    const L = botLabels(lang);
    try {
      const time = localTime(t.due_at, user?.timezone);
      const text = `⏰ ${time ? `${time} — ` : ""}${t.title}\n${L.todoLead}`;
      const keyboard: Dict[][] = [[{ text: L.done, callback_data: `todo:done:${t.id}` }], ...openAppRow(env, lang)];
      const sent = await tgApi(env, "sendMessage", { chat_id: user?.id ?? t.user_id, text, reply_markup: { inline_keyboard: keyboard } });
      if (!sent.ok) throw new Error(sent.description || "Telegram sendMessage failed");
      await dbRun(env, "UPDATE todos SET notified_at = ? WHERE id = ?", now, t.id);
    } catch (e) {
      // Leave notified_at empty so the next cron tick retries.
      console.error("todo notify failed", t.id, e instanceof Error ? e.message : String(e));
    }
  }
}

/* ------------------------------------------------------------------ API implementation */

type ApiCtx = { request: Request; env: Env; url: URL; tg: TgUser; body: () => Promise<Dict> };

async function handleApi(ctx: ApiCtx): Promise<Response> {
  const { request, env, url, tg } = ctx;
  const method = request.method.toUpperCase();
  const p = url.pathname;
  const qs = url.searchParams;
  let m: RegExpExecArray | null;

  /* ---- me / settings ---- */
  if (p === "/api/me" && method === "GET") {
    return json(userPayload(await ensureUser(env, tg)));
  }
  if (p === "/api/settings" && method === "PATCH") {
    const user = await ensureUser(env, tg);
    const b = await ctx.body();
    const sets: string[] = [];
    const args: unknown[] = [];
    if (b.language !== undefined && b.language !== null) { sets.push("language = ?"); args.push(needEnum(b.language, "language", ["en", "fa"] as const)); }
    if (b.theme !== undefined && b.theme !== null) { sets.push("theme = ?"); args.push(needEnum(b.theme, "theme", ["light", "dark"] as const)); }
    if (b.timezone !== undefined && b.timezone !== null) { sets.push("timezone = ?"); args.push(needString(b.timezone, "timezone", 1, 64)); }
    if (b.calendar !== undefined && b.calendar !== null) { sets.push("calendar = ?"); args.push(needEnum(b.calendar, "calendar", ["gregorian", "jalali"] as const)); }
    if (b.notifications_enabled !== undefined && b.notifications_enabled !== null) { sets.push("notifications_enabled = ?"); args.push(needEnum(String(b.notifications_enabled), "x", ["true", "false"] as const) === "true" ? 1 : 0); }
    if (sets.length) {
      await dbRun(env, `UPDATE users SET ${sets.join(", ")} WHERE id = ?`, ...args, user.id);
    }
    return json(userPayload((await dbFirst<UserRow>(env, "SELECT * FROM users WHERE id = ?", user.id)) as UserRow));
  }
  if (p === "/api/me" && method === "DELETE") {
    await dbRun(env, "DELETE FROM users WHERE id = ?", tg.id);
    return json({ deleted: true });
  }

  /* ---- sections ---- */
  if (p === "/api/sections" && method === "GET") {
    const rows = await dbAll<Dict>(env, "SELECT * FROM sections WHERE user_id = ? ORDER BY position, id", tg.id);
    return json(rows.map((s) => ({ id: s.id, name: s.name, icon: s.icon, color: s.color, position: s.position })));
  }
  if (p === "/api/sections" && method === "POST") {
    await ensureUser(env, tg);
    const b = await ctx.body();
    const name = needString(b.name, "name", 1, 80);
    const icon = optString(b.icon, "icon", "📁", 16);
    const color = optString(b.color, "color", "#fbbf24", 16);
    const position = optInt(b.position, "position", 0);
    const res = await dbRun(env, "INSERT INTO sections (user_id, name, icon, color, position) VALUES (?, ?, ?, ?, ?)", tg.id, name, icon, color, position);
    return json({ id: Number(res.meta.last_row_id), name, icon, color, position });
  }
  if ((m = /^\/api\/sections\/(\d+)$/.exec(p))) {
    const id = Number(m[1]);
    const s = await ensureSectionOwner(env, id, tg.id);
    if (method === "PATCH") {
      const b = await ctx.body();
      const name = needString(b.name, "name", 1, 80);
      const icon = optString(b.icon, "icon", s.icon ?? "📁", 16);
      const color = optString(b.color, "color", s.color ?? "#fbbf24", 16);
      const position = optInt(b.position, "position", Number(s.position) || 0);
      await dbRun(env, "UPDATE sections SET name = ?, icon = ?, color = ?, position = ? WHERE id = ?", name, icon, color, position, id);
      return json({ id, name, icon, color, position });
    }
    if (method === "DELETE") {
      await dbRun(env, "DELETE FROM sections WHERE id = ?", id);
      return json({ deleted: true });
    }
  }

  /* ---- tables ---- */
  if (p === "/api/tables" && method === "GET") {
    const rows = await dbAll<Dict>(env, "SELECT * FROM tables WHERE owner_user_id = ? AND is_group = 0 ORDER BY id DESC", tg.id);
    const out: Dict[] = [];
    for (const t of rows) out.push(tablePayload(t as TableRow, await ruleRowFor(env, t.id)));
    return json(out);
  }
  if (p === "/api/tables" && method === "POST") {
    await ensureUser(env, tg);
    const b = await ctx.body();
    const t = await createTable(env, tg.id, null, b, false);
    return json(tablePayload(t, await ruleRowFor(env, t.id)));
  }
  if ((m = /^\/api\/tables\/(\d+)$/.exec(p))) {
    const tableId = Number(m[1]);
    if (method === "GET") {
      const t = await getTableRow(env, tableId);
      await ensureTableAccess(env, t, tg.id);
      return json(tablePayload(t, await ruleRowFor(env, tableId)));
    }
    if (method === "PATCH") {
      const t = await getTableRow(env, tableId);
      await ensureTableAccess(env, t, tg.id, true);
      const b = await ctx.body();
      const title = needString(b.title, "title", 1, 120);
      const tableType = needEnum(b.table_type, "table_type", ["tasks", "goals", "habits", "swot", "custom"] as const, "custom");
      const period = needEnum(b.period, "period", ["daily", "weekly", "monthly"] as const, "weekly");
      let sectionId: number | null = null;
      if (!t.is_group && b.section_id !== undefined && b.section_id !== null) {
        if (typeof b.section_id !== "number" || !Number.isInteger(b.section_id)) bad(422, "section_id: Input should be a valid integer");
        await ensureSectionOwner(env, b.section_id as number, tg.id);
        sectionId = b.section_id as number;
      }
      const rule = parseRuleInput(b.rule);
      await dbRun(env, "UPDATE tables SET title = ?, table_type = ?, period = ?, section_id = ? WHERE id = ?", title, tableType, period, sectionId, tableId);
      await saveRule(env, tableId, rule);
      return json(tablePayload((await getTableRow(env, tableId)) as TableRow, await ruleRowFor(env, tableId)));
    }
    if (method === "DELETE") {
      const t = await getTableRow(env, tableId);
      await ensureTableAccess(env, t, tg.id, true);
      await dbRun(env, "DELETE FROM tables WHERE id = ?", tableId);
      return json({ deleted: true });
    }
  }
  if ((m = /^\/api\/tables\/(\d+)\/rules$/.exec(p)) && method === "PATCH") {
    const tableId = Number(m[1]);
    const t = await getTableRow(env, tableId);
    await ensureTableAccess(env, t, tg.id, true);
    const rule = parseRuleInput(await ctx.body());
    await saveRule(env, tableId, rule);
    await audit(env, tg.id, "rules_updated", { groupId: t.group_id, tableId, details: t.title });
    return json(tablePayload(t, await ruleRowFor(env, tableId)));
  }
  if ((m = /^\/api\/tables\/(\d+)\/periods$/.exec(p))) {
    const tableId = Number(m[1]);
    const t = await getTableRow(env, tableId);
    if (method === "GET") {
      await ensureTableAccess(env, t, tg.id);
      const rows = await dbAll<Dict>(env, "SELECT id, label FROM table_periods WHERE table_id = ? ORDER BY id DESC", tableId);
      return json(rows.map((r) => ({ id: r.id, label: r.label })));
    }
    if (method === "POST") {
      await ensureTableAccess(env, t, tg.id, true);
      const labelRaw = qs.get("label");
      const per = await getOrCreatePeriod(env, t, labelRaw);
      return json({ id: per.id, label: per.label });
    }
  }
  if ((m = /^\/api\/tables\/(\d+)\/entries$/.exec(p))) {
    const tableId = Number(m[1]);
    const t = await getTableRow(env, tableId);
    if (method === "GET") {
      const role = await ensureTableAccess(env, t, tg.id);
      const found = await findPeriod(env, t, qs.get("period"));
      if (!found.row) return json({ period: { id: 0, label: found.label }, entries: [] });
      const args: unknown[] = [found.row.id];
      let sql = "SELECT * FROM entries WHERE period_id = ?";
      if (t.is_group && role === "member") { sql += " AND user_id = ?"; args.push(tg.id); }
      sql += " ORDER BY position, id";
      const rows = await dbAll<Dict>(env, sql, ...args);
      return json({ period: { id: found.row.id, label: found.row.label }, entries: rows.map(entryPayload) });
    }
    if (method === "POST") {
      await ensureTableAccess(env, t, tg.id);
      const b = await parseBody(await request.text());
      const inp = parseEntryInput(b);
      const per = await getOrCreatePeriod(env, t, inp.period_label);
      const rule = ruleFromRow(await ruleRowFor(env, tableId));
      calcEntries([inp], rule);
      const res = await dbRun(env, "INSERT INTO entries (period_id, user_id, name, weight, score, description, position, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", per.id, tg.id, inp.name, inp.weight, inp.score, inp.description, inp.position, nowIso());
      const id = Number(res.meta.last_row_id);
      await audit(env, tg.id, "entry_created", { groupId: t.group_id, tableId, details: `${inp.name}:${inp.score}` });
      return json({ id, name: inp.name, weight: inp.weight, score: inp.score, description: inp.description, position: inp.position, user_id: tg.id, period_id: per.id });
    }
  }
  if ((m = /^\/api\/tables\/(\d+)\/result$/.exec(p)) && method === "GET") {
    const tableId = Number(m[1]);
    const t = await getTableRow(env, tableId);
    const role = await ensureTableAccess(env, t, tg.id);
    const found = await findPeriod(env, t, qs.get("period"));
    let rows: Dict[] = [];
    if (found.row) {
      const args: unknown[] = [found.row.id];
      let sql = "SELECT * FROM entries WHERE period_id = ?";
      if (t.is_group && role === "member") { sql += " AND user_id = ?"; args.push(tg.id); }
      sql += " ORDER BY position, id";
      rows = await dbAll<Dict>(env, sql, ...args);
    }
    const rule = ruleFromRow(await ruleRowFor(env, tableId));
    return json({ period: { id: found.row ? found.row.id : 0, label: found.row ? found.row.label : found.label }, result: calcEntries(rows.map((e) => ({ weight: e.weight, score: e.score, name: e.name, description: e.description })), rule) });
  }
  if ((m = /^\/api\/entries\/(\d+)$/.exec(p)) && (method === "PATCH" || method === "DELETE")) {
    const entryId = Number(m[1]);
    const e = await dbFirst<Dict>(env, "SELECT * FROM entries WHERE id = ?", entryId);
    if (!e) bad(404, "Entry not found");
    const per = await dbFirst<Dict>(env, "SELECT * FROM table_periods WHERE id = ?", e.period_id);
    if (!per) bad(404, "Table not found");
    const t = await getTableRow(env, per.table_id);
    const role = await ensureTableAccess(env, t, tg.id);
    if (t.is_group && role === "member" && e.user_id !== tg.id) bad(403, method === "PATCH" ? "Cannot edit others entries" : "Cannot delete others entries");
    if (!t.is_group && e.user_id !== tg.id) bad(403, "Cannot edit");
    if (method === "PATCH") {
      const inp = parseEntryInput(await ctx.body());
      const rule = ruleFromRow(await ruleRowFor(env, t.id));
      calcEntries([inp], rule);
      await dbRun(env, "UPDATE entries SET name = ?, weight = ?, score = ?, description = ?, position = ?, updated_at = ? WHERE id = ?", inp.name, inp.weight, inp.score, inp.description, inp.position, nowIso(), entryId);
      await audit(env, tg.id, "entry_updated", { groupId: t.group_id, tableId: t.id, details: `${entryId}:${inp.score}` });
      return json({ id: entryId });
    }
    await audit(env, tg.id, "entry_deleted", { groupId: t.group_id, tableId: t.id, details: `${entryId}:${e.name}` });
    await dbRun(env, "DELETE FROM entries WHERE id = ?", entryId);
    return json({ deleted: true });
  }

  /* ---- todos ---- */
  if (p === "/api/todos" && method === "GET") {
    const rows = await dbAll<Dict>(env, "SELECT * FROM todos WHERE user_id = ? ORDER BY id DESC", tg.id);
    return json(rows.map((t) => ({ id: t.id, title: t.title, notes: t.notes, due_at: normInstant(t.due_at), priority: t.priority, status: t.status, section_id: t.section_id ?? null })));
  }
  if (p === "/api/todos" && method === "POST") {
    await ensureUser(env, tg);
    const b = await ctx.body();
    const title = needString(b.title, "title", 1, 200);
    const notes = optString(b.notes, "notes", "", 5000);
    const dueAt = b.due_at === undefined || b.due_at === null ? null : toInstant(b.due_at, "due_at");
    const priority = needEnum(b.priority, "priority", ["low", "medium", "high"] as const, "medium");
    const status = needEnum(b.status, "status", ["open", "done"] as const, "open");
    let sectionId: number | null = null;
    if (b.section_id !== undefined && b.section_id !== null) {
      if (typeof b.section_id !== "number" || !Number.isInteger(b.section_id)) bad(422, "section_id: Input should be a valid integer");
      await ensureSectionOwner(env, b.section_id as number, tg.id);
      sectionId = b.section_id as number;
    }
    const res = await dbRun(env, "INSERT INTO todos (user_id, section_id, title, notes, due_at, priority, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", tg.id, sectionId, title, notes, dueAt, priority, status, nowIso());
    return json({ id: Number(res.meta.last_row_id), title, notes, due_at: dueAt, priority, status, section_id: sectionId });
  }
  if ((m = /^\/api\/todos\/(\d+)$/.exec(p)) && (method === "PATCH" || method === "DELETE")) {
    const id = Number(m[1]);
    const t = await dbFirst<Dict>(env, "SELECT * FROM todos WHERE id = ?", id);
    if (!t || t.user_id !== tg.id) bad(404, "Todo not found");
    if (method === "PATCH") {
      const b = await ctx.body();
      const sets: string[] = [];
      const args: unknown[] = [];
      if (b.title !== undefined && b.title !== null) { sets.push("title = ?"); args.push(needString(b.title, "title", 1, 200)); }
      if (b.notes !== undefined && b.notes !== null) { sets.push("notes = ?"); args.push(optString(b.notes, "notes", "", 5000)); }
      // A new due time (delaying a missed task) re-arms the bot ping for that time.
      if (b.due_at !== undefined && b.due_at !== null) { sets.push("due_at = ?"); args.push(toInstant(b.due_at, "due_at")); sets.push("notified_at = NULL"); }
      if (b.priority !== undefined && b.priority !== null) { sets.push("priority = ?"); args.push(needEnum(b.priority, "priority", ["low", "medium", "high"] as const)); }
      if (b.status !== undefined && b.status !== null) { sets.push("status = ?"); args.push(needEnum(b.status, "status", ["open", "done"] as const)); }
      if (b.section_id !== undefined && b.section_id !== null) {
        if (typeof b.section_id !== "number" || !Number.isInteger(b.section_id)) bad(422, "section_id: Input should be a valid integer");
        await ensureSectionOwner(env, b.section_id as number, tg.id);
        sets.push("section_id = ?"); args.push(b.section_id);
      }
      if (sets.length) await dbRun(env, `UPDATE todos SET ${sets.join(", ")} WHERE id = ?`, ...args, id);
      const t2 = (await dbFirst<Dict>(env, "SELECT * FROM todos WHERE id = ?", id)) as Dict;
      return json({ id: t2.id, title: t2.title, notes: t2.notes, due_at: normInstant(t2.due_at), priority: t2.priority, status: t2.status, section_id: t2.section_id ?? null });
    }
    await dbRun(env, "DELETE FROM todos WHERE id = ?", id);
    return json({ deleted: true });
  }

  /* ---- groups ---- */
  if (p === "/api/groups" && method === "GET") {
    const rows = await dbAll<Dict>(env, "SELECT g.id, g.name, g.owner_id, gm.role FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE gm.user_id = ? ORDER BY g.id DESC", tg.id);
    return json(rows.map((g) => ({ id: g.id, name: g.name, owner_id: g.owner_id, role: g.role })));
  }
  if (p === "/api/groups" && method === "POST") {
    await ensureUser(env, tg);
    const b = await ctx.body();
    const name = needString(b.name, "name", 1, 120);
    const res = await dbRun(env, "INSERT INTO groups (name, owner_id, created_at) VALUES (?, ?, ?)", name, tg.id, nowIso());
    const gid = Number(res.meta.last_row_id);
    await dbRun(env, "INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)", gid, tg.id, nowIso());
    return json({ id: gid, name, role: "owner" });
  }
  if ((m = /^\/api\/groups\/(\d+)\/invites$/.exec(p)) && method === "POST") {
    const groupId = Number(m[1]);
    await requireGroupLeader(env, groupId, tg.id);
    const b = await ctx.body();
    let expiresIn: number | null = null;
    if (b.expires_in_hours !== undefined && b.expires_in_hours !== null) {
      const h = Number(b.expires_in_hours);
      if (!Number.isFinite(h) || h < 1 || h > 24 * 30) bad(422, "expires_in_hours: Input should be between 1 and 720");
      expiresIn = Math.trunc(h);
    }
    let maxUses: number | null = null;
    if (b.max_uses !== undefined && b.max_uses !== null) {
      const mu = Number(b.max_uses);
      if (!Number.isFinite(mu) || mu < 1 || mu > 1000) bad(422, "max_uses: Input should be between 1 and 1000");
      maxUses = Math.trunc(mu);
    }
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const expiresAt = expiresIn ? new Date(Date.now() + expiresIn * 3600000).toISOString() : null;
    await dbRun(env, "INSERT INTO invite_links (group_id, token, created_by, expires_at, max_uses, uses, revoked, created_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?)", groupId, token, tg.id, expiresAt, maxUses, nowIso());
    const botUsername = env.BOT_USERNAME || "T_W_Manager_bot";
    return json({ token, link: `https://t.me/${botUsername}?start=join_${token}`, expires_at: expiresAt, max_uses: maxUses });
  }
  if ((m = /^\/api\/groups\/invites\/([^/]+)\/join$/.exec(p)) && method === "POST") {
    await ensureUser(env, tg);
    const token = decodeURIComponent(m[1]);
    const g = await joinByToken(env, token, tg.id);
    await audit(env, tg.id, "member_joined", { groupId: g.id, details: String(tg.id) });
    return json({ id: g.id, name: g.name, role: "member", joined: true });
  }
  if ((m = /^\/api\/groups\/(\d+)\/members$/.exec(p)) && method === "GET") {
    const groupId = Number(m[1]);
    await requireGroupMember(env, groupId, tg.id);
    const rows = await dbAll<Dict>(env, "SELECT gm.user_id, gm.role, u.first_name, u.username FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ? ORDER BY gm.id", groupId);
    return json(rows.map((r) => ({ user_id: r.user_id, role: r.role, first_name: r.first_name, username: r.username })));
  }
  if ((m = /^\/api\/groups\/(\d+)\/members\/(\d+)$/.exec(p)) && (method === "PATCH" || method === "DELETE")) {
    const groupId = Number(m[1]);
    const uid = Number(m[2]);
    if (method === "PATCH") {
      await requireGroupLeader(env, groupId, tg.id);
      const mem = await dbFirst<Dict>(env, "SELECT * FROM group_members WHERE group_id = ? AND user_id = ?", groupId, uid);
      if (!mem) bad(404, "Member not found");
      if (mem!.role === "owner") bad(400, "Cannot change owner");
      const b = await ctx.body();
      const role = needEnum(b.role, "role", ["co_leader", "member"] as const);
      await dbRun(env, "UPDATE group_members SET role = ? WHERE id = ?", role, mem!.id);
      await audit(env, tg.id, "role_changed", { groupId, details: `${uid}:${role}` });
      return json({ ok: true, user_id: uid, role });
    }
    const actorRole = await requireGroupMember(env, groupId, tg.id);
    const mem = await dbFirst<Dict>(env, "SELECT * FROM group_members WHERE group_id = ? AND user_id = ?", groupId, uid);
    if (!mem) bad(404, "Member not found");
    const selfLeave = tg.id === uid;
    if (!selfLeave && actorRole !== "owner" && actorRole !== "co_leader") bad(403, "Leader role required");
    if (mem!.role === "owner") bad(400, "Owner cannot leave");
    await dbRun(env, "DELETE FROM group_members WHERE id = ?", mem!.id);
    await audit(env, tg.id, "member_removed", { groupId, details: String(uid) });
    return json({ deleted: true });
  }
  if ((m = /^\/api\/groups\/(\d+)\/tables$/.exec(p))) {
    const groupId = Number(m[1]);
    if (method === "POST") {
      await requireGroupLeader(env, groupId, tg.id);
      const t = await createTable(env, tg.id, groupId, await ctx.body(), true);
      return json(tablePayload(t, await ruleRowFor(env, t.id)));
    }
    if (method === "GET") {
      await requireGroupMember(env, groupId, tg.id);
      const rows = await dbAll<Dict>(env, "SELECT * FROM tables WHERE group_id = ? AND is_group = 1 ORDER BY id DESC", groupId);
      const out: Dict[] = [];
      for (const t of rows) out.push(tablePayload(t as TableRow, await ruleRowFor(env, t.id)));
      return json(out);
    }
  }
  if ((m = /^\/api\/groups\/(\d+)\/entries$/.exec(p))) {
    const groupId = Number(m[1]);
    const role = await requireGroupMember(env, groupId, tg.id);
    const tableId = Number(qs.get("table_id") || "");
    if (!Number.isInteger(tableId) || tableId <= 0) bad(422, "table_id: Input should be a valid integer");
    const t = await getTableRow(env, tableId);
    if (t.group_id !== groupId) bad(404, "Table not found");
    if (method === "GET") {
      const found = await findPeriod(env, t, qs.get("period"));
      if (!found.row) return json({ period: { id: 0, label: found.label }, entries: [] });
      const args: unknown[] = [found.row.id];
      let sql = "SELECT e.*, u.first_name FROM entries e JOIN users u ON u.id = e.user_id WHERE e.period_id = ?";
      if (role === "member") { sql += " AND e.user_id = ?"; args.push(tg.id); }
      sql += " ORDER BY e.user_id, e.position, e.id";
      const rows = await dbAll<Dict>(env, sql, ...args);
      return json({ period: { id: found.row.id, label: found.row.label }, entries: rows.map((e) => ({ ...entryPayload(e), table_id: t.id, first_name: e.first_name })) });
    }
    if (method === "POST") {
      const inp = parseEntryInput(await ctx.body());
      const per = await getOrCreatePeriod(env, t, inp.period_label);
      const rule = ruleFromRow(await ruleRowFor(env, tableId));
      calcEntries([inp], rule);
      const res = await dbRun(env, "INSERT INTO entries (period_id, user_id, name, weight, score, description, position, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", per.id, tg.id, inp.name, inp.weight, inp.score, inp.description, inp.position, nowIso());
      await audit(env, tg.id, "group_entry_created", { groupId, tableId, details: `${inp.name}:${inp.score}` });
      return json({ id: Number(res.meta.last_row_id), user_id: tg.id, table_id: t.id });
    }
  }
  if ((m = /^\/api\/groups\/(\d+)\/leaderboard$/.exec(p)) && method === "GET") {
    const groupId = Number(m[1]);
    await requireGroupLeader(env, groupId, tg.id);
    const tableId = Number(qs.get("table_id") || "");
    if (!Number.isInteger(tableId) || tableId <= 0) bad(422, "table_id: Input should be a valid integer");
    const t = await getTableRow(env, tableId);
    if (t.group_id !== groupId) bad(404, "Table not found");
    const found = await findPeriod(env, t, qs.get("period"));
    if (!found.row) return json({ period: { id: 0, label: found.label }, leaderboard: [] });
    const rows = await dbAll<Dict>(env, "SELECT e.*, u.first_name FROM entries e JOIN users u ON u.id = e.user_id WHERE e.period_id = ? ORDER BY e.position, e.id", found.row.id);
    const byUser = new Map<number, { user_id: number; first_name: string; entries: Dict[] }>();
    for (const e of rows) {
      if (!byUser.has(e.user_id)) byUser.set(e.user_id, { user_id: e.user_id, first_name: e.first_name, entries: [] });
      byUser.get(e.user_id)!.entries.push(e);
    }
    const rule = ruleFromRow(await ruleRowFor(env, tableId));
    const out: Dict[] = [];
    for (const item of byUser.values()) {
      const result = calcEntries(item.entries, rule);
      out.push({ user_id: item.user_id, first_name: item.first_name, total: result.total, percent: result.percent, grade: result.grade, count: result.count });
    }
    out.sort((a, b) => Number(b.percent) - Number(a.percent));
    return json({ period: { id: found.row.id, label: found.row.label }, leaderboard: out });
  }

  /* ---- team plan items (shared timed items, 1..5 importance) ---- */
  if ((m = /^\/api\/groups\/(\d+)\/items$/.exec(p))) {
    const groupId = Number(m[1]);
    const role = await requireGroupMember(env, groupId, tg.id);
    const leader = role === "owner" || role === "co_leader";
    if (method === "GET") {
      const rows = await dbAll<Dict>(env, "SELECT gi.*, u.first_name FROM group_items gi JOIN users u ON u.id = gi.user_id WHERE gi.group_id = ? ORDER BY gi.due_at, gi.id", groupId);
      return json(rows.map((r) => ({
        id: r.id, group_id: r.group_id, user_id: r.user_id, first_name: r.first_name || "",
        title: r.title, notes: r.notes || "", due_at: normInstant(r.due_at), importance: Number(r.importance) || 3,
        can_edit: r.user_id === tg.id || leader,
      })));
    }
    if (method === "POST") {
      const b = await ctx.body();
      const title = needString(b.title, "title", 1, 200);
      const dueAt = toInstant(b.due_at, "due_at");
      const imp = importanceOf(b.importance, 3);
      const notes = optString(b.notes, "notes", "", 1000);
      const res = await dbRun(env, "INSERT INTO group_items (group_id, user_id, title, notes, due_at, importance, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", groupId, tg.id, title, notes, dueAt, imp, nowIso());
      const u = await dbFirst<Dict>(env, "SELECT first_name FROM users WHERE id = ?", tg.id);
      return json({ id: Number(res.meta.last_row_id), group_id: groupId, user_id: tg.id, first_name: (u && u.first_name) || "", title, notes, due_at: dueAt, importance: imp, can_edit: true });
    }
  }
  if ((m = /^\/api\/groups\/(\d+)\/items\/(\d+)$/.exec(p)) && (method === "PATCH" || method === "DELETE")) {
    const groupId = Number(m[1]);
    const itemId = Number(m[2]);
    const role = await requireGroupMember(env, groupId, tg.id);
    const item = await dbFirst<Dict>(env, "SELECT * FROM group_items WHERE id = ? AND group_id = ?", itemId, groupId);
    if (!item) bad(404, "Item not found");
    const canEdit = item!.user_id === tg.id || role === "owner" || role === "co_leader";
    if (!canEdit) bad(403, "You can only change your own items");
    if (method === "PATCH") {
      const b = await ctx.body();
      const sets: string[] = [];
      const args: unknown[] = [];
      if (b.title !== undefined && b.title !== null) { sets.push("title = ?"); args.push(needString(b.title, "title", 1, 200)); }
      if (b.due_at !== undefined && b.due_at !== null) { sets.push("due_at = ?"); args.push(toInstant(b.due_at, "due_at")); }
      if (b.importance !== undefined && b.importance !== null) { sets.push("importance = ?"); args.push(importanceOf(b.importance)); }
      if (b.notes !== undefined && b.notes !== null) { sets.push("notes = ?"); args.push(optString(b.notes, "notes", "", 1000)); }
      if (sets.length) await dbRun(env, `UPDATE group_items SET ${sets.join(", ")} WHERE id = ?`, ...args, itemId);
      const r2 = (await dbFirst<Dict>(env, "SELECT gi.*, u.first_name FROM group_items gi JOIN users u ON u.id = gi.user_id WHERE gi.id = ?", itemId)) as Dict;
      return json({ id: r2.id, group_id: r2.group_id, user_id: r2.user_id, first_name: r2.first_name || "", title: r2.title, notes: r2.notes || "", due_at: normInstant(r2.due_at), importance: Number(r2.importance) || 3, can_edit: true });
    }
    await dbRun(env, "DELETE FROM group_items WHERE id = ?", itemId);
    return json({ deleted: true });
  }

  /* ---- reminders ---- */
  if (p === "/api/reminders" && method === "GET") {
    const rows = await dbAll<Dict>(env, "SELECT * FROM reminders WHERE user_id = ? ORDER BY due_at DESC", tg.id);
    return json(rows.map((r) => ({ id: r.id, text: r.text, due_at: normInstant(r.due_at), recurrence: r.recurrence || "once", timezone: r.timezone || "UTC", status: r.status || "scheduled", group_id: r.group_id ?? null, target_user_id: r.target_user_id ?? null, last_sent_at: normInstant(r.last_sent_at) })));
  }
  if (p === "/api/reminders" && method === "POST") {
    await ensureUser(env, tg);
    const b = await ctx.body();
    const text = needString(b.text, "text", 1, 1000);
    const dueAt = toInstant(b.due_at, "due_at");
    const recurrence = needEnum(b.recurrence, "recurrence", ["once", "daily", "weekly", "monthly"] as const, "once");
    const timezone = optString(b.timezone, "timezone", "UTC", 64);
    const groupId = b.group_id === undefined || b.group_id === null ? null : optInt(b.group_id, "group_id", 0, -2147483648, 2147483647);
    const targetUserId = b.target_user_id === undefined || b.target_user_id === null ? null : optInt(b.target_user_id, "target_user_id", 0, -2147483648, 2147483647);
    await validateReminderTarget(env, tg.id, groupId, targetUserId);
    const res = await dbRun(env, "INSERT INTO reminders (user_id, group_id, target_user_id, text, due_at, recurrence, timezone, status, attempts, last_error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled', 0, '', ?)", tg.id, groupId, targetUserId, text, dueAt, recurrence, timezone, nowIso());
    return json({ id: Number(res.meta.last_row_id), text, due_at: dueAt, recurrence, timezone, status: "scheduled", group_id: groupId, target_user_id: targetUserId });
  }
  if ((m = /^\/api\/reminders\/(\d+)$/.exec(p)) && (method === "PATCH" || method === "DELETE")) {
    const id = Number(m[1]);
    const r = await dbFirst<Dict>(env, "SELECT * FROM reminders WHERE id = ?", id);
    if (!r || r.user_id !== tg.id) bad(404, "Reminder not found");
    if (method === "PATCH") {
      const b = await ctx.body();
      const sets: string[] = [];
      const args: unknown[] = [];
      const changes: Dict = {};
      if (b.text !== undefined && b.text !== null) { changes.text = needString(b.text, "text", 1, 1000); sets.push("text = ?"); args.push(changes.text); }
      if (b.due_at !== undefined && b.due_at !== null) { changes.due_at = toInstant(b.due_at, "due_at"); sets.push("due_at = ?"); args.push(changes.due_at); }
      if (b.recurrence !== undefined && b.recurrence !== null) { changes.recurrence = needEnum(b.recurrence, "recurrence", ["once", "daily", "weekly", "monthly"] as const); sets.push("recurrence = ?"); args.push(changes.recurrence); }
      if (b.timezone !== undefined && b.timezone !== null) { changes.timezone = optString(b.timezone, "timezone", "UTC", 64); sets.push("timezone = ?"); args.push(changes.timezone); }
      if (b.status !== undefined && b.status !== null) { changes.status = needEnum(b.status, "status", ["scheduled", "sent", "done", "snoozed", "failed"] as const); sets.push("status = ?"); args.push(changes.status); }
      if (b.group_id !== undefined && b.group_id !== null) { changes.group_id = optInt(b.group_id, "group_id", 0, -2147483648, 2147483647); sets.push("group_id = ?"); args.push(changes.group_id); }
      if (b.target_user_id !== undefined && b.target_user_id !== null) { changes.target_user_id = optInt(b.target_user_id, "target_user_id", 0, -2147483648, 2147483647); sets.push("target_user_id = ?"); args.push(changes.target_user_id); }
      await validateReminderTarget(env, tg.id, changes.group_id !== undefined ? changes.group_id : r.group_id, changes.target_user_id !== undefined ? changes.target_user_id : r.target_user_id);
      if (sets.length) await dbRun(env, `UPDATE reminders SET ${sets.join(", ")} WHERE id = ?`, ...args, id);
      const r2 = (await dbFirst<Dict>(env, "SELECT * FROM reminders WHERE id = ?", id)) as Dict;
      return json({ id: r2.id, text: r2.text, due_at: normInstant(r2.due_at), recurrence: r2.recurrence || "once", timezone: r2.timezone || "UTC", status: r2.status || "scheduled", group_id: r2.group_id ?? null, target_user_id: r2.target_user_id ?? null });
    }
    await dbRun(env, "DELETE FROM reminders WHERE id = ?", id);
    return json({ deleted: true });
  }

  /* ---- payments ---- */
  if (p === "/api/payments/invoice-link" && method === "POST") {
    await ensureUser(env, tg);
    const b = await ctx.body();
    const amount = Number(b.amount_stars);
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000) bad(422, "amount_stars: Input should be between 1 and 100000");
    if (!env.BOT_TOKEN) bad(400, "BOT_TOKEN is required");
    const data = await tgApi(env, "createInvoiceLink", {
      title: "Support Time & Work Manager", description: "Voluntary support via Telegram Stars",
      payload: `support:${tg.id}:${amount}`, currency: "XTR", prices: [{ label: "Support", amount }],
    });
    if (!data.ok || !data.result) bad(502, "Could not create the payment link right now");
    return json({ url: data.result });
  }
  if ((m = /^\/api\/admin\/payments\/(\d+)\/refund$/.exec(p)) && method === "POST") {
    const admins = (env.ADMIN_USER_IDS || "").split(",").map((x) => Number(x.trim())).filter((x) => Number.isInteger(x) && x > 0);
    if (!admins.includes(tg.id)) bad(403, "Admin only");
    const paymentId = Number(m[1]);
    const payment = await dbFirst<Dict>(env, "SELECT * FROM payments WHERE id = ?", paymentId);
    if (!payment) bad(404, "Payment not found");
    if (payment.status === "refunded") bad(400, "Payment was already refunded");
    const resp = await tgApi(env, "refundStarPayment", { user_id: payment.user_id, telegram_payment_charge_id: payment.telegram_charge_id });
    if (!resp.ok) bad(502, "Telegram refund failed");
    await dbRun(env, "UPDATE payments SET status = 'refunded', refunded_at = ? WHERE id = ?", nowIso(), paymentId);
    const stillPaid = await dbFirst(env, "SELECT id FROM payments WHERE user_id = ? AND status = 'paid' AND id != ? LIMIT 1", payment.user_id, paymentId);
    if (!stillPaid) await dbRun(env, "UPDATE users SET supporter_badge = 0 WHERE id = ?", payment.user_id);
    await audit(env, tg.id, "payment_refunded", { details: String(paymentId) });
    return json({ refunded: true });
  }

  /* ---- export ---- */
  if (p === "/api/export" && method === "POST") {
    const user = await ensureUser(env, tg);
    const b = await ctx.body();
    const format = needEnum(b.format, "format", ["json", "csv"] as const, "json");
    const sections = await dbAll<Dict>(env, "SELECT * FROM sections WHERE user_id = ?", tg.id);
    const tables = await dbAll<Dict>(env, "SELECT * FROM tables WHERE owner_user_id = ? AND is_group = 0", tg.id);
    const todos = await dbAll<Dict>(env, "SELECT * FROM todos WHERE user_id = ?", tg.id);
    const reminders = await dbAll<Dict>(env, "SELECT * FROM reminders WHERE user_id = ?", tg.id);
    const tableOut: Dict[] = [];
    for (const t of tables) tableOut.push(tablePayload(t as TableRow, await ruleRowFor(env, t.id)));
    const payload = {
      user: userPayload(user),
      sections: sections.map((s) => ({ id: s.id, name: s.name, icon: s.icon, color: s.color })),
      tables: tableOut,
      todos: todos.map((t) => ({ id: t.id, title: t.title, notes: t.notes, status: t.status, priority: t.priority, due_at: normInstant(t.due_at) })),
      reminders: reminders.map((r) => ({ id: r.id, text: r.text, due_at: normInstant(r.due_at), recurrence: r.recurrence || "once", status: r.status || "scheduled" })),
    };
    if (format === "json") return json({ filename: "time-work-manager-export.json", content: JSON.stringify(payload, null, 2) });
    const csvCell = (v: unknown): string => {
      let s = v === null || v === undefined ? "" : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = ["type,id,name,value"];
    for (const s of payload.sections) lines.push(["section", s.id, csvCell(s.name), csvCell(s.color)].join(","));
    for (const t of payload.tables) lines.push(["table", t.id, csvCell(t.title), csvCell(t.table_type)].join(","));
    for (const td of payload.todos) lines.push(["todo", td.id, csvCell(td.title), csvCell(td.status)].join(","));
    return json({ filename: "time-work-manager-export.csv", content: lines.join("\r\n") + "\r\n" });
  }

  bad(404, "Not Found");
}

async function validateReminderTarget(env: Env, userId: number, groupId: number | null, targetUserId: number | null): Promise<void> {
  if (groupId !== null && groupId !== undefined) {
    await requireGroupLeader(env, groupId, userId);
    if (targetUserId !== null && targetUserId !== undefined) {
      const target = await dbFirst(env, "SELECT id FROM group_members WHERE group_id = ? AND user_id = ?", groupId, targetUserId);
      if (!target) bad(422, "Reminder target must be a member of the group");
    }
  } else if (targetUserId !== null && targetUserId !== undefined && targetUserId !== userId) {
    bad(403, "Reminders can only target yourself");
  }
}

/* ------------------------------------------------------------------ static assets */

function serveAsset(pathname: string, method: string): Response | null {
  if (method !== "GET" && method !== "HEAD") return null;
  const direct = EMBEDDED_ASSETS[pathname];
  const hasExt = /\.[a-zA-Z0-9]+$/.test(pathname);
  const asset = direct || (!hasExt ? EMBEDDED_ASSETS["/"] : undefined);
  if (!asset) return null;
  const headers: Record<string, string> = {
    "content-type": asset.type,
    // Hashed assets never change; fonts are stable and worth caching so repeat opens skip re-downloading ~200 KB.
    "cache-control": pathname.startsWith("/assets/")
      ? "public, max-age=31536000, immutable"
      : pathname.startsWith("/fonts/")
        ? "public, max-age=604800"
        : "no-cache",
  };
  if (asset.encoding === "base64") {
    const bin = atob(asset.body);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Response(method === "HEAD" ? null : bytes, { status: 200, headers });
  }
  return new Response(method === "HEAD" ? null : asset.body, { status: 200, headers });
}

/* ------------------------------------------------------------------ fetch entry */

const API_PREFIXES = ["/api/", "/telegram/"];

async function handleFetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  if (pathname === "/health") return json({ status: "ok" });

  if (pathname === "/telegram/webhook" && method === "POST") {
    const supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    if (!env.WEBHOOK_SECRET || !timingSafeEqual(supplied, env.WEBHOOK_SECRET)) return new Response("Unauthorized", { status: 401 });
    let update: Dict;
    try {
      update = (await request.json()) as Dict;
    } catch {
      return json({ detail: "Invalid JSON payload" }, 400);
    }
    ctx.waitUntil(handleUpdate(update, env).catch((e) => console.error("webhook error:", e)));
    return json({ ok: true });
  }

  if (pathname.startsWith("/api/")) {
    try {
      const tg = await authenticate(request, env);
      return await handleApi({
        request, env, url, tg,
        body: async () => parseBody(await request.text()),
      });
    } catch (e) {
      return errorResponse(e);
    }
  }

  if (pathname.startsWith("/api") || API_PREFIXES.some((p) => pathname.startsWith(p))) {
    return json({ detail: "Not Found" }, 404);
  }

  const asset = serveAsset(pathname, method);
  if (asset) return asset;
  return json({ detail: "Not Found" }, 404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handleFetch(request, env, ctx);
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil((async () => {
      await deliverTodos(env);
      await deliverReminders(env);
    })());
  },
} satisfies ExportedHandler<Env>;
