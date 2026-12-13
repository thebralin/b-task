import type { Recurrence } from "./types";
import { addDays, addMonths, isoDow, DOW_SHORT } from "./date";

/** Следующая дата повтора строго после `from`. */
export function nextDate(from: string, r: Recurrence): string {
  const n = Math.max(1, r.interval || 1);
  switch (r.kind) {
    case "daily":
      return addDays(from, n);
    case "weekdays": {
      let d = addDays(from, 1);
      while (isoDow(d) > 5) d = addDays(d, 1);
      return d;
    }
    case "weekly": {
      const days = r.days?.length ? [...r.days].sort() : [isoDow(from)];
      const dow = isoDow(from);
      const later = days.find((x) => x > dow);
      if (later) return addDays(from, later - dow);
      // следующая подходящая неделя, первый выбранный день
      return addDays(from, 7 * n - dow + days[0]);
    }
    case "monthly":
      return addMonths(from, n);
  }
}

export function describe(r: Recurrence | null): string {
  if (!r) return "Не повторять";
  const n = r.interval || 1;
  switch (r.kind) {
    case "daily":
      return n === 1 ? "Каждый день" : `Каждые ${n} дн.`;
    case "weekdays":
      return "По будням";
    case "weekly": {
      const days = r.days?.length ? r.days.map((d) => DOW_SHORT[d - 1]).join(", ") : "";
      const base = n === 1 ? "Каждую неделю" : `Каждые ${n} нед.`;
      return days ? `${base}: ${days}` : base;
    }
    case "monthly":
      return n === 1 ? "Каждый месяц" : `Каждые ${n} мес.`;
  }
}
