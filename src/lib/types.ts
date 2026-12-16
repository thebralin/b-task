export type ID = string;

export interface Area {
  id: ID;
  name: string;
  color: string; // ключ из AREA_COLORS
  shape: "circle" | "square" | "triangle" | "diamond";
  sort: number;
}

export interface Project {
  id: ID;
  areaId: ID;
  name: string;
  sort: number;
}

export interface Tag {
  id: ID;
  name: string;
}

export interface Subtask {
  id: ID;
  title: string;
  done: boolean;
}

export interface Recurrence {
  kind: "daily" | "weekdays" | "weekly" | "monthly";
  interval: number; // каждые N дней / недель / месяцев
  days?: number[]; // для weekly: 1 = пн … 7 = вс
}

export type Priority = 0 | 1 | 2 | 3; // 1 — самый высокий

export interface Task {
  id: ID;
  title: string;
  notes: string;
  areaId: ID | null;
  projectId: ID | null;
  tags: ID[];
  date: string | null; // YYYY-MM-DD
  time: string | null; // HH:MM
  duration: number | null; // минуты
  priority: Priority;
  done: boolean;
  doneAt: string | null; // ISO
  subtasks: Subtask[];
  recurrence: Recurrence | null;
  remind: number | null; // за сколько минут напомнить
  remindedAt: string | null; // «дата время», для которых напоминание уже показано
  sort: number;
  createdAt: string;
}

/** Правило повтора напоминания. У задач свой, попроще: Recurrence. */
export interface ReminderRepeat {
  kind: "daily" | "weekdays" | "weekly" | "monthly" | "yearly" | "hourly";
  interval: number; // каждые N дней / недель / месяцев / лет / часов
  days?: number[]; // weekly и hourly: 1 = пн … 7 = вс; пусто у hourly — каждый день
  until?: string | null; // hourly: последнее время в дне, HH:MM
}

/** Напоминание живёт отдельно от задач: «выпить витамины», «оплатить аренду 5-го». */
export interface Reminder {
  id: ID;
  title: string;
  notes: string;
  date: string; // первая дата, YYYY-MM-DD
  time: string; // HH:MM (у hourly — время первого срабатывания в дне)
  repeat: ReminderRepeat | null;
  active: boolean; // выключенное и отработавшее разовое — false
  areaId: ID | null;
  nextAt: string | null; // ближайшее срабатывание, «YYYY-MM-DD HH:MM» по местному времени
  snoozeAt: string | null; // отложено до, тот же формат
  lastAt: string | null; // когда сработало в последний раз
  createdAt: string;
}

/**
 * Черновик: мысль о деле без срока — «разобрать гардероб», «подготовить подарки».
 * Не попадает ни в «Сегодня», ни во «Входящие», ни в календарь, пока не станет задачей.
 */
export interface Idea {
  id: ID;
  title: string;
  notes: string;
  areaId: ID | null;
  sort: number;
  createdAt: string;
}

export interface FocusSession {
  id: ID;
  taskId: ID;
  date: string;
  start: string; // ISO
  seconds: number;
}

export interface DayLog {
  id: string; // дата YYYY-MM-DD
  plannedAt: string | null;
  closedAt: string | null;
  note: string;
}

export interface Settings {
  theme: "light" | "dark" | "system"; // режим
  themeId: string; // оформление из src/themes
  name: string;
  hotkey: string;
  dayStart: number; // час начала дня
  dayEnd: number;
  focusMinutes: number;
  defaultRemind: number | null;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  themeId: "clear",
  name: "",
  hotkey: "Ctrl+Shift+Space",
  dayStart: 9,
  dayEnd: 21,
  focusMinutes: 25,
  defaultRemind: 10,
};

export const AREA_COLORS: Record<string, { label: string; hex: string }> = {
  red: { label: "Алый", hex: "#EB1C2D" },
  saffron: { label: "Шафран", hex: "#E89005" },
  sea: { label: "Морской", hex: "#14808F" },
  plum: { label: "Слива", hex: "#8F3F97" },
  moss: { label: "Мох", hex: "#5E8C31" },
  ink: { label: "Графит", hex: "#5B5257" },
};

export type View =
  | { kind: "today" }
  | { kind: "inbox" }
  | { kind: "upcoming" }
  | { kind: "calendar" }
  | { kind: "reminders" }
  | { kind: "ideas" }
  | { kind: "area"; id: ID }
  | { kind: "project"; id: ID }
  | { kind: "tag"; id: ID }
  | { kind: "done" };

export type CalMode = "day" | "week" | "month";

/** То, что умный ввод понял из строки. */
export interface Draft {
  title: string;
  date?: string | null;
  time?: string | null;
  duration?: number | null;
  priority?: Priority;
  tagNames?: string[];
  place?: string; // @проект или @сфера как набрано
  areaId?: ID | null;
  projectId?: ID | null;
  recurrence?: Recurrence | null;
}
