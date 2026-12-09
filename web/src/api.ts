import { getInitData } from "./telegram";
import type {
  Group,
  GroupMember,
  LeaderboardRow,
  Me,
  Reminder,
  Section,
  Settings,
  Table,
  TableEntry,
  TablePeriod,
  TableResult,
  TableRule,
  Todo,
} from "./types";

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const initData = getInitData();
  const headers = new Headers(options.headers || {});
  headers.set("X-Telegram-Init-Data", initData);
  if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const msg = typeof data === "object" && data && "detail" in data ? String((data as { detail: unknown }).detail) : `${res.status}`;
    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

function qs(params: Record<string, string | number | undefined>) {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") out.set(key, String(value));
  }
  const text = out.toString();
  return text ? `?${text}` : "";
}

export const api = {
  me: () => request<Me>("/api/me"),
  patchSettings: (body: Partial<Settings>) => request<Me>("/api/settings", { method: "PATCH", body: JSON.stringify(body) }),
  deleteMe: () => request<{ deleted: boolean }>("/api/me", { method: "DELETE" }),

  sections: () => request<Section[]>("/api/sections"),
  createSection: (body: Pick<Section, "name"> & Partial<Section>) => request<Section>("/api/sections", { method: "POST", body: JSON.stringify(body) }),
  patchSection: (id: number, body: Pick<Section, "name"> & Partial<Section>) => request<Section>(`/api/sections/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSection: (id: number) => request<{ deleted: boolean }>(`/api/sections/${id}`, { method: "DELETE" }),

  tables: () => request<Table[]>("/api/tables"),
  createTable: (body: Pick<Table, "title" | "table_type" | "period"> & Partial<Table>) => request<Table>("/api/tables", { method: "POST", body: JSON.stringify(body) }),
  table: (id: number) => request<Table>(`/api/tables/${id}`),
  patchTable: (id: number, body: Pick<Table, "title" | "table_type" | "period"> & Partial<Table>) => request<Table>(`/api/tables/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTable: (id: number) => request<{ deleted: boolean }>(`/api/tables/${id}`, { method: "DELETE" }),
  patchTableRules: (id: number, body: TableRule) => request<Table>(`/api/tables/${id}/rules`, { method: "PATCH", body: JSON.stringify(body) }),
  tableResult: (id: number, period?: string) => request<TableResult>(`/api/tables/${id}/result${qs({ period })}`),
  tablePeriods: (id: number) => request<TablePeriod[]>(`/api/tables/${id}/periods`),
  createTablePeriod: (id: number, label: string) => request<TablePeriod>(`/api/tables/${id}/periods${qs({ label })}`, { method: "POST" }),
  tableEntries: async (id: number, period?: string) => {
    const res = await request<{ period: TablePeriod; entries: TableEntry[] }>(`/api/tables/${id}/entries${qs({ period })}`);
    return res.entries;
  },
  createTableEntry: (id: number, body: Pick<TableEntry, "name" | "weight" | "score"> & Partial<TableEntry>) => request<TableEntry>(`/api/tables/${id}/entries`, { method: "POST", body: JSON.stringify(body) }),
  patchEntry: (id: number, body: Pick<TableEntry, "name" | "weight" | "score"> & Partial<TableEntry>) => request<TableEntry>(`/api/entries/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteEntry: (id: number) => request<{ deleted: boolean }>(`/api/entries/${id}`, { method: "DELETE" }),

  todos: () => request<Todo[]>("/api/todos"),
  createTodo: (body: Pick<Todo, "title"> & Partial<Todo>) => request<Todo>("/api/todos", { method: "POST", body: JSON.stringify(body) }),
  patchTodo: (id: number, body: Partial<Todo>) => request<Todo>(`/api/todos/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTodo: (id: number) => request<{ deleted: boolean }>(`/api/todos/${id}`, { method: "DELETE" }),

  groups: () => request<Group[]>("/api/groups"),
  createGroup: (body: { name: string }) => request<Group>("/api/groups", { method: "POST", body: JSON.stringify(body) }),
  createInvite: (id: number, body: { expires_in_hours?: number; max_uses?: number }) => request<{ token: string; link: string; expires_at: string | null; max_uses: number | null }>(`/api/groups/${id}/invites`, { method: "POST", body: JSON.stringify(body) }),
  joinInvite: (token: string) => request<Group>(`/api/groups/invites/${encodeURIComponent(token)}/join`, { method: "POST" }),
  groupMembers: (id: number) => request<GroupMember[]>(`/api/groups/${id}/members`),
  patchMember: (groupId: number, userId: number, body: { role: "co_leader" | "member" }) => request<{ ok: boolean; user_id: number; role: string }>(`/api/groups/${groupId}/members/${userId}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteMember: (groupId: number, userId: number) => request<{ deleted: boolean }>(`/api/groups/${groupId}/members/${userId}`, { method: "DELETE" }),

  groupTables: (id: number) => request<Table[]>(`/api/groups/${id}/tables`),
  createGroupTable: (id: number, body: Pick<Table, "title" | "table_type" | "period"> & Partial<Table>) => request<Table>(`/api/groups/${id}/tables`, { method: "POST", body: JSON.stringify(body) }),
  groupEntries: async (id: number, tableId: number, period?: string) => {
    const res = await request<{ period: TablePeriod; entries: TableEntry[] }>(`/api/groups/${id}/entries${qs({ table_id: tableId, period })}`);
    return res.entries;
  },
  createGroupEntry: (id: number, tableId: number, body: Pick<TableEntry, "name" | "weight" | "score"> & Partial<TableEntry>) => request<TableEntry>(`/api/groups/${id}/entries${qs({ table_id: tableId })}`, { method: "POST", body: JSON.stringify(body) }),
  leaderboard: async (id: number, tableId: number, period?: string) => {
    const res = await request<{ period: TablePeriod; leaderboard: LeaderboardRow[] }>(`/api/groups/${id}/leaderboard${qs({ table_id: tableId, period })}`);
    return res.leaderboard;
  },

  reminders: () => request<Reminder[]>("/api/reminders"),
  createReminder: (body: Pick<Reminder, "text" | "due_at"> & Partial<Reminder>) => request<Reminder>("/api/reminders", { method: "POST", body: JSON.stringify(body) }),
  patchReminder: (id: number, body: Partial<Reminder>) => request<Reminder>(`/api/reminders/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteReminder: (id: number) => request<{ deleted: boolean }>(`/api/reminders/${id}`, { method: "DELETE" }),

  invoiceLink: (amount_stars: number) => request<{ url: string }>("/api/payments/invoice-link", { method: "POST", body: JSON.stringify({ amount_stars }) }),
  exportData: (format: "json" | "csv") => request<{ filename: string; content: string }>("/api/export", { method: "POST", body: JSON.stringify({ format }) }),
};
