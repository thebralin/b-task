/**
 * Расписание напоминаний. Моменты храним строкой «YYYY-MM-DD HH:MM» по местному времени:
 * так их можно сравнивать как строки и не думать о часовых поясах.
 * Без зависимостей от стора и платформы — этот файл использует и MCP-сервер.
 */
import type { Recurrence, Reminder, ReminderRepeat } from "./types";
import { addDays, diffDays, DOW_SHORT, fromMin, fromYmd, isoDow, toMin, weekStart, ymd } from "./date";

export const stamp = (d: Date) => `${ymd(d)} ${fromMin(d.getHours() * 60 + d.getMinutes())}`;
export const nowStamp = () => stamp(new Date());
export const stampDate = (s: string) => s.slice(0, 10);
export const stampTime = (s: string) => s.slice(11, 16);
export const stampToDate = (s: string) => {
  const d = fromYmd(stampDate(s));
  const m = toMin(stampTime(s));
  d.setHours(Math.floor(m / 60), m % 60, 0, 0);
  return d;
};
export const addMinutes = (s: string, n: number) => stamp(new Date(stampToDate(s).getTime() + n * 60000));

const lastDayOfMonth = (y: number, m: number) => new Date(y, m + 1, 0).getDate();

/** Подходит ли день под правило (без учёта времени). */
export function matchesDate(r: Pick<Reminder, "date" | "repeat">, date: string): boolean {
  if (date < r.date) return false;
  const rep = r.repeat;
  if (!rep) return date === r.date;
  const n = Math.max(1, rep.interval || 1);
  const dow = isoDow(date);
  switch (rep.kind) {
    case "daily":
      return diffDays(date, r.date) % n === 0;
    case "weekdays":
      return dow <= 5;
    case "weekly": {
      const days = rep.days?.length ? rep.days : [isoDow(r.date)];
      if (!days.includes(dow)) return false;
      return (diffDays(weekStart(date), weekStart(r.date)) / 7) % n === 0;
    }
    case "monthly": {
      const a = fromYmd(r.date);
      const b = fromYmd(date);
      const months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
      if (months % n !== 0) return false;
      // 31-е в коротком месяце срабатывает в последний день месяца.
      return b.getDate() === Math.min(a.getDate(), lastDayOfMonth(b.getFullYear(), b.getMonth()));
    }
    case "yearly": {
      const a = fromYmd(r.date);
      const b = fromYmd(date);
      if ((b.getFullYear() - a.getFullYear()) % n !== 0 || a.getMonth() !== b.getMonth()) return false;
      return b.getDate() === Math.min(a.getDate(), lastDayOfMonth(b.getFullYear(), b.getMonth()));
    }
    case "hourly":
      return !rep.days?.length || rep.days.includes(dow);
  }
}

/** Времена срабатывания в подходящий день. */
export function timesOn(r: Pick<Reminder, "time" | "repeat">): string[] {
  const rep = r.repeat;
  if (rep?.kind !== "hourly") return [r.time];
  const step = Math.max(1, rep.interval || 1) * 60;
  const end = rep.until ? toMin(rep.until) : 23 * 60 + 59;
  const out: string[] = [];
  for (let m = toMin(r.time); m <= end && out.length < 48; m += step) out.push(fromMin(m));
  return out;
}

/** Срабатывания в конкретный день. */
export const occurrencesOn = (r: Pick<Reminder, "date" | "time" | "repeat">, date: string) => (matchesDate(r, date) ? timesOn(r).map((t) => `${date} ${t}`) : []);

/** Ближайшее срабатывание строго после `after`, или null, если правило исчерпано. */
export function nextAfter(r: Pick<Reminder, "date" | "time" | "repeat">, after: string): string | null {
  let d = stampDate(after) > r.date ? stampDate(after) : r.date;
  // Годовой повтор с интервалом может ждать долго; дальше десяти лет не ищем.
  for (let i = 0; i < 3700; i++, d = addDays(d, 1)) {
    if (!matchesDate(r, d)) continue;
    const hit = timesOn(r).find((t) => `${d} ${t}` > after);
    if (hit) return `${d} ${hit}`;
    if (!r.repeat) return null;
  }
  return null;
}

/** Пересчёт ближайшего срабатывания: текущую минуту тоже считаем будущим. */
export const scheduleNext = (r: Pick<Reminder, "date" | "time" | "repeat">) => nextAfter(r, addMinutes(nowStamp(), -1));

export function describeRepeat(rep: ReminderRepeat | null): string {
  if (!rep) return "Один раз";
  const n = Math.max(1, rep.interval || 1);
  const days = rep.days?.length ? rep.days.map((d) => DOW_SHORT[d - 1]).join(", ") : "";
  switch (rep.kind) {
    case "daily":
      return n === 1 ? "Каждый день" : `Каждые ${n} дн.`;
    case "weekdays":
      return "По будням";
    case "weekly":
      return `${n === 1 ? "Каждую неделю" : `Каждые ${n} нед.`}${days ? `: ${days}` : ""}`;
    case "monthly":
      return n === 1 ? "Каждый месяц" : `Каждые ${n} мес.`;
    case "yearly":
      return n === 1 ? "Каждый год" : `Каждые ${n} г.`;
    case "hourly":
      return `${n === 1 ? "Каждый час" : `Каждые ${n} ч`}${rep.until ? ` до ${rep.until}` : ""}${days ? `, ${days}` : ""}`;
  }
}

export const fromRecurrence = (r: Recurrence | null | undefined): ReminderRepeat | null => (r ? { kind: r.kind, interval: r.interval, days: r.days } : null);

/**
 * Что умный ввод задач не знает, но нужно напоминаниям: «каждые 2 часа», «каждый час с 9 до 18»,
 * «каждый год». Вырезает эти куски и возвращает правило; остальное разбирает обычный parse().
 */
export function preparse(text: string): { rest: string; repeat: ReminderRepeat | null; time?: string } {
  let rest = text;
  let repeat: ReminderRepeat | null = null;
  let time: string | undefined;
  const cut = (m: RegExpExecArray) => (rest = rest.slice(0, m.index) + " ".repeat(m[0].length) + rest.slice(m.index + m[0].length));
  const hm = (h: string, m?: string) => fromMin(Number(h) * 60 + Number(m ?? 0));

  const hourly = /(?<![\p{L}\p{N}])(?:каждый\s+час|каждые\s+(\d+)\s*(?:ч|час[аов]*))(?![\p{L}\p{N}])/iu.exec(rest);
  if (hourly) {
    repeat = { kind: "hourly", interval: Number(hourly[1] || 1), until: null };
    cut(hourly);
    const win = /(?<![\p{L}\p{N}])с\s+(\d{1,2})(?::(\d{2}))?\s+до\s+(\d{1,2})(?::(\d{2}))?(?![\p{L}\p{N}])/iu.exec(rest);
    if (win) {
      time = hm(win[1], win[2]);
      repeat.until = hm(win[3], win[4]);
      cut(win);
    }
    const weekdays = /(?<![\p{L}\p{N}])по\s+будням(?![\p{L}\p{N}])/iu.exec(rest);
    if (weekdays) {
      repeat.days = [1, 2, 3, 4, 5];
      cut(weekdays);
    }
  }
  const yearly = /(?<![\p{L}\p{N}])(?:каждый\s+год|ежегодно)(?![\p{L}\p{N}])/iu.exec(rest);
  if (!repeat && yearly) {
    repeat = { kind: "yearly", interval: 1 };
    cut(yearly);
  }
  return { rest, repeat, time };
}
