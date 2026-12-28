// Date helpers for the Daylight views. Gregorian and Jalali share one shape:
// a "month" is (year, month 1..12) and a "day" is a local Date at midnight.
// The Jalali conversion is the standard jalaali algorithm, kept local so the
// Mini App has no runtime dependency on a calendar package.

export type CalendarSystem = "gregorian" | "jalali";

const FA_MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
const EN_JALALI_MONTHS = ["Farvardin", "Ordibehesht", "Khordad", "Tir", "Mordad", "Shahrivar", "Mehr", "Aban", "Azar", "Dey", "Bahman", "Esfand"];
const FA_GREG_MONTHS = ["ژانویه", "فوریه", "مارس", "آوریل", "مه", "ژوئن", "ژوئیه", "اوت", "سپتامبر", "اکتبر", "نوامبر", "دسامبر"];
const EN_GREG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WD_FA_LONG = ["یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه"];
const WD_FA_SHORT = ["ی", "د", "س", "چ", "پ", "ج", "ش"];
const WD_EN_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WD_EN_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const div = (a: number, b: number) => Math.trunc(a / b);
const mod = (a: number, b: number) => a - Math.trunc(a / b) * b;

export function toJalali(date: Date): { jy: number; jm: number; jd: number } {
  let gy = date.getFullYear();
  const gm = date.getMonth() + 1;
  const gd = date.getDate();
  const gDaysInMonth = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  let jy = gy <= 1600 ? 0 : 979;
  gy -= gy <= 1600 ? 621 : 1600;
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days = 365 * gy + div(gy2 + 3, 4) - div(gy2 + 99, 100) + div(gy2 + 399, 400) - 80 + gd + gDaysInMonth[gm - 1];
  jy += 33 * div(days, 12053);
  days %= 12053;
  jy += 4 * div(days, 1461);
  days %= 1461;
  if (days > 365) {
    jy += div(days - 1, 365);
    days = (days - 1) % 365;
  }
  const jm = days < 186 ? 1 + div(days, 31) : 7 + div(days - 186, 30);
  const jd = 1 + (days < 186 ? mod(days, 31) : mod(days - 186, 30));
  return { jy, jm, jd };
}

