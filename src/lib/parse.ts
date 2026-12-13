import type { Draft, Priority, Recurrence } from "./types";
import { addDays, isoDow, today, ymd, MONTHS_GEN, humanDate, humanDuration } from "./date";
import { describe } from "./recurrence";

/**
 * Умный ввод. Понимает внутри обычной фразы:
 *   завтра · послезавтра · в пятницу · 15 ноября · 15.11 · через 3 дня
 *   15:30 · в 15 · в 7 вечера · утром / днём / вечером
 *   30м · 1ч · 1.5ч · 1ч30м
 *   !1 !2 !3 (или ! !! !!!) · #тег · @проект
 *   каждый день · по будням · каждую среду · каждую неделю · каждый месяц · каждые 3 дня
 */

export interface Token {
  start: number;
  end: number;
  kind: "date" | "time" | "duration" | "priority" | "tag" | "place" | "repeat";
  label: string;
}

const DOW: [RegExp, number][] = [
  [/^(понедельник|пн)$/, 1],
  [/^(вторник|вт)$/, 2],
  [/^(сред[ауы]|ср)$/, 3],
  [/^(четверг|чт)$/, 4],
  [/^(пятниц[ауы]|пт)$/, 5],
  [/^(суббот[ауы]|сб)$/, 6],
  [/^(воскресенье|вс)$/, 7],
];
const DOW_SRC = "понедельник|вторник|сред[ауы]|четверг|пятниц[ауы]|суббот[ауы]|воскресенье|пн|вт|ср|чт|пт|сб|вс";
const dowOf = (w: string) => DOW.find(([re]) => re.test(w.toLowerCase()))?.[1] ?? 0;

// Граница слова для кириллицы: \b в JS с ней не работает.
const B = "(?<![\\p{L}\\p{N}#@!])";
const E = "(?![\\p{L}\\p{N}])";
const re = (src: string) => new RegExp(B + src + E, "iu");

