/**
 * Хранилище. В Tauri — SQLite (файл btasks.db в папке данных приложения),
 * в браузере — localStorage. Стор держит всё в памяти и вызывает put/del на каждое изменение.
 *
 * Схема таблиц — в schema.ts (её же использует MCP-сервер).
 */
import { isTauri } from "./platform";
import { decode, encode, EXT_CHANGES_DDL, SCHEMA, SQL_TYPE, type ColType, type Table } from "./schema";

export { SCHEMA, type Table };
export type Row = { id: string } & Record<string, unknown>;
export type Snapshot = Record<Table, Row[]>;

/** Строка, которую поменял кто-то снаружи (MCP-сервер). row = null — строку удалили. */
export interface ExternalChange {
  table: Table;
  id: string;
  row: Row | null;
  note: string | null;
}

export interface Repo {
  load(): Promise<Snapshot>;
  put(table: Table, row: Row): void;
  del(table: Table, id: string): void;
  replaceAll(snap: Snapshot): Promise<void>;
  /** Следит за внешними правками. Возвращает функцию отписки. */
  watchExternal(cb: (changes: ExternalChange[]) => void): () => void;
  /** Проверить журнал внешних правок прямо сейчас, не дожидаясь таймера (после синхронизации). */
  poke(): void;
}

const TABLES = Object.keys(SCHEMA) as Table[];
const emptySnapshot = () => Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Snapshot;

async function sqliteRepo(): Promise<Repo> {
  const { default: Database } = await import("@tauri-apps/plugin-sql");
  const db = await Database.load("sqlite:btasks.db");
  // MCP-сервер работает с тем же файлом из другого процесса: ждём блокировку, а не падаем.
  await db.execute("PRAGMA busy_timeout = 4000").catch(() => {});

  for (const t of TABLES) {
    const cols = SCHEMA[t] as Record<string, ColType>;
    const defs = Object.entries(cols).map(([c, type]) => `"${c}" ${SQL_TYPE[type]}`);
    await db.execute(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, ${defs.join(", ")})`);
    const existing = (await db.select<{ name: string }[]>(`PRAGMA table_info("${t}")`)).map((r) => r.name);
    for (const [c, type] of Object.entries(cols)) {
      if (!existing.includes(c)) await db.execute(`ALTER TABLE "${t}" ADD COLUMN "${c}" ${SQL_TYPE[type]}`);
    }
  }
  await db.execute(EXT_CHANGES_DDL);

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
  const decodeRow = (t: Table, r: Record<string, unknown>): Row => {
    const cols = SCHEMA[t] as Record<string, ColType>;
    const out: Row = { id: String(r.id) };
    for (const [c, type] of Object.entries(cols)) out[c] = decode(type, r[c]);
    return out;
  };

  let lastSeq = 0;
  let pokeTick: (() => Promise<void>) | null = null;
  const maxSeq = async () => (await db.select<{ m: number | null }[]>(`SELECT MAX(seq) AS m FROM "ext_changes"`))[0]?.m ?? 0;

  return {
    async load() {
      const snap = emptySnapshot();
      for (const t of TABLES) {
        const rows = await db.select<Record<string, unknown>[]>(`SELECT * FROM "${t}"`);
        snap[t] = rows.map((r) => decodeRow(t, r));
      }
      // Всё, что было в журнале до загрузки, уже в снимке.
      lastSeq = await maxSeq();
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
    poke: () => void pokeTick?.(),
    watchExternal(cb) {
      let busy = false;
      const tick = async () => {
        if (busy) return;
        busy = true;
        try {
          const log = await db.select<{ seq: number; tbl: string; rowId: string; note: string | null }[]>(`SELECT seq, tbl, rowId, note FROM "ext_changes" WHERE seq > $1 ORDER BY seq`, [lastSeq]);
          if (!log.length) return;
          lastSeq = log[log.length - 1].seq;
          // Свои несохранённые записи сначала дописываем, чтобы прочитать уже итог.
          await queue;
          const seen = new Map<string, ExternalChange>();
          for (const e of log) {
            if (!TABLES.includes(e.tbl as Table)) continue;
            const t = e.tbl as Table;
            const rows = await db.select<Record<string, unknown>[]>(`SELECT * FROM "${t}" WHERE id = $1`, [e.rowId]);
            seen.set(`${t}:${e.rowId}`, { table: t, id: e.rowId, row: rows[0] ? decodeRow(t, rows[0]) : null, note: e.note });
          }
          if (seen.size) cb([...seen.values()]);
        } catch (e) {
          console.warn("[db] external", e);
        } finally {
          busy = false;
        }
      };
      pokeTick = tick;
      const timer = window.setInterval(tick, 2500);
      return () => clearInterval(timer);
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
    // В браузере MCP-сервера нет: внешних правок не бывает.
    watchExternal: () => () => {},
    poke: () => {},
  };
}

export const openRepo = (): Promise<Repo> => (isTauri ? sqliteRepo() : Promise.resolve(browserRepo()));
