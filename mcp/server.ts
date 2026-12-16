/**
 * BTasks MCP-сервер: даёт ИИ-ассистенту (Claude Desktop, Claude Code и т. п.) доступ к задачам,
 * календарю и напоминаниям — ровно в тех пределах, что заданы в BTasks → Настройки → Доступ для ИИ.
 *
 * Работает с тем же файлом SQLite, что и приложение. Приложение может быть закрыто;
 * если оно открыто, то подхватит правки ИИ через таблицу ext_changes за пару секунд.
 *
 * Транспорт — stdio (JSON-RPC 2.0, по сообщению на строку). Зависимостей нет: нужен Node 22.5+.
 * Сборка: npm run mcp:build → dist-mcp/btasks-mcp.mjs. Путь к базе можно задать в BTASKS_DB.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { decode, encode, EXT_CHANGES_DDL, SCHEMA, SQL_TYPE, type ColType, type Table } from "../src/lib/schema";
import { accessOf, DEFAULT_MCP, ideaVisible, type Access, type McpSettings } from "../src/lib/mcp";
import { describeRepeat, nowStamp, scheduleNext, stampDate, stampTime, occurrencesOn } from "../src/lib/reminders";
import { describe as describeRecurrence, nextDate } from "../src/lib/recurrence";
import { addDays, fromMin, isoDow, nowMin, toMin, today, uid } from "../src/lib/date";
import type { Area, Idea, Priority, Project, Recurrence, Reminder, ReminderRepeat, Task } from "../src/lib/types";

const VERSION = "0.3.0";

// ——— база ———

function dbPath() {
  if (process.env.BTASKS_DB) return process.env.BTASKS_DB;
  const id = "kz.btasks.app";
  if (process.platform === "win32") return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), id, "btasks.db");
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", id, "btasks.db");
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), id, "btasks.db");
}

type Sql = {
  exec(sql: string): void;
  prepare(sql: string): { all(...p: unknown[]): Record<string, unknown>[]; get(...p: unknown[]): Record<string, unknown> | undefined; run(...p: unknown[]): unknown };
};
let db: Sql | null = null;

async function open(): Promise<Sql> {
  if (db) return db;
  const path = dbPath();
  if (!existsSync(path)) throw new UserError(`Не нашёл базу BTasks: ${path}. Запусти приложение хотя бы раз или укажи путь в переменной BTASKS_DB.`);
  // node:sqlite в некоторых версиях Node печатает ExperimentalWarning — в stdio-сервере это лишний шум.
  process.removeAllListeners("warning");
  const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(path) as unknown as Sql;
  d.exec("PRAGMA busy_timeout = 4000");
  for (const t of Object.keys(SCHEMA) as Table[]) {
    const cols = SCHEMA[t] as Record<string, ColType>;
    d.exec(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, ${Object.entries(cols).map(([c, ty]) => `"${c}" ${SQL_TYPE[ty]}`).join(", ")})`);
    const have = d.prepare(`PRAGMA table_info("${t}")`).all().map((r) => String(r.name));
    for (const [c, ty] of Object.entries(cols)) if (!have.includes(c)) d.exec(`ALTER TABLE "${t}" ADD COLUMN "${c}" ${SQL_TYPE[ty]}`);
  }
  d.exec(EXT_CHANGES_DDL);
  db = d;
  return d;
}

function rows<T>(t: Table): T[] {
  const cols = SCHEMA[t] as Record<string, ColType>;
  return db!.prepare(`SELECT * FROM "${t}"`).all().map((r) => {
    const out: Record<string, unknown> = { id: String(r.id) };
    for (const [c, ty] of Object.entries(cols)) out[c] = decode(ty, r[c]);
    return out as T;
  });
}

/** Запись + отметка в журнале, чтобы открытое приложение подтянуло строку и показало, что сделал ИИ. */
function save(t: Table, row: { id: string } & Record<string, unknown>, note: string) {
  const cols = SCHEMA[t] as Record<string, ColType>;
  const names = Object.keys(cols);
  db!.exec("BEGIN IMMEDIATE");
  try {
    db!.prepare(`INSERT OR REPLACE INTO "${t}" (id, ${names.map((n) => `"${n}"`).join(", ")}) VALUES (${["?", ...names.map(() => "?")].join(", ")})`).run(row.id, ...names.map((n) => encode(cols[n], row[n]) as never));
    db!.prepare(`INSERT INTO "ext_changes" (tbl, rowId, at, note) VALUES (?, ?, ?, ?)`).run(t, row.id, new Date().toISOString(), note);
    db!.prepare(`DELETE FROM "ext_changes" WHERE at < ?`).run(new Date(Date.now() - 2 * 86400000).toISOString());
    db!.exec("COMMIT");
  } catch (e) {
    db!.exec("ROLLBACK");
    throw e;
  }
}

/**
 * Удаление строки. Сам ИИ ничего не удаляет — это только «переезд»:
 * черновик, ставший задачей, исчезает из черновиков.
 */
