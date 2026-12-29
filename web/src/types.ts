export type Lang = "en" | "fa";
export type Theme = "light" | "dark";
export type Calendar = "gregorian" | "jalali";
export type Tab = "personal" | "group" | "messages" | "support";
export type Period = "daily" | "weekly" | "monthly";
export type Aggregation = "weighted_sum" | "weighted_average" | "plain_sum" | "product" | "formula";

export type Settings = {
  language: Lang;
  theme: Theme;
  timezone: string;
  calendar: Calendar;
  notifications_enabled: boolean;
  supporter_badge?: boolean;
};

export type Me = {
  id: number;
  first_name: string;
  username?: string | null;
  settings: Settings;
};

export type Section = { id: number; name: string; icon?: string; color?: string; position?: number };

export type GradeBand = { min_percent: string; label: string };

export type TableRule = {
  score_min: string;
  score_max: string;
  weight_min: string;
  weight_max: string;
  weight_default: string;
  aggregation: Aggregation;
  normalize_percent: boolean;
  formula: string;
  grade_scale: GradeBand[];
};

export type Table = {
  id: number;
  title: string;
  table_type: "tasks" | "goals" | "habits" | "swot" | "custom";
  period: Period;
  section_id?: number | null;
  group_id?: number | null;
  is_group: boolean;
  rule: TableRule;
};

export type TablePeriod = { id: number; label: string };

export type TableEntry = {
  id: number;
  table_id?: number;
  period_id?: number;
  user_id: number;
  first_name?: string;
  name: string;
  weight: string;
  score: string;
  description: string;
  position: number;
};

export type ResultItem = Omit<TableEntry, "id" | "user_id" | "position"> & { weighted: string };
export type TableResultBody = {
  items: ResultItem[];
  total: string;
  max_possible: string;
  percent: string;
  grade: string;
  count: number;
};

export type TableResult = { period: TablePeriod; result: TableResultBody };

export type Todo = {
  id: number;
  title: string;
  notes: string;
  due_at: string | null;
  priority: "low" | "medium" | "high";
  status: "open" | "done";
  section_id?: number | null;
};

export type Group = { id: number; name: string; role?: string; owner_id?: number };
export type GroupMember = { user_id: number; first_name?: string; username?: string | null; role: string };
/** Team plan item: a timed item any member adds for the group, tagged with a 1..5 importance colour. */
export type GroupItem = {
  id: number;
  group_id: number;
  user_id: number;
  first_name?: string;
  title: string;
  notes: string;
  due_at: string;
  importance: number;
  can_edit: boolean;
};
export type LeaderboardRow = { user_id: number; first_name?: string; total: string; percent: string; grade: string; count: number };
export type Reminder = {
  id: number;
  text: string;
  due_at: string;
  recurrence: "once" | "daily" | "weekly" | "monthly";
  timezone: string;
  status: "scheduled" | "sent" | "done" | "snoozed" | "failed";
  group_id?: number | null;
  target_user_id?: number | null;
  last_sent_at?: string | null;
};

export type Dict = Record<string, string>;
