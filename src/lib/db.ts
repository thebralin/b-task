/**
 * Хранилище. В Tauri — SQLite (файл btasks.db в папке данных приложения),
 * в браузере — localStorage. Стор держит всё в памяти и вызывает put/del на каждое изменение.
 *
 * Чтобы добавить новое поле: допиши его в types.ts и в SCHEMA ниже —
 * недостающая колонка создастся сама при следующем запуске.
 */
import { isTauri } from "./platform";

type ColType = "text" | "int" | "real" | "bool" | "json";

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
  sessions: { taskId: "text", date: "text", start: "text", seconds: "int" },
  daylogs: { plannedAt: "text", closedAt: "text", note: "text" },
  settings: { value: "json" },
} as const satisfies Record<string, Record<string, ColType>>;

export type Table = keyof typeof SCHEMA;
export type Row = { id: string } & Record<string, unknown>;
export type Snapshot = Record<Table, Row[]>;

export interface Repo {
  load(): Promise<Snapshot>;
  put(table: Table, row: Row): void;
  del(table: Table, id: string): void;
  replaceAll(snap: Snapshot): Promise<void>;
}

const TABLES = Object.keys(SCHEMA) as Table[];
const emptySnapshot = () => Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Snapshot;
const SQL_TYPE: Record<ColType, string> = { text: "TEXT", int: "INTEGER", real: "REAL", bool: "INTEGER", json: "TEXT" };

const encode = (type: ColType, v: unknown) => {
  if (v === undefined || v === null) return null;
  if (type === "json") return JSON.stringify(v);
  if (type === "bool") return v ? 1 : 0;
  return v;
};
const decode = (type: ColType, v: unknown) => {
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

async function sqliteRepo(): Promise<Repo> {
  const { default: Database } = await import("@tauri-apps/plugin-sql");
  const db = await Database.load("sqlite:btasks.db");

  for (const t of TABLES) {
    const cols = SCHEMA[t] as Record<string, ColType>;
    const defs = Object.entries(cols).map(([c, type]) => `"${c}" ${SQL_TYPE[type]}`);
    await db.execute(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, ${defs.join(", ")})`);
    const existing = (await db.select<{ name: string }[]>(`PRAGMA table_info("${t}")`)).map((r) => r.name);
    for (const [c, type] of Object.entries(cols)) {
      if (!existing.includes(c)) await db.execute(`ALTER TABLE "${t}" ADD COLUMN "${c}" ${SQL_TYPE[type]}`);
    }
  }

  // Записи идут строго по очереди, чтобы порядок изменений сохранялся.
  let queue: Promise<unknown> = Promise.resolve();
  const run = (sql: string, params: unknown[] = []) => {
    queue = queue.then(() => db.execute(sql, params)).catch((e) => console.error("[db]", sql, e));
    return queue;
  };
  const insert = (t: Table, row: Row) => {
    const cols = SCHEMA[t] as Record<string, ColType>;
    const names = Object.keys(cols);
    const sql = `INSERT OR REPLACE INTO "${t}" (id, ${names.map((n) => `"${n}"`).join(", ")}) VALUES (${["$1", ...names.map((_, i) => `$${i + 2}`)].join(", ")})`;
    return run(sql, [row.id, ...names.map((n) => encode(cols[n], row[n]))]);
  };

  return {
    async load() {
      const snap = emptySnapshot();
      for (const t of TABLES) {
        const cols = SCHEMA[t] as Record<string, ColType>;
        const rows = await db.select<Record<string, unknown>[]>(`SELECT * FROM "${t}"`);
        snap[t] = rows.map((r) => {
          const out: Row = { id: String(r.id) };
          for (const [c, type] of Object.entries(cols)) out[c] = decode(type, r[c]);
          return out;
        });
      }
      return snap;
    },
    put: (t, row) => void insert(t, row),
    del: (t, id) => void run(`DELETE FROM "${t}" WHERE id = $1`, [id]),
    async replaceAll(snap) {
      for (const t of TABLES) {
        run(`DELETE FROM "${t}"`);
        for (const row of snap[t] ?? []) insert(t, row);
      }
      await queue;
    },
  };
}

function browserRepo(): Repo {
  const KEY = "btasks.v1";
  let snap = emptySnapshot();
  let timer: number | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(snap));
      } catch {
        /* хранилище недоступно — работаем в памяти */
      }
    }, 150);
  };
  return {
    async load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (raw) snap = { ...emptySnapshot(), ...JSON.parse(raw) };
      } catch {
        /* пусто */
      }
      return structuredClone(snap);
    },
    put(t, row) {
      const i = snap[t].findIndex((r) => r.id === row.id);
      if (i >= 0) snap[t][i] = row;
      else snap[t].push(row);
      save();
    },
    del(t, id) {
      snap[t] = snap[t].filter((r) => r.id !== id);
      save();
    },
    async replaceAll(next) {
      snap = { ...emptySnapshot(), ...structuredClone(next) };
      save();
    },
  };
}

export const openRepo = (): Promise<Repo> => (isTauri ? sqliteRepo() : Promise.resolve(browserRepo()));