function drop(t: Table, id: string) {
  db!.exec("BEGIN IMMEDIATE");
  try {
    db!.prepare(`DELETE FROM "${t}" WHERE id = ?`).run(id);
    db!.prepare(`INSERT INTO "ext_changes" (tbl, rowId, at, note) VALUES (?, ?, ?, NULL)`).run(t, id, new Date().toISOString());
    db!.exec("COMMIT");
  } catch (e) {
    db!.exec("ROLLBACK");
    throw e;
  }
}

function settingsRow(id: string): unknown {
  const r = db!.prepare(`SELECT value FROM "settings" WHERE id = ?`).get(id);
  return r ? decode("json", r.value) : undefined;
}

// ——— доступ ———

class UserError extends Error {}

interface Ctx {
  mcp: McpSettings;
  areas: Area[];
  projects: Project[];
  tags: { id: string; name: string }[];
  tasks: Task[];
  reminders: Reminder[];
  ideas: Idea[];
  dayStart: number;
  dayEnd: number;
  access(areaId: string | null): Access;
}

async function ctx(): Promise<Ctx> {
  await open();
  const mcp = { ...DEFAULT_MCP, ...((settingsRow("mcp") as Partial<McpSettings>) ?? {}) };
  if (!mcp.enabled) throw new UserError("Доступ ИИ к BTasks выключен. Включить: BTasks → Настройки → Доступ для ИИ.");
  return {
    mcp,
    areas: rows<Area>("areas").sort((a, b) => a.sort - b.sort),
    projects: rows<Project>("projects"),
    tags: rows<{ id: string; name: string }>("tags"),
    tasks: rows<Task>("tasks").map((t) => ({ ...t, tags: t.tags ?? [], subtasks: t.subtasks ?? [], notes: t.notes ?? "", priority: (t.priority ?? 0) as Priority })),
    reminders: rows<Reminder>("reminders"),
    ideas: rows<Idea>("ideas").map((x) => ({ ...x, notes: x.notes ?? "" })),
    dayStart: Number(settingsRow("dayStart") ?? 9),
    dayEnd: Number(settingsRow("dayEnd") ?? 21),
    access: (areaId) => accessOf(mcp, areaId),
  };
}

const visible = (c: Ctx, t: { areaId: string | null }) => c.access(t.areaId) === "full";
const areaName = (c: Ctx, id: string | null) => (id ? c.areas.find((a) => a.id === id)?.name ?? null : null);
const busyLabel = (c: Ctx, areaId: string | null) => (c.mcp.busyLabel === "area" ? areaName(c, areaId) ?? "Без сферы" : "Занято");

function needWrite(c: Ctx) {
  if (!c.mcp.write) throw new UserError("В настройках BTasks ИИ разрешено только читать.");
}

/** Сфера по id или названию (без учёта регистра, можно начало названия). Только с полным доступом. */
function findArea(c: Ctx, q: string | undefined | null): Area | null {
  if (!q) return null;
  const s = q.toLowerCase().trim();
  const a = c.areas.find((x) => x.id === q) ?? c.areas.find((x) => x.name.toLowerCase() === s) ?? c.areas.find((x) => x.name.toLowerCase().startsWith(s));
  if (!a || c.access(a.id) !== "full") throw new UserError(`Сфера «${q}» недоступна. Доступные: ${fullAreas(c).map((x) => x.name).join(", ") || "нет"}.`);
  return a;
}
function findProject(c: Ctx, q: string | undefined | null, areaId: string | null): Project | null {
  if (!q) return null;
  const s = q.toLowerCase().trim();
  const pool = c.projects.filter((p) => c.access(p.areaId) === "full" && (!areaId || p.areaId === areaId));
  const p = pool.find((x) => x.id === q) ?? pool.find((x) => x.name.toLowerCase() === s) ?? pool.find((x) => x.name.toLowerCase().includes(s));
  if (!p) throw new UserError(`Проект «${q}» не найден среди доступных: ${pool.map((x) => x.name).join(", ") || "нет"}.`);
  return p;
}
const fullAreas = (c: Ctx) => c.areas.filter((a) => c.access(a.id) === "full");

function findTask(c: Ctx, id: string): Task {
  const t = c.tasks.find((x) => x.id === id);
  if (!t || !visible(c, t)) throw new UserError(`Задача ${id} не найдена или недоступна.`);
  return t;
}

// ——— представление ———

function taskOut(c: Ctx, t: Task) {
  return {
    id: t.id,
    title: t.title,
    area: areaName(c, t.areaId),
    project: t.projectId ? c.projects.find((p) => p.id === t.projectId)?.name ?? null : null,
    date: t.date,
    time: t.time,
    duration: t.duration,
    priority: t.priority || null,
    done: t.done,
    repeat: t.recurrence ? describeRecurrence(t.recurrence) : null,
    tags: t.tags.map((id) => c.tags.find((x) => x.id === id)?.name).filter(Boolean),
    ...(c.mcp.notes ? { notes: t.notes || undefined, subtasks: t.subtasks.length ? t.subtasks.map((s) => ({ title: s.title, done: s.done })) : undefined } : {}),
  };
}

