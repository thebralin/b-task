//! Сквозной тест lansync: несколько «устройств» на одной машине, у каждого своя база,
//! общаются по настоящему TCP через 127.0.0.1. Обнаружение и фоновые циклы выключены —
//! шаги идут строго по порядку.

use std::path::Path;

use btasks_lib::lansync::{Config, LanSync, TableSpec};
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection};
use sqlx::{Connection, Row};

struct Dev {
    ls: LanSync,
    db: SqliteConnection,
}

impl Dev {
    async fn new(dir: &Path, name: &str) -> Dev {
        let path = dir.join(format!("{name}.db"));
        let mut db = SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(&path).create_if_missing(true)).await.unwrap();
        sqlx::query("CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, notes TEXT, done INTEGER, sort REAL)").execute(&mut db).await.unwrap();
        let cfg = Config { app: "test".into(), db: path, tables: vec![TableSpec::new("tasks").quiet(&["sort"])], tcp_port: 0, udp_port: 0, discovery: false, auto: false };
        let ls = LanSync::start(cfg, |_| {}).await.unwrap();
        ls.set_enabled(true).await.unwrap();
        ls.rename(name).await.unwrap();
        Dev { ls, db }
    }

    fn addr(&self) -> String {
        format!("127.0.0.1:{}", self.ls.port())
    }

    async fn exec(&mut self, sql: &str) {
        sqlx::query(sql).execute(&mut self.db).await.unwrap();
    }

    async fn field(&mut self, id: &str, col: &str) -> Option<String> {
        let r = sqlx::query(&format!("SELECT CAST({col} AS TEXT) FROM tasks WHERE id = ?")).bind(id).fetch_optional(&mut self.db).await.unwrap();
        r.map(|r| r.get::<Option<String>, _>(0).unwrap_or_default())
    }

    async fn ids(&mut self) -> Vec<String> {
        sqlx::query("SELECT id FROM tasks ORDER BY id").fetch_all(&mut self.db).await.unwrap().iter().map(|r| r.get(0)).collect()
    }

    async fn conflicts(&self) -> Vec<(i64, String, String)> {
        self.ls.status().await.unwrap().conflicts.iter().map(|c| (c.id, c.row_id.clone(), c.field.clone())).collect()
    }
}

