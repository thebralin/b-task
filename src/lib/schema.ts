/**
 * Схема базы. Общая для приложения (db.ts) и MCP-сервера (mcp/server.ts),
 * поэтому без импортов. Новое поле: допиши его в types.ts и сюда —
 * недостающая колонка создастся сама при следующем запуске.
 */
export type ColType = "text" | "int" | "real" | "bool" | "json";

export const SCHEMA = {
  areas: { name: "text", color: "text", shape: "text", sort: "real" },
  projects: { areaId: "text", name: "text", sort: "real" },
  tags: { name: "text" },
  tasks: {
    title: "text",
    notes: "text",
    areaId: "text",
    projectId: "text",
    tags: "json",
    date: "text",
    time: "text",
    duration: "int",
    priority: "int",
    done: "bool",
    doneAt: "text",
    subtasks: "json",
    recurrence: "json",
    remind: "int",
    remindedAt: "text",
    sort: "real",
    createdAt: "text",
  },
  reminders: {
    title: "text",
    notes: "text",
    date: "text",
    time: "text",
    repeat: "json",
    active: "bool",
    areaId: "text",
    nextAt: "text",
    snoozeAt: "text",
    lastAt: "text",
    createdAt: "text",
  },
  ideas: { title: "text", notes: "text", areaId: "text", sort: "real", createdAt: "text" },
  sessions: { taskId: "text", date: "text", start: "text", seconds: "int" },
  daylogs: { plannedAt: "text", closedAt: "text", note: "text" },
  settings: { value: "json" },
} as const satisfies Record<string, Record<string, ColType>>;

export type Table = keyof typeof SCHEMA;

/**
 * Журнал внешних правок: MCP-сервер пишет сюда, какие строки он поменял,
 * а открытое приложение раз в пару секунд подтягивает именно их.
 */
export const EXT_CHANGES_DDL = `CREATE TABLE IF NOT EXISTS "ext_changes" (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, rowId TEXT NOT NULL, at TEXT NOT NULL, note TEXT)`;

export const SQL_TYPE: Record<ColType, string> = { text: "TEXT", int: "INTEGER", real: "REAL", bool: "INTEGER", json: "TEXT" };

export const encode = (type: ColType, v: unknown) => {
  if (v === undefined || v === null) return null;
  if (type === "json") return JSON.stringify(v);
  if (type === "bool") return v ? 1 : 0;
  return v;
};

export const decode = (type: ColType, v: unknown) => {
  if (v === null || v === undefined) return null;
  if (type === "json") {
    try {
      return JSON.parse(String(v));
    } catch {
      return null;
    }
  }
  if (type === "bool") return !!v;
  return v;
};