function reminderOut(c: Ctx, r: Reminder) {
  return { id: r.id, title: r.title, area: areaName(c, r.areaId), next: r.snoozeAt ?? r.nextAt, repeat: describeRepeat(r.repeat), active: r.active, ...(c.mcp.notes && r.notes ? { notes: r.notes } : {}) };
}

/** Задачи со временем на день, включая будущие повторы (в базе хранится только ближайший экземпляр). */
function timedOn(c: Ctx, date: string): Task[] {
  const out: Task[] = [];
  for (const t of c.tasks) {
    if (!t.time || !t.date || t.done) continue;
    if (t.date === date) out.push(t);
    else if (t.recurrence && t.date < date) {
      let d = t.date;
      for (let i = 0; i < 400 && d < date; i++) d = nextDate(d, t.recurrence);
      if (d === date) out.push({ ...t, date });
    }
  }
  return out;
}

interface Slot {
  start: string;
  end: string;
  kind: "task" | "busy" | "reminder";
  title: string;
  id?: string;
  area?: string | null;
  repeat?: boolean;
}

function daySchedule(c: Ctx, date: string) {
  const items: Slot[] = [];
  for (const t of timedOn(c, date)) {
    const acc = c.access(t.areaId);
    if (acc === "hidden") continue;
    const end = fromMin(Math.min(24 * 60 - 1, toMin(t.time!) + (t.duration ?? 30)));
    if (acc === "full") items.push({ start: t.time!, end, kind: "task", title: t.title, id: t.id, area: areaName(c, t.areaId), repeat: t.date !== date || undefined });
    else items.push({ start: t.time!, end, kind: "busy", title: busyLabel(c, t.areaId) });
  }
  for (const r of c.reminders) {
    if (!r.active || c.access(r.areaId) !== "full") continue;
    for (const at of occurrencesOn(r, date)) items.push({ start: stampTime(at), end: stampTime(at), kind: "reminder", title: r.title, id: r.id });
  }
  items.sort((a, b) => a.start.localeCompare(b.start));
  const untimed = c.tasks.filter((t) => t.date === date && !t.time && !t.done && visible(c, t)).map((t) => ({ id: t.id, title: t.title, area: areaName(c, t.areaId) }));
  return { date, weekday: ["пн", "вт", "ср", "чт", "пт", "сб", "вс"][isoDow(date) - 1], items, untimed, free: freeWindows(c, date, items) };
}

function freeWindows(c: Ctx, date: string, items: Slot[], minLen = 15) {
  let from = c.dayStart * 60;
  if (date === today()) from = Math.max(from, Math.ceil(nowMin() / 15) * 15);
  const end = c.dayEnd * 60;
  const busy = items.filter((i) => i.kind !== "reminder").map((i) => [toMin(i.start), Math.max(toMin(i.end), toMin(i.start) + 1)] as const).sort((a, b) => a[0] - b[0]);
  const out: { start: string; end: string; minutes: number }[] = [];
  let cur = from;
  for (const [a, b] of busy) {
    if (a > cur && Math.min(a, end) - cur >= minLen) out.push({ start: fromMin(cur), end: fromMin(Math.min(a, end)), minutes: Math.min(a, end) - cur });
    cur = Math.max(cur, b);
    if (cur >= end) break;
  }
  if (end - cur >= minLen) out.push({ start: fromMin(cur), end: fromMin(end), minutes: end - cur });
  return out;
}

/** Пересечения с уже занятым временем — чтобы ИИ видел, что ставит поверх чего-то. */
function clashes(c: Ctx, date: string, time: string, duration: number, skipId?: string) {
  const a = toMin(time);
  const b = a + duration;
  return daySchedule(c, date)
    .items.filter((i) => i.kind !== "reminder" && (!skipId || i.id !== skipId))
    .filter((i) => toMin(i.start) < b && Math.max(toMin(i.end), toMin(i.start) + 1) > a)
    .map((i) => `${i.start}–${i.end} ${i.kind === "busy" ? `занято (${i.title})` : `«${i.title}»`}`);
}

// ——— проверки аргументов ———

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function date(v: unknown, name: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const s = String(v);
  if (s === "today" || s === "сегодня") return today();
  if (s === "tomorrow" || s === "завтра") return addDays(today(), 1);
  if (!DATE.test(s)) throw new UserError(`${name}: нужна дата ГГГГ-ММ-ДД, получено «${s}».`);
  return s;
}
function time(v: unknown, name: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const s = String(v).padStart(5, "0");
  if (!TIME.test(s)) throw new UserError(`${name}: нужно время ЧЧ:ММ, получено «${v}».`);
  return s;
}
const str = (v: unknown) => (v === undefined || v === null ? undefined : String(v));
const num = (v: unknown, name: string, min: number, max: number) => {
  if (v === undefined || v === null) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new UserError(`${name}: число от ${min} до ${max}.`);
  return Math.round(n);
};

// ——— инструменты ———

