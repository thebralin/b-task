const pad = (n: number) => String(n).padStart(2, "0");

export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => ymd(new Date());
export const fromYmd = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (s: string, n: number) => {
  const d = fromYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
export const addMonths = (s: string, n: number) => {
  const d = fromYmd(s);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return ymd(d);
};
/** 1 = понедельник … 7 = воскресенье */
export const isoDow = (s: string) => fromYmd(s).getDay() || 7;
export const weekStart = (s: string) => addDays(s, 1 - isoDow(s));
export const diffDays = (a: string, b: string) =>
  Math.round((fromYmd(a).getTime() - fromYmd(b).getTime()) / 86400000);

export const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
export const fromMin = (m: number) => {
  const c = Math.max(0, Math.min(24 * 60 - 1, Math.round(m)));
  return `${pad(Math.floor(c / 60))}:${pad(c % 60)}`;
};
export const nowMin = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

export const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
export const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
export const DOW_SHORT = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
export const DOW_FULL = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];

export const dowShort = (s: string) => DOW_SHORT[isoDow(s) - 1];
export const dowFull = (s: string) => DOW_FULL[isoDow(s) - 1];
export const dayMonth = (s: string) => {
  const d = fromYmd(s);
  return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
};

/** «Сегодня», «Завтра», «пт, 14 ноября» */
export const humanDate = (s: string) => {
  const diff = diffDays(s, today());
  if (diff === 0) return "Сегодня";
  if (diff === 1) return "Завтра";
  if (diff === -1) return "Вчера";
  if (diff === 2) return "Послезавтра";
  const base = `${dowShort(s)}, ${dayMonth(s)}`;
  return fromYmd(s).getFullYear() === new Date().getFullYear() ? base : `${base} ${fromYmd(s).getFullYear()}`;
};

export const humanDuration = (min: number) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h && m) return `${h} ч ${m} мин`;
  if (h) return `${h} ч`;
  return `${m} мин`;
};

export const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
};

/** Русское склонение: plural(3, "задача", "задачи", "задач") */
export const plural = (n: number, one: string, few: string, many: string) => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
};

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
