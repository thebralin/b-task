//! Хранилище синхронизации поверх обычной базы SQLite приложения.
//!
//! Приложение ничего не знает о синхронизации: оно пишет в свои таблицы как обычно.
//! Модуль хранит рядом снимок каждой строки (`sync_meta`) и раз в пару секунд сравнивает
//! таблицы со снимком — так находятся свои правки, от кого бы они ни пришли (окно, MCP-сервер, импорт).
//!
//! Каждое поле строки — отдельный регистр «последняя запись побеждает» с меткой HLC (`clk`)
//! и меткой версии, которую эта правка заменила (`base`). По `base` видно, знал ли автор правки
//! о версии другого устройства: если нет — правки параллельные, и проигравшее значение
//! сохраняется в `sync_conflicts`, чтобы человек мог его вернуть.
//! Удаление — служебное поле `_del`. Удалённая строка оживает, если после удаления её правили.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection};
use sqlx::{Connection, Row};

use super::clock::Hlc;
use super::TableSpec;

pub const DEL: &str = "_del";
pub type Obj = Map<String, Value>;
pub type Clocks = BTreeMap<String, String>;
pub type Res<T> = Result<T, String>;

fn e<E: std::fmt::Display>(x: E) -> String {
    x.to_string()
}

/// Состояние строки: значения полей и метки их версий.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct RowState {
    pub vals: Obj,
    pub clk: Clocks,
    #[serde(default)]
    pub base: Clocks,
}

impl RowState {
    pub fn deleted(&self) -> bool {
        self.vals.get(DEL).and_then(Value::as_bool).unwrap_or(false)
    }
}

/// Строка в пути между устройствами.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WireRow {
    pub t: String,
    pub id: String,
    #[serde(flatten)]
    pub st: RowState,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub id: i64,
    pub table: String,
    pub row_id: String,
    pub field: String,
    pub title: String,
    pub kept: Value,
    pub lost: Value,
    pub peer: String,
    pub at: String,
}

#[derive(Clone, Debug)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub key: Vec<u8>,
    pub cursor: i64,
    pub last_sync: Option<String>,
    pub addr: Option<String>,
    pub hold: bool,
}

#[derive(Default, Debug)]
pub struct Applied {
    pub rows: Vec<(String, String)>,
    pub conflicts: usize,
}

/// Равенство значений, где 5 и 5.0 — одно и то же (SQLite сам приводит числа к типу колонки).
pub fn same(a: Option<&Value>, b: Option<&Value>) -> bool {
    let a = a.unwrap_or(&Value::Null);
    let b = b.unwrap_or(&Value::Null);
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        _ => a == b,
    }
}

/// «Слабая» версия: пустое значение, с которым строка просто создалась. Проигрывает любой настоящей правке,
/// иначе создание одной и той же строки на двух устройствах (например, запись дня) стирало бы данные.
fn weak(base: &str, v: &Value) -> bool {
    base.is_empty() && (v.is_null() || v.as_str() == Some(""))
}