type Args = Record<string, unknown>;
interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly?: boolean;
  run(a: Args): Promise<unknown>;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const S = (description: string) => ({ type: "string", description });
const N = (description: string) => ({ type: "number", description });

const REPEAT_SCHEMA = {
  type: "object",
  description: "Повтор. Без него — один раз.",
  properties: {
    kind: { type: "string", enum: ["daily", "weekdays", "weekly", "monthly", "yearly", "hourly"] },
    interval: N("Каждые N единиц (по умолчанию 1)"),
    days: { type: "array", items: { type: "number" }, description: "Для weekly и hourly: дни недели, 1 = пн … 7 = вс" },
    until: S("Для hourly: последнее время в дне, ЧЧ:ММ"),
  },
  required: ["kind"],
};

const tools: Tool[] = [
  {
    name: "overview",
    title: "Сводка BTasks",
    description: "Начни с этого. Сегодняшняя дата и часовой пояс, рабочие часы, доступные сферы и проекты, права на запись, что горит сегодня. Сферы с режимом «занятость» видны только как занятое время в расписании.",
    inputSchema: obj({}),
    readOnly: true,
    async run() {
      const c = await ctx();
      const t0 = today();
      const live = c.tasks.filter((t) => !t.done && visible(c, t));
      return {
        today: t0,
        weekday: ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"][isoDow(t0) - 1],
        now: stampTime(nowStamp()),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        workday: `${String(c.dayStart).padStart(2, "0")}:00–${String(c.dayEnd).padStart(2, "0")}:00`,
        can_write: c.mcp.write,
        areas: fullAreas(c).map((a) => ({ id: a.id, name: a.name, projects: c.projects.filter((p) => p.areaId === a.id).map((p) => ({ id: p.id, name: p.name })) })),
        inbox_visible: c.access(null) === "full",
        busy_only: c.mcp.busyLabel === "area" ? c.areas.filter((a) => c.access(a.id) === "busy").map((a) => a.name) : c.areas.some((a) => c.access(a.id) === "busy") ? ["(названия скрыты)"] : [],
        today_tasks: live.filter((t) => t.date === t0).length,
        ideas: c.ideas.filter((x) => ideaVisible(c.mcp, x.areaId)).length,
        overdue: live.filter((t) => t.date && t.date < t0).length,
        tips: "Даты — ГГГГ-ММ-ДД, время — ЧЧ:ММ, длительность — минуты. Перед тем как ставить задачу на время, смотри get_schedule или find_free_slots: там видно и занятое время скрытых от тебя сфер.",
      };
    },
  },
  {
    name: "list_tasks",
    title: "Список задач",
    description: "Задачи из доступных сфер с фильтрами. По умолчанию — незакрытые. Сортировка: дата, время, приоритет.",
    inputSchema: obj({
      area: S("Сфера: название или id"),
      project: S("Проект: название или id"),
      status: { type: "string", enum: ["open", "done", "all"], description: "По умолчанию open" },
      from: S("С даты, ГГГГ-ММ-ДД"),
      to: S("По дату включительно, ГГГГ-ММ-ДД"),
      no_date: { type: "boolean", description: "Только задачи без даты" },
      overdue: { type: "boolean", description: "Только просроченные" },
      search: S("Поиск по названию и заметке"),
      limit: N("Сколько вернуть, по умолчанию 100"),
    }),
    readOnly: true,
    async run(a) {
      const c = await ctx();
      const area = findArea(c, str(a.area));
      const project = findProject(c, str(a.project), area?.id ?? null);
      const from = date(a.from, "from");
      const to = date(a.to, "to");
      const status = str(a.status) ?? "open";
      const q = str(a.search)?.toLowerCase();
      const t0 = today();
      const list = c.tasks
        .filter((t) => visible(c, t))
        .filter((t) => (status === "all" ? true : status === "done" ? t.done : !t.done))
        .filter((t) => !area || t.areaId === area.id)
        .filter((t) => !project || t.projectId === project.id)
        .filter((t) => !from || (t.date && t.date >= from))
        .filter((t) => !to || (t.date && t.date <= to))
        .filter((t) => !a.no_date || !t.date)
        .filter((t) => !a.overdue || (!t.done && t.date && t.date < t0))
        .filter((t) => !q || t.title.toLowerCase().includes(q) || (c.mcp.notes && t.notes.toLowerCase().includes(q)))
        .sort((x, y) => (x.date ?? "9").localeCompare(y.date ?? "9") || (x.time ?? "99").localeCompare(y.time ?? "99") || (x.priority || 4) - (y.priority || 4));
      const limit = num(a.limit, "limit", 1, 500) ?? 100;
      return { total: list.length, tasks: list.slice(0, limit).map((t) => taskOut(c, t)) };
    },
  },
  {
    name: "get_task",
    title: "Задача целиком",
    description: "Одна задача со всеми полями.",
    inputSchema: obj({ id: S("id задачи") }, ["id"]),
    readOnly: true,
    async run(a) {
      const c = await ctx();
      return taskOut(c, findTask(c, String(a.id)));
    },
  },
  {
    name: "get_schedule",
    title: "Расписание",
    description:
      "Расписание по дням: задачи со временем из доступных сфер (с названиями), занятое время остальных сфер (без названий, kind=busy), напоминания, задачи на день без времени и свободные окна в рабочих часах. Повторяющиеся задачи разворачиваются на будущие дни.",
    inputSchema: obj({ from: S("Первый день, ГГГГ-ММ-ДД. По умолчанию сегодня"), days: N("Сколько дней, 1–31. По умолчанию 7") }),
    readOnly: true,
    async run(a) {
      const c = await ctx();
      const from = date(a.from, "from") ?? today();
      const days = num(a.days, "days", 1, 31) ?? 7;
      return { workday: `${c.dayStart}:00–${c.dayEnd}:00`, days: Array.from({ length: days }, (_, i) => daySchedule(c, addDays(from, i))) };
    },
  },
  {
    name: "find_free_slots",
    title: "Свободные окна",
    description: "Окна нужной длины в рабочих часах, не пересекающиеся ни с чем занятым (в том числе со скрытыми от тебя делами в режиме «занятость»).",
    inputSchema: obj({ duration: N("Длительность в минутах"), from: S("С даты, по умолчанию сегодня"), days: N("Сколько дней смотреть, по умолчанию 7"), weekdays_only: { type: "boolean", description: "Только пн–пт" } }, ["duration"]),
    readOnly: true,
    async run(a) {
      const c = await ctx();
      const len = num(a.duration, "duration", 5, 24 * 60)!;
      const from = date(a.from, "from") ?? today();
      const days = num(a.days, "days", 1, 31) ?? 7;
      const out: { date: string; start: string; end: string }[] = [];
      for (let i = 0; i < days; i++) {
        const d = addDays(from, i);
        if (a.weekdays_only && isoDow(d) > 5) continue;
        for (const w of daySchedule(c, d).free) if (w.minutes >= len) out.push({ date: d, start: w.start, end: w.end });
      }
      return { duration: len, slots: out };
    },
  },
  {
    name: "create_task",
    title: "Новая задача",
    description: "Создаёт задачу в сфере с полным доступом (без сферы — во «Входящих», если они доступны). Если время пересекается с занятым, задача всё равно создаётся, а в ответе будет warning — сообщи пользователю.",
    inputSchema: obj(
      {
        title: S("Название"),
        area: S("Сфера: название или id"),
        project: S("Проект: название или id"),
        date: S("ГГГГ-ММ-ДД"),
        time: S("ЧЧ:ММ"),
        duration: N("Минуты"),
        priority: { type: "number", enum: [0, 1, 2, 3], description: "1 — высокий, 3 — низкий, 0 — без приоритета" },
        notes: S("Заметка"),
        subtasks: { type: "array", items: { type: "string" }, description: "Шаги" },
        tags: { type: "array", items: { type: "string" }, description: "Теги без #" },
      },
      ["title"],
    ),
    async run(a) {
      const c = await ctx();
      needWrite(c);
      const title = str(a.title)?.trim();
      if (!title) throw new UserError("Нужно название.");
      const project = findProject(c, str(a.project), null);
      const area = project ? c.areas.find((x) => x.id === project.areaId)! : findArea(c, str(a.area));
      if (!area && c.access(null) !== "full") throw new UserError(`Укажи сферу: ${fullAreas(c).map((x) => x.name).join(", ")}. «Входящие» для ИИ закрыты.`);
      const d = date(a.date, "date") ?? null;
      const tm = time(a.time, "time") ?? null;
      if (tm && !d) throw new UserError("Время без даты не ставится: укажи date.");
      const duration = num(a.duration, "duration", 5, 24 * 60) ?? null;
      const tags = ((a.tags as string[] | undefined) ?? []).map((n) => ensureTag(c, n));
      const t: Task = {
        id: uid(),
        title,
        notes: str(a.notes) ?? "",
        areaId: area?.id ?? null,
        projectId: project?.id ?? null,
        tags,
        date: d,
        time: tm,
        duration,
        priority: (num(a.priority, "priority", 0, 3) ?? 0) as Priority,
        done: false,
        doneAt: null,
        subtasks: ((a.subtasks as string[] | undefined) ?? []).map((s) => ({ id: uid(), title: String(s), done: false })),
        recurrence: null,
        remind: tm ? defaultRemind() : null,
        remindedAt: null,
        sort: Date.now(),
        createdAt: new Date().toISOString(),
      };
      const warn = d && tm ? clashes(c, d, tm, duration ?? 30) : [];
      save("tasks", t as never, `добавлена задача «${title}»`);
      return { created: taskOut(c, t), ...(warn.length ? { warning: `Пересекается с: ${warn.join("; ")}` } : {}) };
    },
  },
  {
    name: "update_task",
    title: "Изменить задачу",
    description: "Меняет поля задачи. Передавай только то, что меняешь; null очищает поле. Перенести в другую сферу можно только в доступную.",
    inputSchema: obj(
      {
        id: S("id задачи"),
        title: S("Название"),
        notes: S("Заметка целиком"),
        area: S("Сфера"),
        project: { type: ["string", "null"], description: "Проект; null — убрать из проекта" },
        date: { type: ["string", "null"], description: "ГГГГ-ММ-ДД или null" },
        time: { type: ["string", "null"], description: "ЧЧ:ММ или null" },
        duration: { type: ["number", "null"] },
        priority: { type: "number", enum: [0, 1, 2, 3] },
        add_subtasks: { type: "array", items: { type: "string" } },
      },
      ["id"],
    ),
    async run(a) {
      const c = await ctx();
      needWrite(c);
      const t = { ...findTask(c, String(a.id)) };
      const changed: string[] = [];
      if (a.title !== undefined) (t.title = String(a.title).trim() || t.title), changed.push("название");
      if (a.notes !== undefined) (t.notes = str(a.notes) ?? ""), changed.push("заметка");
      if (a.area !== undefined) {
        const area = findArea(c, str(a.area));
        t.areaId = area?.id ?? null;
        if (t.projectId && c.projects.find((p) => p.id === t.projectId)?.areaId !== t.areaId) t.projectId = null;
        changed.push("сфера");
      }
      if (a.project !== undefined) {
        const p = a.project === null ? null : findProject(c, str(a.project), null);
        t.projectId = p?.id ?? null;
        if (p) t.areaId = p.areaId;
        changed.push("проект");
      }
      const d = date(a.date, "date");
      if (d !== undefined) (t.date = d), changed.push("дата");
      const tm = time(a.time, "time");
      if (tm !== undefined) (t.time = tm), changed.push("время");
      if (t.time && !t.date) throw new UserError("Время без даты не ставится: укажи date.");
      if (!t.date) t.time = null;
      if (a.duration !== undefined) (t.duration = a.duration === null ? null : num(a.duration, "duration", 5, 24 * 60)!), changed.push("длительность");
      if (a.priority !== undefined) (t.priority = num(a.priority, "priority", 0, 3) as Priority), changed.push("приоритет");
      if (Array.isArray(a.add_subtasks)) (t.subtasks = [...t.subtasks, ...a.add_subtasks.map((s) => ({ id: uid(), title: String(s), done: false }))]), changed.push("подзадачи");
      if (d !== undefined || tm !== undefined) t.remindedAt = null;
      if (!changed.length) throw new UserError("Нечего менять.");
      const warn = t.date && t.time && (d !== undefined || tm !== undefined || a.duration !== undefined) ? clashes(c, t.date, t.time, t.duration ?? 30, t.id) : [];
      save("tasks", t as never, `изменена задача «${t.title}» (${changed.join(", ")})`);
      return { updated: taskOut(c, t), ...(warn.length ? { warning: `Пересекается с: ${warn.join("; ")}` } : {}) };
    },
  },
  {
    name: "complete_task",
    title: "Закрыть или вернуть задачу",
    description: "Отмечает задачу сделанной (done=true, по умолчанию) или возвращает в работу. У повторяющейся задачи сразу появится следующий повтор.",
    inputSchema: obj({ id: S("id задачи"), done: { type: "boolean" } }, ["id"]),
    async run(a) {
      const c = await ctx();
      needWrite(c);
      const t = findTask(c, String(a.id));
      const done = a.done !== false;
      if (t.done === done) return { unchanged: true, task: taskOut(c, t) };
      if (!done) {
        save("tasks", { ...t, done: false, doneAt: null } as never, `возвращена в работу «${t.title}»`);
        return { reopened: t.id };
      }
      let spawned: Task | null = null;
      if (t.recurrence) {
        let next = nextDate(t.date ?? today(), t.recurrence as Recurrence);
        for (let i = 0; next < today() && i < 1000; i++) next = nextDate(next, t.recurrence as Recurrence);
        spawned = { ...t, id: uid(), done: false, doneAt: null, remindedAt: null, date: next, subtasks: t.subtasks.map((s) => ({ ...s, done: false })), sort: Date.now(), createdAt: new Date().toISOString() };
      }
      save("tasks", { ...t, done: true, doneAt: new Date().toISOString(), recurrence: spawned ? null : t.recurrence } as never, `закрыта задача «${t.title}»`);
      if (spawned) save("tasks", spawned as never, `следующий повтор «${t.title}» на ${spawned.date}`);
      return { done: t.id, ...(spawned ? { next: taskOut(c, spawned) } : {}) };
    },
  },
  {
    name: "list_reminders",
    title: "Напоминания",
    description: "Напоминания из доступных сфер: когда сработают и как повторяются.",
    inputSchema: obj({ include_inactive: { type: "boolean", description: "Показать выключенные и отработавшие" } }),
    readOnly: true,
    async run(a) {
      const c = await ctx();
      const list = c.reminders.filter((r) => c.access(r.areaId) === "full" && (a.include_inactive || r.active)).sort((x, y) => (x.nextAt ?? "9").localeCompare(y.nextAt ?? "9"));
      return { reminders: list.map((r) => reminderOut(c, r)) };
    },
  },
  {
    name: "create_reminder",
    title: "Новое напоминание",
    description: "Создаёт напоминание: разовое или с повтором. Срабатывает уведомлением Windows, пока BTasks запущен.",
    inputSchema: obj({ title: S("Текст"), date: S("Дата первого срабатывания, ГГГГ-ММ-ДД. По умолчанию сегодня"), time: S("ЧЧ:ММ"), repeat: REPEAT_SCHEMA, area: S("Сфера"), notes: S("Подробности") }, ["title", "time"]),
    async run(a) {
      const c = await ctx();
      needWrite(c);
      const title = str(a.title)?.trim();
      if (!title) throw new UserError("Нужен текст напоминания.");
      const area = findArea(c, str(a.area));
      if (!area && c.access(null) !== "full") throw new UserError(`Укажи сферу: ${fullAreas(c).map((x) => x.name).join(", ")}.`);
      const rep = a.repeat as ReminderRepeat | undefined;
      if (rep && !["daily", "weekdays", "weekly", "monthly", "yearly", "hourly"].includes(rep.kind)) throw new UserError("repeat.kind: daily, weekdays, weekly, monthly, yearly или hourly.");
      const r: Reminder = {
        id: uid(),
        title,
        notes: str(a.notes) ?? "",
        date: date(a.date, "date") ?? today(),
        time: time(a.time, "time")!,
        repeat: rep ? { kind: rep.kind, interval: Math.max(1, Number(rep.interval) || 1), days: rep.days, until: rep.until ? time(rep.until, "until") : undefined } : null,
        active: true,
        areaId: area?.id ?? null,
        nextAt: null,
        snoozeAt: null,
        lastAt: null,
        createdAt: new Date().toISOString(),
      };
      r.nextAt = scheduleNext(r);
      if (!r.nextAt) throw new UserError("Это время уже прошло, а повтора нет.");
      save("reminders", r as never, `добавлено напоминание «${title}» на ${stampDate(r.nextAt)} ${stampTime(r.nextAt)}`);
      return { created: reminderOut(c, r) };
    },
  },
  {
    name: "list_ideas",
    title: "Черновики",
    description: "Черновики — дела без срока, «когда будет время»: разобрать гардероб, собрать плейлисты. Их нет в расписании. Хорошо подходят, чтобы предложить пользователю, чем занять свободное окно.",
    inputSchema: obj({ area: S("Сфера: название или id"), search: S("Поиск по тексту") }),
    readOnly: true,
    async run(a) {
      const c = await ctx();
      const area = findArea(c, str(a.area));
      const q = str(a.search)?.toLowerCase();
      const list = c.ideas
        .filter((x) => ideaVisible(c.mcp, x.areaId))
        .filter((x) => !area || x.areaId === area.id)
        .filter((x) => !q || x.title.toLowerCase().includes(q) || (c.mcp.notes && x.notes.toLowerCase().includes(q)))
        .sort((x, y) => y.sort - x.sort);
      return { total: list.length, ideas: list.map((x) => ideaOut(c, x)) };
    },
  },
  {
    name: "create_idea",
    title: "Новый черновик",
    description: "Записывает дело без срока в «Черновики». Используй, когда пользователь говорит «когда-нибудь», «как будет время», «не срочно» — или когда мысль ещё не готова стать задачей с датой.",
    inputSchema: obj({ title: S("Что сделать"), area: S("Сфера: название или id"), notes: S("Подробности, шаги, ссылки") }, ["title"]),
    async run(a) {
      const c = await ctx();
      needWrite(c);
      const title = str(a.title)?.trim();
      if (!title) throw new UserError("Нужен текст черновика.");
      const area = findArea(c, str(a.area));
      if (!ideaVisible(c.mcp, area?.id ?? null)) throw new UserError(`Черновики без сферы для ИИ закрыты. Укажи сферу: ${fullAreas(c).map((x) => x.name).join(", ") || "нет доступных"}.`);
      const idea: Idea = { id: uid(), title, notes: str(a.notes) ?? "", areaId: area?.id ?? null, sort: Date.now(), createdAt: new Date().toISOString() };
      save("ideas", idea as never, `черновик «${title}»`);
      return { created: ideaOut(c, idea) };
    },
  },
  {
    name: "idea_to_task",
    title: "Черновик → задача",
    description: "Превращает черновик в обычную задачу (черновик исчезает). Можно сразу дать дату и время; без даты задача ляжет в сферу или во «Входящие». Перед временем проверь get_schedule.",
    inputSchema: obj({ id: S("id черновика"), date: S("ГГГГ-ММ-ДД"), time: S("ЧЧ:ММ"), duration: N("Минуты") }, ["id"]),
    async run(a) {
      const c = await ctx();
      needWrite(c);
      const idea = c.ideas.find((x) => x.id === String(a.id));
      if (!idea || !ideaVisible(c.mcp, idea.areaId)) throw new UserError(`Черновик ${String(a.id)} не найден или недоступен.`);
      if (!idea.areaId && c.access(null) !== "full") throw new UserError("Черновик без сферы, а «Входящие» для ИИ закрыты: попроси пользователя выбрать сферу или переведи его сам в приложении.");
      const d = date(a.date, "date") ?? null;
      const tm = time(a.time, "time") ?? null;
      if (tm && !d) throw new UserError("Время без даты не ставится: укажи date.");
      const duration = num(a.duration, "duration", 5, 24 * 60) ?? null;
      const t: Task = {
        id: uid(),
        title: idea.title,
        notes: idea.notes,
        areaId: idea.areaId,
        projectId: null,
        tags: [],
        date: d,
        time: tm,
        duration,
        priority: 0,
        done: false,
        doneAt: null,
        subtasks: [],
        recurrence: null,
        remind: tm ? defaultRemind() : null,
        remindedAt: null,
        sort: Date.now(),
        createdAt: new Date().toISOString(),
      };
      const warn = d && tm ? clashes(c, d, tm, duration ?? 30) : [];
      save("tasks", t as never, `черновик «${idea.title}» стал задачей${d ? ` на ${d}${tm ? ` ${tm}` : ""}` : ""}`);
      drop("ideas", idea.id);
      return { task: taskOut(c, t), ...(warn.length ? { warning: `Пересекается с: ${warn.join("; ")}` } : {}) };
    },
  },
];