export function fromJalali(jy: number, jm: number, jd: number): Date {
  let gy = jy <= 979 ? 621 : 1600;
  jy -= jy <= 979 ? 0 : 979;
  let days = 365 * jy + div(jy, 33) * 8 + div(mod(jy, 33) + 3, 4) + 78 + jd + (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  gy += 400 * div(days, 146097);
  days %= 146097;
  if (days > 36524) {
    days -= 1;
    gy += 100 * div(days, 36524);
    days %= 36524;
    if (days >= 365) days += 1;
  }
  gy += 4 * div(days, 1461);
  days %= 1461;
  if (days > 365) {
    gy += div(days - 1, 365);
    days = (days - 1) % 365;
  }
  let gd = days + 1;
  const leap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
  const monthDays = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 1;
  while (gm <= 12 && gd > monthDays[gm]) {
    gd -= monthDays[gm];
    gm += 1;
  }
  return new Date(gy, gm - 1, gd);
}

export function startOfDay(value: Date | string | number): Date {
  const d = new Date(value);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(value: Date, amount: number): Date {
  const d = new Date(value);
  d.setDate(d.getDate() + amount);
  return startOfDay(d);
}

export function isSameDay(a: Date | null | undefined, b: Date | null | undefined): boolean {
  if (!a || !b) return false;
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function startOfWeek(value: Date, weekStartsOn: number): Date {
  const d = startOfDay(value);
  const diff = (d.getDay() - weekStartsOn + 7) % 7;
  return addDays(d, -diff);
}

export function weekStartsOnFor(lang: string): number {
  return lang === "fa" ? 6 : 1; // Saturday in Persian, Monday in English
}

/** Position of this date in the timeline axis: minutes from local midnight. */
export function minutesOfDay(value: Date): number {
  return value.getHours() * 60 + value.getMinutes();
}

export function minutesToClock(total: number): string {
  const normalized = ((total % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function weekdayLong(date: Date, lang: string): string {
  return (lang === "fa" ? WD_FA_LONG : WD_EN_LONG)[date.getDay()];
}

export function weekdayShort(date: Date, lang: string): string {
  return (lang === "fa" ? WD_FA_SHORT : WD_EN_SHORT)[date.getDay()];
}

export function monthName(year: number, month: number, lang: string, calendar: CalendarSystem): string {
  if (calendar === "jalali") return (lang === "fa" ? FA_MONTHS : EN_JALALI_MONTHS)[month - 1];
  return (lang === "fa" ? FA_GREG_MONTHS : EN_GREG_MONTHS)[month - 1];
}

/** Year + month of a date in the chosen calendar. */
export function monthOf(date: Date, calendar: CalendarSystem): { year: number; month: number } {
  if (calendar === "jalali") {
    const j = toJalali(date);
    return { year: j.jy, month: j.jm };
  }
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

export function dayNumber(date: Date, calendar: CalendarSystem): number {
  return calendar === "jalali" ? toJalali(date).jd : date.getDate();
}

/** Short human label such as "دوشنبه ۷ دی" or "Mon, Dec 28". */
export function dayLabel(date: Date, lang: string, calendar: CalendarSystem, n: (v: number | string) => string): string {
  const { year, month } = monthOf(date, calendar);
  const name = monthName(year, month, lang, calendar);
  const day = n(dayNumber(date, calendar));
  return lang === "fa" ? `${weekdayLong(date, lang)} ${day} ${name}` : `${weekdayLong(date, lang)}, ${name} ${day}`;
}

export function monthTitle(year: number, month: number, lang: string, calendar: CalendarSystem, n: (v: number | string) => string): string {
  return `${monthName(year, month, lang, calendar)} ${n(year)}`;
}

export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: mod(index, 12) + 1 };
}

export function daysInMonth(year: number, month: number, calendar: CalendarSystem): number {
  if (calendar === "gregorian") return new Date(year, month, 0).getDate();
  const start = fromJalali(year, month, 1).getTime();
  const next = month === 12 ? fromJalali(year + 1, 1, 1).getTime() : fromJalali(year, month + 1, 1).getTime();
  return Math.round((next - start) / 86400000);
}

/** Day of week (0 = Sunday) for the first day of a month in either calendar. */
function firstWeekday(year: number, month: number, calendar: CalendarSystem): number {
  if (calendar === "gregorian") return new Date(year, month - 1, 1).getDay();
  return fromJalali(year, month, 1).getDay();
}

export type MonthCell = { date: Date; day: number; inMonth: boolean; key: string };

/** Six rows of seven days so the grid never jumps when paging months. */
export function monthCells(year: number, month: number, calendar: CalendarSystem, weekStartsOn: number): MonthCell[] {
  const total = daysInMonth(year, month, calendar);
  const offset = (firstWeekday(year, month, calendar) - weekStartsOn + 7) % 7;
  const firstDate = calendar === "gregorian" ? new Date(year, month - 1, 1) : fromJalali(year, month, 1);
  const cells: MonthCell[] = [];
  for (let i = 0; i < 42; i += 1) {
    const date = addDays(firstDate, i - offset);
    const inMonth = i >= offset && i < offset + total;
    const day = calendar === "gregorian" ? date.getDate() : toJalali(date).jd;
    cells.push({ date, day, inMonth, key: `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}` });
  }
  return cells;
}

export function weekDates(anchor: Date, weekStartsOn: number): Date[] {
  const start = startOfWeek(anchor, weekStartsOn);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** Human-friendly relative day name for grouping reminders ("Today", "Tomorrow", or a date). */
export function relativeDayLabel(date: Date, today: Date, lang: string, calendar: CalendarSystem, n: (v: number | string) => string, words: { today: string; tomorrow: string; yesterday: string }): string {
  const diff = Math.round((startOfDay(date).getTime() - startOfDay(today).getTime()) / 86400000);
  if (diff === 0) return words.today;
  if (diff === 1) return words.tomorrow;
  if (diff === -1) return words.yesterday;
  return dayLabel(date, lang, calendar, n);
}

export function weekRangeLabel(start: Date, lang: string, calendar: CalendarSystem, n: (v: number | string) => string): string {
  const end = addDays(start, 6);
  const m1 = monthOf(start, calendar);
  const m2 = monthOf(end, calendar);
  const d1 = n(dayNumber(start, calendar));
  const d2 = n(dayNumber(end, calendar));
  if (m1.year === m2.year && m1.month === m2.month) {
    const name = monthName(m1.year, m1.month, lang, calendar);
    return lang === "fa" ? `${d1} تا ${d2} ${name}` : `${name} ${d1} to ${d2}`;
  }
  const a1 = dayLabel(start, lang, calendar, n).replace(/^[^ ]+ /, "");
  const a2 = dayLabel(end, lang, calendar, n).replace(/^[^ ]+ /, "");
  return `${a1} - ${a2}`;
}