export function parse(input: string): { draft: Draft; tokens: Token[] } {
  const tokens: Token[] = [];
  const draft: Draft = { title: "" };
  // Найденные фрагменты заменяем пробелами той же длины: позиции остаются верными.
  let rest = input;

  const take = (rx: RegExp, kind: Token["kind"], fn: (m: RegExpExecArray) => string | null) => {
    const m = rx.exec(rest);
    if (!m) return false;
    const label = fn(m);
    if (label === null) return false;
    tokens.push({ start: m.index, end: m.index + m[0].length, kind, label });
    rest = rest.slice(0, m.index) + " ".repeat(m[0].length) + rest.slice(m.index + m[0].length);
    return true;
  };

  // — повторы (раньше дат: «каждую среду» содержит день недели)
  const setRep = (r: Recurrence) => {
    draft.recurrence = r;
    return describe(r);
  };
  take(re("(каждый день|ежедневно)"), "repeat", () => setRep({ kind: "daily", interval: 1 })) ||
    take(re("по будням"), "repeat", () => setRep({ kind: "weekdays", interval: 1 })) ||
    take(re("(каждую неделю|еженедельно)"), "repeat", () => setRep({ kind: "weekly", interval: 1 })) ||
    take(re("(каждый месяц|ежемесячно)"), "repeat", () => setRep({ kind: "monthly", interval: 1 })) ||
    take(re(`(?:каждый|каждую|каждое|по)\\s+(${DOW_SRC})(?:ам|ям)?`), "repeat", (m) => {
      const d = dowOf(m[1]);
      if (!d) return null;
      if (draft.date === undefined) draft.date = nextDow(d, true);
      return setRep({ kind: "weekly", interval: 1, days: [d] });
    }) ||
    take(re("каждые\\s+(\\d+)\\s+(дн[яей]+|недел[иь]|месяц[аев]*)"), "repeat", (m) => {
      const n = Number(m[1]);
      const kind = m[2].startsWith("дн") ? "daily" : m[2].startsWith("нед") ? "weekly" : "monthly";
      return setRep({ kind, interval: n });
    });

  // — даты
  const setDate = (d: string) => {
    draft.date = d;
    return humanDate(d);
  };
  take(re("послезавтра"), "date", () => setDate(addDays(today(), 2))) ||
    take(re("завтра"), "date", () => setDate(addDays(today(), 1))) ||
    take(re("сегодня"), "date", () => setDate(today())) ||
    take(re("через\\s+(\\d+)?\\s*(день|дн[яей]+|недел[юиь])"), "date", (m) => {
      const n = Number(m[1] || 1);
      return setDate(addDays(today(), m[2].startsWith("нед") ? n * 7 : n));
    }) ||
    take(re(`(\\d{1,2})\\s+(${MONTHS_GEN.join("|")})(?:\\s+(\\d{4}))?`), "date", (m) => {
      const month = MONTHS_GEN.indexOf(m[2].toLowerCase());
      return setDate(resolveDayMonth(Number(m[1]), month, m[3] ? Number(m[3]) : undefined));
    }) ||
    take(re("(\\d{1,2})\\.(\\d{1,2})(?:\\.(\\d{2,4}))?"), "date", (m) => {
      const d = Number(m[1]);
      const mo = Number(m[2]);
      if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
      let y = m[3] ? Number(m[3]) : undefined;
      if (y !== undefined && y < 100) y += 2000;
      return setDate(resolveDayMonth(d, mo - 1, y));
    }) ||
    take(re(`(?:(?:в|во|на)\\s+)?(${DOW_SRC})`), "date", (m) => {
      const d = dowOf(m[1]);
      return d ? setDate(nextDow(d, false)) : null;
    });

  // — время
  const setTime = (h: number, min: number) => {
    if (h > 23 || min > 59) return null;
    draft.time = `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    return draft.time;
  };
  take(re("(?:в\\s+)?(\\d{1,2}):(\\d{2})"), "time", (m) => setTime(Number(m[1]), Number(m[2]))) ||
    take(re("в\\s+(\\d{1,2})(?:\\s+(утра|дня|вечера|ночи))?"), "time", (m) => {
      let h = Number(m[1]);
      const part = m[2]?.toLowerCase();
      if ((part === "дня" || part === "вечера") && h < 12) h += 12;
      if (part === "ночи" && h === 12) h = 0;
      return setTime(h, 0);
    }) ||
    take(re("утром"), "time", () => setTime(9, 0)) ||
    take(re("днём|днем"), "time", () => setTime(14, 0)) ||
    take(re("вечером"), "time", () => setTime(19, 0));

  // — длительность
  take(re("(\\d+)\\s*ч(?:ас[аов]*)?\\s*(\\d+)\\s*м(?:ин(?:ут[аы]?)?)?"), "duration", (m) => {
    draft.duration = Number(m[1]) * 60 + Number(m[2]);
    return humanDuration(draft.duration);
  }) ||
    take(re("(\\d+(?:[.,]\\d+)?)\\s*ч(?:ас[аов]*)?"), "duration", (m) => {
      draft.duration = Math.round(Number(m[1].replace(",", ".")) * 60);
      return humanDuration(draft.duration);
    }) ||
    take(re("(\\d+)(?:м|\\s*мин(?:ут[аы]?)?)"), "duration", (m) => {
      draft.duration = Number(m[1]);
      return draft.duration > 0 ? humanDuration(draft.duration) : null;
    });

  // — приоритет
  take(/(?<!\S)!([123])(?!\S)/u, "priority", (m) => {
    draft.priority = Number(m[1]) as Priority;
    return `Приоритет ${m[1]}`;
  }) ||
    take(/(?<!\S)(!{1,3})(?!\S)/u, "priority", (m) => {
      draft.priority = (4 - m[1].length) as Priority;
      return `Приоритет ${draft.priority}`;
    });

  // — теги (сколько угодно)
  while (
    take(/(?<!\S)#([\p{L}\p{N}_-]+)/u, "tag", (m) => {
      (draft.tagNames ??= []).push(m[1].toLowerCase());
      return `#${m[1].toLowerCase()}`;
    })
  );

  // — проект или сфера
  take(/(?<!\S)@([\p{L}\p{N}_-]+)/u, "place", (m) => {
    draft.place = m[1];
    return m[1];
  });

  // Время без даты — это сегодня (или завтра, если время уже прошло).
  if (draft.time && draft.date === undefined) {
    const now = new Date();
    const [h, mi] = draft.time.split(":").map(Number);
    draft.date = h * 60 + mi < now.getHours() * 60 + now.getMinutes() ? addDays(today(), 1) : today();
  }
  if (draft.recurrence && draft.date === undefined) draft.date = today();

  draft.title = rest.replace(/\s+/g, " ").trim();
  tokens.sort((a, b) => a.start - b.start);
  return { draft, tokens };
}

function nextDow(dow: number, allowToday: boolean) {
  const t = today();
  let diff = dow - isoDow(t);
  if (diff < 0 || (diff === 0 && !allowToday)) diff += 7;
  return addDays(t, diff);
}

function resolveDayMonth(day: number, month: number, year?: number) {
  const now = new Date();
  if (year !== undefined) return ymd(new Date(year, month, day));
  const d = new Date(now.getFullYear(), month, day);
  // Дата уже прошла — значит, речь о следующем годе.
  if (ymd(d) < today()) d.setFullYear(d.getFullYear() + 1);
  return ymd(d);
}