function ideaOut(c: Ctx, x: Idea) {
  return { id: x.id, title: x.title, area: areaName(c, x.areaId), since: x.createdAt.slice(0, 10), ...(c.mcp.notes && x.notes ? { notes: x.notes } : {}) };
}

/** Как в приложении: настройка «Напоминать» для задач со временем; null — не напоминать. */
function defaultRemind(): number | null {
  const v = settingsRow("defaultRemind");
  return v === undefined ? 10 : (v as number | null);
}

function ensureTag(c: Ctx, raw: string) {
  const name = raw.replace(/^#/, "").toLowerCase().trim();
  const found = c.tags.find((x) => x.name.toLowerCase() === name);
  if (found) return found.id;
  const tag = { id: uid(), name };
  save("tags", tag, `новый тег #${name}`);
  c.tags.push(tag);
  return tag.id;
}

// ——— протокол ———

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS =
  "BTasks — личный таск-трекер пользователя. Видишь только то, что он открыл в настройках: часть сфер целиком, часть — только как занятое время (kind=busy, без названий). Не пытайся выяснить, что скрыто за занятым временем. Начни с overview. Перед тем как ставить задачи на время, проверь get_schedule или find_free_slots и не ставь поверх занятого без явной просьбы. Дела без срока («когда-нибудь», «как будет время») записывай в черновики (create_idea), а не задачами без даты. Интерфейс и данные на русском — отвечай по-русски.";

type Msg = { jsonrpc: "2.0"; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const send = (m: unknown) => process.stdout.write(JSON.stringify(m) + "\n");
const reply = (id: Msg["id"], result: unknown) => send({ jsonrpc: "2.0", id, result });
const fail = (id: Msg["id"], code: number, message: string) => send({ jsonrpc: "2.0", id, error: { code, message } });

async function handle(m: Msg) {
  const isRequest = m.id !== undefined && m.id !== null;
  switch (m.method) {
    case "initialize": {
      const want = String(m.params?.protocolVersion ?? "");
      return reply(m.id, {
        protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "btasks", title: "BTasks", version: VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return reply(m.id, {});
    case "tools/list":
      return reply(m.id, {
        tools: tools.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: false, idempotentHint: !!t.readOnly, openWorldHint: false },
        })),
      });
    case "tools/call": {
      const tool = tools.find((t) => t.name === m.params?.name);
      if (!tool) return fail(m.id, -32602, `Нет инструмента ${String(m.params?.name)}`);
      try {
        const data = await tool.run((m.params?.arguments as Args) ?? {});
        return reply(m.id, { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
      } catch (e) {
        const text = e instanceof UserError ? e.message : `Ошибка BTasks: ${(e as Error).message}`;
        if (!(e instanceof UserError)) console.error("[btasks-mcp]", e);
        return reply(m.id, { content: [{ type: "text", text }], isError: true });
      }
    }
    case "resources/list":
      return reply(m.id, { resources: [] });
    case "prompts/list":
      return reply(m.id, { prompts: [] });
    default:
      if (isRequest) fail(m.id, -32601, `Метод не поддерживается: ${m.method}`);
  }
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let m: Msg;
  try {
    m = JSON.parse(line);
  } catch {
    return fail(null, -32700, "Не JSON");
  }
  void handle(m).catch((e) => {
    console.error("[btasks-mcp]", e);
    if (m.id !== undefined) fail(m.id, -32603, String(e));
  });
});
rl.on("close", () => process.exit(0));
console.error(`[btasks-mcp] ${VERSION}, база: ${dbPath()}`);