pub fn now_iso() -> String {
    // Без внешних зависимостей: UTC в формате RFC 3339 с точностью до секунды.
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    // Алгоритм Говарда Хиннанта: дни от эпохи → дата.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

fn q(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

pub struct Store {
    conn: SqliteConnection,
    tables: Vec<TableSpec>,
    pub me: String,
    pub name: String,
    hlc: Hlc,
    seq: i64,
    data_version: i64,
}

impl Store {
    pub async fn open(path: &Path, tables: Vec<TableSpec>) -> Res<Store> {
        let opts = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .busy_timeout(Duration::from_secs(5));
        let mut conn = SqliteConnection::connect_with(&opts).await.map_err(e)?;
        for ddl in [
            r#"CREATE TABLE IF NOT EXISTS "sync_meta" (tbl TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, vals TEXT NOT NULL, clk TEXT NOT NULL, base TEXT NOT NULL, PRIMARY KEY (tbl, id))"#,
            r#"CREATE INDEX IF NOT EXISTS "sync_meta_seq" ON "sync_meta" (seq)"#,
            r#"CREATE TABLE IF NOT EXISTS "sync_state" (k TEXT PRIMARY KEY, v TEXT NOT NULL)"#,
            r#"CREATE TABLE IF NOT EXISTS "sync_peers" (id TEXT PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL, paired_at TEXT NOT NULL, cursor INTEGER NOT NULL DEFAULT 0, last_sync TEXT, addr TEXT, hold INTEGER NOT NULL DEFAULT 0)"#,
            r#"CREATE TABLE IF NOT EXISTS "sync_conflicts" (id INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, row_id TEXT NOT NULL, field TEXT NOT NULL, title TEXT NOT NULL, kept TEXT, lost TEXT, peer TEXT NOT NULL, at TEXT NOT NULL)"#,
            // Журнал для приложения: какие строки поменялись снаружи (тот же, что пишет MCP-сервер).
            r#"CREATE TABLE IF NOT EXISTS "ext_changes" (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, rowId TEXT NOT NULL, at TEXT NOT NULL, note TEXT)"#,
        ] {
            sqlx::query(ddl).execute(&mut conn).await.map_err(e)?;
        }
        let mut s = Store { conn, tables, me: String::new(), name: String::new(), hlc: Hlc::new("", ""), seq: 0, data_version: -1 };
        s.me = match s.state("device").await? {
            Some(id) => id,
            None => {
                let id = super::crypto::random_hex(6);
                s.set_state("device", &id).await?;
                id
            }
        };
        s.name = match s.state("name").await? {
            Some(n) => n,
            None => std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "Устройство".into()),
        };
        s.seq = s.state("seq").await?.and_then(|x| x.parse().ok()).unwrap_or(0);
        let last = s.state("hlc").await?.unwrap_or_default();
        s.hlc = Hlc::new(&s.me, &last);
        Ok(s)
    }

    // ——— служебное состояние ———

    pub async fn state(&mut self, k: &str) -> Res<Option<String>> {
        let r = sqlx::query(r#"SELECT v FROM "sync_state" WHERE k = ?"#).bind(k).fetch_optional(&mut self.conn).await.map_err(e)?;
        Ok(r.map(|r| r.get::<String, _>(0)))
    }

    pub async fn set_state(&mut self, k: &str, v: &str) -> Res<()> {
        sqlx::query(r#"INSERT INTO "sync_state" (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v"#).bind(k).bind(v).execute(&mut self.conn).await.map_err(e)?;
        Ok(())
    }

    async fn save_clock(&mut self) -> Res<()> {
        let seq = self.seq.to_string();
        let hlc = self.hlc.current();
        self.set_state("seq", &seq).await?;
        self.set_state("hlc", &hlc).await
    }

    pub async fn set_name(&mut self, name: &str) -> Res<()> {
        self.name = name.to_string();
        self.set_state("name", name).await
    }

    pub fn seq(&self) -> i64 {
        self.seq
    }

    // ——— чтение таблиц приложения ———

    async fn columns(&mut self, table: &str) -> Res<Vec<String>> {
        let rows = sqlx::query(&format!("PRAGMA table_info({})", q(table))).fetch_all(&mut self.conn).await.map_err(e)?;
        Ok(rows.iter().map(|r| r.get::<String, _>("name")).filter(|n| n != "id").collect())
    }

    /// Все строки таблицы как JSON-объекты. Пустой список, если таблицы ещё нет.
    async fn read_table(&mut self, table: &str) -> Res<(Vec<String>, HashMap<String, Obj>)> {
        let cols = self.columns(table).await?;
        if cols.is_empty() {
            return Ok((cols, HashMap::new()));
        }
        // json_object принимает до 127 аргументов — на 63 колонки; приложению этого с запасом.
        let pairs: Vec<String> = cols.iter().map(|c| format!("'{}', {}", c.replace('\'', "''"), q(c))).collect();
        let sql = format!("SELECT CAST(id AS TEXT), json_object({}) FROM {}", pairs.join(", "), q(table));
        let rows = sqlx::query(&sql).fetch_all(&mut self.conn).await.map_err(e)?;
        let mut out = HashMap::with_capacity(rows.len());
        for r in rows {
            let id: String = r.get(0);
            let json: String = r.get(1);
            if let Ok(Value::Object(o)) = serde_json::from_str(&json) {
                out.insert(id, o);
            }
        }
        Ok((cols, out))
    }

    async fn metas(&mut self, table: &str) -> Res<HashMap<String, RowState>> {
        let rows = sqlx::query(r#"SELECT id, vals, clk, base FROM "sync_meta" WHERE tbl = ?"#).bind(table).fetch_all(&mut self.conn).await.map_err(e)?;
        let mut out = HashMap::with_capacity(rows.len());
        for r in rows {
            out.insert(r.get::<String, _>(0), row_state(&r.get::<String, _>(1), &r.get::<String, _>(2), &r.get::<String, _>(3)));
        }
        Ok(out)
    }

    async fn meta(&mut self, table: &str, id: &str) -> Res<Option<RowState>> {
        let r = sqlx::query(r#"SELECT vals, clk, base FROM "sync_meta" WHERE tbl = ? AND id = ?"#).bind(table).bind(id).fetch_optional(&mut self.conn).await.map_err(e)?;
        Ok(r.map(|r| row_state(&r.get::<String, _>(0), &r.get::<String, _>(1), &r.get::<String, _>(2))))
    }

    async fn put_meta(&mut self, table: &str, id: &str, st: &RowState) -> Res<()> {
        self.seq += 1;
        sqlx::query(r#"INSERT INTO "sync_meta" (tbl, id, seq, vals, clk, base) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(tbl, id) DO UPDATE SET seq = excluded.seq, vals = excluded.vals, clk = excluded.clk, base = excluded.base"#)
            .bind(table)
            .bind(id)
            .bind(self.seq)
            .bind(Value::Object(st.vals.clone()).to_string())
            .bind(serde_json::to_string(&st.clk).unwrap_or_default())
            .bind(serde_json::to_string(&st.base).unwrap_or_default())
            .execute(&mut self.conn)
            .await
            .map_err(e)?;
        Ok(())
    }

    // ——— свои правки ———

    /// Сканирует, только если базу кто-то менял с прошлого раза (PRAGMA data_version — почти бесплатно).
    pub async fn scan_if_changed(&mut self) -> Res<usize> {
        let r = sqlx::query("PRAGMA data_version").fetch_one(&mut self.conn).await.map_err(e)?;
        let v: i64 = r.get(0);
        if v == self.data_version {
            return Ok(0);
        }
        self.data_version = v;
        self.scan().await
    }

    /// Сравнивает таблицы со снимком и записывает найденные правки как свои новые версии.
    /// Возвращает, сколько строк изменилось.
    pub async fn scan(&mut self) -> Res<usize> {
        let mut tick: Option<String> = None;
        let mut changed = 0;
        let specs = self.tables.clone();
        sqlx::query("BEGIN IMMEDIATE").execute(&mut self.conn).await.map_err(e)?;
        let res: Res<()> = async {
            for spec in &specs {
                let (cols, current) = self.read_table(&spec.name).await?;
                if cols.is_empty() {
                    continue;
                }
                let mut metas = self.metas(&spec.name).await?;
                for (id, vals) in &current {
                    let mut st = metas.remove(id).unwrap_or_default();
                    let mut fields: Vec<&str> = cols.iter().map(String::as_str).filter(|c| !st.clk.contains_key(*c) || !same(st.vals.get(*c), vals.get(*c))).collect();
                    if st.deleted() || !st.clk.contains_key(DEL) {
                        fields.push(DEL);
                    }
                    if fields.is_empty() {
                        continue;
                    }
                    let t = tick.get_or_insert_with(|| self.hlc.tick()).clone();
                    for f in &fields {
                        let v = if *f == DEL { Value::Bool(false) } else { vals.get(*f).cloned().unwrap_or(Value::Null) };
                        let prev = st.clk.get(*f).cloned().unwrap_or_default();
                        st.base.insert(f.to_string(), prev);
                        st.clk.insert(f.to_string(), t.clone());
                        st.vals.insert(f.to_string(), v);
                    }
                    self.put_meta(&spec.name, id, &st).await?;
                    self.drop_conflicts(&spec.name, id, &fields).await?;
                    changed += 1;
                }
                // Строки, которых больше нет, — удалены здесь.
                for (id, mut st) in metas {
                    if st.deleted() {
                        continue;
                    }
                    let t = tick.get_or_insert_with(|| self.hlc.tick()).clone();
                    let prev = st.clk.get(DEL).cloned().unwrap_or_default();
                    st.base.insert(DEL.into(), prev);
                    st.clk.insert(DEL.into(), t);
                    st.vals.insert(DEL.into(), Value::Bool(true));
                    self.put_meta(&spec.name, &id, &st).await?;
                    changed += 1;
                }
            }
            if changed > 0 {
                self.save_clock().await?;
            }
            Ok(())
        }
        .await;
        self.finish(res).await?;
        // Свои записи не меняют data_version для этого соединения, так что следующий скан не повторится зря.
        Ok(changed)
    }

    async fn finish(&mut self, res: Res<()>) -> Res<()> {
        match res {
            Ok(()) => {
                sqlx::query("COMMIT").execute(&mut self.conn).await.map_err(e)?;
                Ok(())
            }
            Err(err) => {
                let _ = sqlx::query("ROLLBACK").execute(&mut self.conn).await;
                Err(err)
            }
        }
    }

    // ——— обмен ———

    /// Всё, что изменилось здесь после `since` (номер локальной последовательности), и до какого номера это полный список.
    pub async fn delta(&mut self, since: i64) -> Res<(Vec<WireRow>, i64)> {
        let rows = sqlx::query(r#"SELECT tbl, id, vals, clk, base FROM "sync_meta" WHERE seq > ? ORDER BY seq"#).bind(since).fetch_all(&mut self.conn).await.map_err(e)?;
        let out = rows
            .iter()
            .map(|r| WireRow { t: r.get(0), id: r.get(1), st: row_state(&r.get::<String, _>(2), &r.get::<String, _>(3), &r.get::<String, _>(4)) })
            .collect();
        Ok((out, self.seq))
    }

    /// Применяет строки другого устройства: поле за полем, с поиском параллельных правок.
    pub async fn apply(&mut self, peer_name: &str, rows: Vec<WireRow>) -> Res<Applied> {
        let mut out = Applied::default();
        if rows.is_empty() {
            return Ok(out);
        }
        sqlx::query("BEGIN IMMEDIATE").execute(&mut self.conn).await.map_err(e)?;
        let res: Res<()> = async {
            for w in rows {
                let Some(spec) = self.tables.iter().find(|s| s.name == w.t).cloned() else { continue };
                for c in w.st.clk.values() {
                    self.hlc.observe(c);
                }
                let local = self.meta(&w.t, &w.id).await?.unwrap_or_default();
                let mut merged = local.clone();
                let mut fields: Vec<String> = Vec::new();
                let mut lost: Vec<(String, Value, Value)> = Vec::new();

                for (f, rc) in &w.st.clk {
                    let lc = local.clk.get(f);
                    if lc == Some(rc) {
                        continue;
                    }
                    let rv = w.st.vals.get(f).cloned().unwrap_or(Value::Null);
                    let rb = w.st.base.get(f).cloned().unwrap_or_default();
                    let lv = local.vals.get(f).cloned().unwrap_or(Value::Null);
                    let lb = local.base.get(f).cloned().unwrap_or_default();
                    let remote_wins = match lc {
                        None => true,
                        Some(lc) => {
                            let (rw, lw) = (weak(&rb, &rv), weak(&lb, &lv));
                            if rw != lw {
                                lw
                            } else {
                                rc > lc
                            }
                        }
                    };
                    // Параллельные правки: автор более новой версии не видел более старую.
                    if let Some(lc) = lc {
                        if f != DEL && !spec.quiet.iter().any(|x| x == f) && !same(Some(&lv), Some(&rv)) && !weak(&lb, &lv) && !weak(&rb, &rv) {
                            let (newer_base, older_clk) = if remote_wins { (&rb, lc) } else { (&lb, rc) };
                            if newer_base < older_clk {
                                let (kept, gone) = if remote_wins { (rv.clone(), lv.clone()) } else { (lv.clone(), rv.clone()) };
                                lost.push((f.clone(), kept, gone));
                            }
                        }
                    }
                    if remote_wins {
                        merged.vals.insert(f.clone(), rv);
                        merged.clk.insert(f.clone(), rc.clone());
                        merged.base.insert(f.clone(), rb);
                        fields.push(f.clone());
                    }
                }

                // Удаление против правки: если строку меняли позже, чем удалили, — оставляем её.
                let mut revived = false;
                if merged.deleted() {
                    let del_clk = merged.clk.get(DEL).cloned().unwrap_or_default();
                    if merged.clk.iter().any(|(f, c)| f != DEL && *c > del_clk) {
                        let t = self.hlc.tick();
                        merged.vals.insert(DEL.into(), Value::Bool(false));
                        merged.base.insert(DEL.into(), del_clk);
                        merged.clk.insert(DEL.into(), t);
                        fields.push(DEL.into());
                        revived = true;
                    }
                }

                if !fields.is_empty() {
                    self.put_meta(&w.t, &w.id, &merged).await?;
                    let fs: Vec<&str> = fields.iter().map(String::as_str).collect();
                    self.drop_conflicts(&w.t, &w.id, &fs).await?;
                    self.write_row(&w.t, &w.id, &merged).await?;
                    out.rows.push((w.t.clone(), w.id.clone()));
                }
                // Расхождение записываем и тогда, когда победила своя версия: чужая потерялась бы молча.
                let title = spec.title.iter().find_map(|f| merged.vals.get(f).and_then(Value::as_str)).unwrap_or(&w.id).to_string();
                if revived && local.clk.contains_key(DEL) {
                    lost.push((DEL.into(), Value::Bool(false), Value::Bool(true)));
                }
                for (f, kept, gone) in lost {
                    self.add_conflict(&w.t, &w.id, &f, &title, &kept, &gone, peer_name).await?;
                    out.conflicts += 1;
                }
            }
            self.save_clock().await
        }
        .await;
        self.finish(res).await?;
        Ok(out)
    }

    /// Переносит состояние строки в таблицу приложения и отмечает её в журнале, чтобы открытое окно подтянуло правку.
    async fn write_row(&mut self, table: &str, id: &str, st: &RowState) -> Res<()> {
        if st.deleted() {
            sqlx::query(&format!("DELETE FROM {} WHERE id = ?", q(table))).bind(id).execute(&mut self.conn).await.map_err(e)?;
        } else {
            let cols = self.columns(table).await?;
            // Колонки, которых здесь нет (более новая версия приложения на другом устройстве), остаются только в снимке.
            let cols: Vec<String> = cols.into_iter().filter(|c| st.vals.contains_key(c)).collect();
            let names: Vec<String> = cols.iter().map(|c| q(c)).collect();
            let vals: Vec<String> = cols.iter().map(|c| format!("json_extract(?2, '$.{}')", q(c).replace('\'', "''"))).collect();
            let updates: Vec<String> = cols.iter().map(|c| format!("{0} = excluded.{0}", q(c))).collect();
            let sql = if cols.is_empty() {
                format!("INSERT OR IGNORE INTO {} (id) VALUES (?1)", q(table))
            } else {
                format!("INSERT INTO {} (id, {}) VALUES (?1, {}) ON CONFLICT(id) DO UPDATE SET {}", q(table), names.join(", "), vals.join(", "), updates.join(", "))
            };
            sqlx::query(&sql).bind(id).bind(Value::Object(st.vals.clone()).to_string()).execute(&mut self.conn).await.map_err(e)?;
        }
        sqlx::query(r#"INSERT INTO "ext_changes" (tbl, rowId, at, note) VALUES (?, ?, ?, NULL)"#).bind(table).bind(id).bind(now_iso()).execute(&mut self.conn).await.map_err(e)?;
        Ok(())
    }

    // ——— конфликты ———

    #[allow(clippy::too_many_arguments)]
    async fn add_conflict(&mut self, table: &str, id: &str, field: &str, title: &str, kept: &Value, lost: &Value, peer: &str) -> Res<()> {
        self.drop_conflicts(table, id, &[field]).await?;
        sqlx::query(r#"INSERT INTO "sync_conflicts" (tbl, row_id, field, title, kept, lost, peer, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"#)
            .bind(table)
            .bind(id)
            .bind(field)
            .bind(title)
            .bind(kept.to_string())
            .bind(lost.to_string())
            .bind(peer)
            .bind(now_iso())
            .execute(&mut self.conn)
            .await
            .map_err(e)?;
        Ok(())
    }

    /// Новая версия поля (своя или чужая) снимает старый конфликт по нему.
    async fn drop_conflicts(&mut self, table: &str, id: &str, fields: &[&str]) -> Res<()> {
        for f in fields {
            sqlx::query(r#"DELETE FROM "sync_conflicts" WHERE tbl = ? AND row_id = ? AND field = ?"#).bind(table).bind(id).bind(*f).execute(&mut self.conn).await.map_err(e)?;
        }
        Ok(())
    }

    pub async fn conflicts(&mut self) -> Res<Vec<Conflict>> {
        let rows = sqlx::query(r#"SELECT id, tbl, row_id, field, title, kept, lost, peer, at FROM "sync_conflicts" ORDER BY id DESC"#).fetch_all(&mut self.conn).await.map_err(e)?;
        Ok(rows
            .iter()
            .map(|r| Conflict {
                id: r.get(0),
                table: r.get(1),
                row_id: r.get(2),
                field: r.get(3),
                title: r.get(4),
                kept: serde_json::from_str(&r.get::<String, _>(5)).unwrap_or(Value::Null),
                lost: serde_json::from_str(&r.get::<String, _>(6)).unwrap_or(Value::Null),
                peer: r.get(7),
                at: r.get(8),
            })
            .collect())
    }

    /// Закрывает конфликт. `restore` — вернуть проигравшее значение: оно станет обычной своей правкой
    /// и уйдёт на остальные устройства при следующей синхронизации.
    pub async fn resolve(&mut self, conflict_id: i64, restore: bool) -> Res<()> {
        let Some(c) = self.conflicts().await?.into_iter().find(|c| c.id == conflict_id) else { return Ok(()) };
        if restore {
            if c.field == DEL {
                // Проиграло удаление: удаляем строку сами.
                sqlx::query(&format!("DELETE FROM {} WHERE id = ?", q(&c.table))).bind(&c.row_id).execute(&mut self.conn).await.map_err(e)?;
            } else {
                let sql = format!("UPDATE {} SET {} = json_extract(?, '$') WHERE id = ?", q(&c.table), q(&c.field));
                sqlx::query(&sql).bind(c.lost.to_string()).bind(&c.row_id).execute(&mut self.conn).await.map_err(e)?;
            }
            sqlx::query(r#"INSERT INTO "ext_changes" (tbl, rowId, at, note) VALUES (?, ?, ?, NULL)"#).bind(&c.table).bind(&c.row_id).bind(now_iso()).execute(&mut self.conn).await.map_err(e)?;
            self.scan().await?;
        }
        sqlx::query(r#"DELETE FROM "sync_conflicts" WHERE id = ?"#).bind(conflict_id).execute(&mut self.conn).await.map_err(e)?;
        Ok(())
    }

    /// «Заменить данными другого устройства»: очищает синхронизируемые таблицы и снимки, не оставляя следов удаления.
    pub async fn wipe(&mut self) -> Res<()> {
        let specs = self.tables.clone();
        sqlx::query("BEGIN IMMEDIATE").execute(&mut self.conn).await.map_err(e)?;
        let res: Res<()> = async {
            for s in &specs {
                if !self.columns(&s.name).await?.is_empty() {
                    sqlx::query(&format!("DELETE FROM {}", q(&s.name))).execute(&mut self.conn).await.map_err(e)?;
                }
            }
            sqlx::query(r#"DELETE FROM "sync_meta""#).execute(&mut self.conn).await.map_err(e)?;
            sqlx::query(r#"DELETE FROM "sync_conflicts""#).execute(&mut self.conn).await.map_err(e)?;
            sqlx::query(r#"UPDATE "sync_peers" SET cursor = 0"#).execute(&mut self.conn).await.map_err(e)?;
            Ok(())
        }
        .await;
        self.finish(res).await?;
        // Снимок пуст и таблицы пусты: сканировать нечего, но data_version сбросим, чтобы не пропустить новое.
        self.data_version = -1;
        Ok(())
    }

    // ——— устройства ———

    pub async fn peers(&mut self) -> Res<Vec<Peer>> {
        let rows = sqlx::query(r#"SELECT id, name, key, cursor, last_sync, addr, hold FROM "sync_peers" ORDER BY paired_at"#).fetch_all(&mut self.conn).await.map_err(e)?;
        Ok(rows
            .iter()
            .map(|r| Peer {
                id: r.get(0),
                name: r.get(1),
                key: super::crypto::unb64(&r.get::<String, _>(2)).unwrap_or_default(),
                cursor: r.get(3),
                last_sync: r.get(4),
                addr: r.get(5),
                hold: r.get::<i64, _>(6) != 0,
            })
            .collect())
    }

    pub async fn peer(&mut self, id: &str) -> Res<Option<Peer>> {
        Ok(self.peers().await?.into_iter().find(|p| p.id == id))
    }

    pub async fn add_peer(&mut self, id: &str, name: &str, key: &[u8], addr: Option<&str>, hold: bool) -> Res<()> {
        sqlx::query(r#"INSERT INTO "sync_peers" (id, name, key, paired_at, cursor, addr, hold) VALUES (?, ?, ?, ?, 0, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, key = excluded.key, paired_at = excluded.paired_at, cursor = 0, addr = excluded.addr, hold = excluded.hold"#)
            .bind(id)
            .bind(name)
            .bind(super::crypto::b64(key))
            .bind(now_iso())
            .bind(addr)
            .bind(hold as i64)
            .execute(&mut self.conn)
            .await
            .map_err(e)?;
        Ok(())
    }

    pub async fn remove_peer(&mut self, id: &str) -> Res<()> {
        sqlx::query(r#"DELETE FROM "sync_peers" WHERE id = ?"#).bind(id).execute(&mut self.conn).await.map_err(e)?;
        Ok(())
    }

    pub async fn set_hold(&mut self, id: &str, hold: bool) -> Res<()> {
        sqlx::query(r#"UPDATE "sync_peers" SET hold = ? WHERE id = ?"#).bind(hold as i64).bind(id).execute(&mut self.conn).await.map_err(e)?;
        Ok(())
    }

    /// После успешного обмена: сколько чужих правок уже применено, когда и по какому адресу.
    pub async fn synced(&mut self, id: &str, name: &str, cursor: i64, addr: Option<&str>) -> Res<()> {
        sqlx::query(r#"UPDATE "sync_peers" SET name = ?, cursor = MAX(cursor, ?), last_sync = ?, addr = COALESCE(?, addr), hold = 0 WHERE id = ?"#)
            .bind(name)
            .bind(cursor)
            .bind(now_iso())
            .bind(addr)
            .bind(id)
            .execute(&mut self.conn)
            .await
            .map_err(e)?;
        Ok(())
    }

    pub async fn set_peer_addr(&mut self, id: &str, addr: &str) -> Res<()> {
        sqlx::query(r#"UPDATE "sync_peers" SET addr = ? WHERE id = ?"#).bind(addr).bind(id).execute(&mut self.conn).await.map_err(e)?;
        Ok(())
    }
}

fn row_state(vals: &str, clk: &str, base: &str) -> RowState {
    RowState {
        vals: serde_json::from_str(vals).unwrap_or_default(),
        clk: serde_json::from_str(clk).unwrap_or_default(),
        base: serde_json::from_str(base).unwrap_or_default(),
    }
}