/// a показывает код, b вводит его.
async fn pair(a: &Dev, b: &Dev) {
    let code = a.ls.pair_host().await.unwrap().code;
    b.ls.pair_join(&a.addr(), &code).await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn two_devices_end_to_end() {
    let dir = tempfile::tempdir().unwrap();
    let mut a = Dev::new(dir.path(), "ПК").await;
    let mut b = Dev::new(dir.path(), "Ноутбук").await;

    a.exec("INSERT INTO tasks VALUES ('t1', 'Купить молоко', '', 0, 1)").await;
    a.exec("INSERT INTO tasks VALUES ('t3', 'Позвонить маме', '', 0, 3)").await;
    b.exec("INSERT INTO tasks VALUES ('t2', 'Разобрать гардероб', '', 0, 2)").await;

    // Неверный код не проходит, верный — проходит.
    let code = a.ls.pair_host().await.unwrap().code;
    let wrong = format!("{:06}", (code.parse::<u32>().unwrap() + 1) % 1_000_000);
    assert!(b.ls.pair_join(&a.addr(), &wrong).await.is_err(), "неверный код должен отклоняться");
    b.ls.pair_join(&a.addr(), &code).await.unwrap();
    let peers = b.ls.status().await.unwrap().peers;
    assert_eq!(peers.len(), 1);
    assert!(peers[0].hold, "после сопряжения синхронизация ждёт выбора");
    assert_eq!(peers[0].name, "ПК");

    // Объединение данных.
    b.ls.adopt(a.ls.id(), false).await.unwrap();
    assert_eq!(a.ids().await, vec!["t1", "t2", "t3"]);
    assert_eq!(b.ids().await, vec!["t1", "t2", "t3"]);
    assert!(!a.ls.status().await.unwrap().peers[0].hold, "на хосте пауза снимается первым обменом");

    // Последовательные правки одного поля — не конфликт.
    a.exec("UPDATE tasks SET title = 'Купить молоко 2%' WHERE id = 't1'").await;
    b.ls.sync_peer(a.ls.id()).await.unwrap();
    assert_eq!(b.field("t1", "title").await.as_deref(), Some("Купить молоко 2%"));
    b.exec("UPDATE tasks SET title = 'Купить молоко и хлеб' WHERE id = 't1'").await;
    a.ls.sync_peer(b.ls.id()).await.unwrap();
    assert_eq!(a.field("t1", "title").await.as_deref(), Some("Купить молоко и хлеб"));
    assert!(a.conflicts().await.is_empty() && b.conflicts().await.is_empty(), "последовательные правки не конфликтуют");

    // Разные поля одной строки параллельно — сливаются без конфликта.
    a.exec("UPDATE tasks SET done = 1 WHERE id = 't2'").await;
    b.exec("UPDATE tasks SET notes = 'зимнее наверх' WHERE id = 't2'").await;
    b.ls.sync_peer(a.ls.id()).await.unwrap();
    for d in [&mut a, &mut b] {
        assert_eq!(d.field("t2", "done").await.as_deref(), Some("1"));
        assert_eq!(d.field("t2", "notes").await.as_deref(), Some("зимнее наверх"));
    }
    assert!(a.conflicts().await.is_empty() && b.conflicts().await.is_empty());

    // Одно поле параллельно — побеждает одна версия, одинаково на обоих, расхождение записано на обоих.
    a.exec("UPDATE tasks SET title = 'Позвонить маме в 19' WHERE id = 't3'").await;
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    b.exec("UPDATE tasks SET title = 'Позвонить маме и папе' WHERE id = 't3'").await;
    a.ls.sync_peer(b.ls.id()).await.unwrap();
    let (ta, tb) = (a.field("t3", "title").await, b.field("t3", "title").await);
    assert_eq!(ta, tb, "устройства сходятся к одному значению");
    assert_eq!(ta.as_deref(), Some("Позвонить маме и папе"), "позже — побеждает");
    let (ca, cb) = (a.conflicts().await, b.conflicts().await);
    assert_eq!(ca.len(), 1, "на ПК: {ca:?}");
    assert_eq!(cb.len(), 1, "на ноутбуке: {cb:?}");
    let full = &a.ls.status().await.unwrap().conflicts[0];
    assert_eq!(full.lost.as_str(), Some("Позвонить маме в 19"));
    assert_eq!(full.peer, "Ноутбук");

    // Вернуть проигравшее на ПК: становится обычной правкой и уходит на ноутбук, там конфликт закрывается сам.
    a.ls.resolve(ca[0].0, true).await.unwrap();
    assert_eq!(a.field("t3", "title").await.as_deref(), Some("Позвонить маме в 19"));
    b.ls.sync_peer(a.ls.id()).await.unwrap();
    assert_eq!(b.field("t3", "title").await.as_deref(), Some("Позвонить маме в 19"));
    assert!(a.conflicts().await.is_empty(), "{:?}", a.conflicts().await);
    assert!(b.conflicts().await.is_empty(), "{:?}", b.conflicts().await);

    // Удаление против более поздней правки — строка остаётся, удаление записано как расхождение.
    a.exec("DELETE FROM tasks WHERE id = 't2'").await;
    a.ls.scan_now().await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    b.exec("UPDATE tasks SET notes = 'и летнее вниз' WHERE id = 't2'").await;
    b.ls.sync_peer(a.ls.id()).await.unwrap();
    assert_eq!(a.field("t2", "notes").await.as_deref(), Some("и летнее вниз"), "на ПК строка вернулась");
    assert_eq!(b.field("t2", "notes").await.as_deref(), Some("и летнее вниз"));
    let del = a.ls.status().await.unwrap().conflicts;
    assert_eq!(del.len(), 1);
    assert_eq!(del[0].field, "_del");

    // Подтверждаем удаление на ПК — уходит на ноутбук.
    a.ls.resolve(del[0].id, true).await.unwrap();
    b.ls.sync_peer(a.ls.id()).await.unwrap();
    assert_eq!(a.ids().await, vec!["t1", "t3"]);
    assert_eq!(b.ids().await, vec!["t1", "t3"]);

    // Простое удаление без спора.
    b.exec("DELETE FROM tasks WHERE id = 't1'").await;
    a.ls.sync_peer(b.ls.id()).await.unwrap();
    assert_eq!(a.ids().await, vec!["t3"]);

    // Повторный обмен без изменений ничего не применяет.
    assert_eq!(a.ls.sync_peer(b.ls.id()).await.unwrap(), 0);

    // Третье устройство: «заменить своими данными с ПК» — местные строки пропадают, приходят чужие.
    let mut c = Dev::new(dir.path(), "Планшет").await;
    c.exec("INSERT INTO tasks VALUES ('junk', 'Пример задачи', '', 0, 9)").await;
    pair(&a, &c).await;
    c.ls.adopt(a.ls.id(), true).await.unwrap();
    assert_eq!(c.ids().await, vec!["t3"]);
    assert_eq!(a.ids().await, vec!["t3"], "мусор планшета не попал на ПК");

    // Правка с планшета доходит до ноутбука через ПК.
    c.exec("UPDATE tasks SET done = 1 WHERE id = 't3'").await;
    a.ls.sync_peer(c.ls.id()).await.unwrap();
    b.ls.sync_peer(a.ls.id()).await.unwrap();
    assert_eq!(b.field("t3", "done").await.as_deref(), Some("1"));
    assert!(b.conflicts().await.is_empty(), "{:?}", b.conflicts().await);

    // Отвязка: та сторона больше не пускает.
    b.ls.unpair(a.ls.id()).await.unwrap();
    let e = a.ls.sync_peer(b.ls.id()).await.unwrap_err();
    assert!(e.contains("отвязано"), "{e}");
}

/// Как в приложении: маяки, фоновый цикл, правка «руками» в базе — и через пару секунд она на другом устройстве.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn background_sync_with_discovery() {
    let dir = tempfile::tempdir().unwrap();
    let start = |name: &'static str| {
        let path = dir.path().join(format!("{name}.db"));
        async move {
            let mut db = SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(&path).create_if_missing(true)).await.unwrap();
            sqlx::query("CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, notes TEXT, done INTEGER, sort REAL)").execute(&mut db).await.unwrap();
            // Свой порт обнаружения, чтобы не мешать настоящему BTasks на этой машине.
            let cfg = Config { app: "test-auto".into(), db: path, tables: vec![TableSpec::new("tasks")], tcp_port: 0, udp_port: 47919, discovery: true, auto: true };
            let ls = LanSync::start(cfg, |_| {}).await.unwrap();
            ls.set_enabled(true).await.unwrap();
            ls.rename(name).await.unwrap();
            Dev { ls, db }
        }
    };
    let a = start("ПК").await;
    let mut b = start("Ноутбук").await;

    // Соседи находят друг друга по маякам, и хост виден как «ждёт сопряжения».
    let code = a.ls.pair_host().await.unwrap().code;
    let mut seen = None;
    for _ in 0..40 {
        seen = b.ls.status().await.unwrap().nearby.into_iter().find(|n| n.id == a.ls.id());
        if seen.as_ref().is_some_and(|n| n.pairing) {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    let seen = seen.expect("маяк ПК не услышан");
    assert!(seen.pairing);
    // Сопряжение по id из списка соседей — как в интерфейсе.
    b.ls.pair_join(&seen.id, &code).await.unwrap();
    b.ls.adopt(a.ls.id(), false).await.unwrap();

    // Пишем в базу ПК мимо модуля — как это делает окно приложения.
    let mut a_db = a.db;
    sqlx::query("INSERT INTO tasks VALUES ('x', 'Сама доехала', '', 0, 1)").execute(&mut a_db).await.unwrap();
    let mut got = None;
    for _ in 0..40 {
        got = b.field("x", "title").await;
        if got.is_some() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    assert_eq!(got.as_deref(), Some("Сама доехала"), "правка не дошла в фоне");
    let st = b.ls.status().await.unwrap();
    assert!(st.peers[0].online && st.peers[0].last_sync.is_some(), "{:?}", st.peers[0].error);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn same_row_created_on_both_sides_keeps_real_values() {
    // Как запись дня: утром план на ПК, вечером итог на ноутбуке, строка с одним id.
    let dir = tempfile::tempdir().unwrap();
    let mut a = Dev::new(dir.path(), "ПК").await;
    let mut b = Dev::new(dir.path(), "Ноутбук").await;
    pair(&a, &b).await;
    b.ls.adopt(a.ls.id(), false).await.unwrap();

    a.exec("INSERT INTO tasks VALUES ('day', 'план', NULL, 0, 1)").await;
    a.ls.scan_now().await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    b.exec("INSERT INTO tasks VALUES ('day', NULL, 'итог', 0, 1)").await;
    b.ls.sync_peer(a.ls.id()).await.unwrap();
    for d in [&mut a, &mut b] {
        assert_eq!(d.field("day", "title").await.as_deref(), Some("план"));
        assert_eq!(d.field("day", "notes").await.as_deref(), Some("итог"));
    }
    assert!(a.conflicts().await.is_empty() && b.conflicts().await.is_empty());
}
