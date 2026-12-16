//! lansync — синхронизация SQLite-базы между устройствами в одной локальной сети.
//! Без серверов и аккаунтов: устройства находят друг друга сами, один раз сопрягаются по коду,
//! дальше обмениваются правками в фоне, пока оба включены.
//!
//! Модуль не зависит от Tauri и от схемы приложения: ему нужен путь к файлу базы
//! и список таблиц (у каждой — текстовый первичный ключ `id`). Подробности и как перенести
//! модуль в другое приложение — LAN-SYNC.md в корне репозитория.

pub mod clock;
pub mod crypto;
pub mod net;
pub mod store;

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tokio::net::TcpListener;
use tokio::sync::Notify;

use crypto::{b64, unb64, Cipher, Pake, Paired};
use net::{err, Beacon, Conn, Msg, PROTO};
use store::{Conflict, Store};

pub use store::Res;

/// Таблица, которую нужно синхронизировать.
#[derive(Clone, Debug)]
pub struct TableSpec {
    pub name: String,
    /// Служебные поля, которые устройства правят сами (время последнего напоминания, порядок):
    /// по ним действует «последняя запись побеждает» без записи о расхождении.
    pub quiet: Vec<String>,
    /// Поля, из которых брать подпись строки в списке расхождений («title», «name»).
    pub title: Vec<String>,
}

impl TableSpec {
    pub fn new(name: &str) -> Self {
        TableSpec { name: name.into(), quiet: vec![], title: vec!["title".into(), "name".into()] }
    }
    pub fn quiet(mut self, fields: &[&str]) -> Self {
        self.quiet = fields.iter().map(|s| s.to_string()).collect();
        self
    }
}

pub struct Config {
    /// Имя приложения: устройства разных приложений друг друга не видят.
    pub app: String,
    pub db: PathBuf,
    pub tables: Vec<TableSpec>,
    /// Желаемый TCP-порт (занят — возьмётся любой свободный, он объявляется в маяке).
    pub tcp_port: u16,
    /// Общий UDP-порт обнаружения — одинаковый у всех устройств.
    pub udp_port: u16,
    /// Искать соседей широковещанием. Выключено — только по адресу (тесты, сети без broadcast).
    pub discovery: bool,
    /// Фоновые циклы: замечать свои правки и синхронизироваться самому.
    pub auto: bool,
}

/// Что сообщить приложению.
#[derive(Clone, Debug)]
pub enum Event {
    /// Поменялось что-то в статусе: соседи, сопряжение, ошибки.
    Status,
    /// Применены чужие правки — приложению стоит перечитать строки (они уже в ext_changes).
    Applied { peer: String, rows: usize, tables: Vec<String>, conflicts: usize },
    /// Новое устройство сопряжено.
    Paired { peer: String, name: String },
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PeerStatus {
    pub id: String,
    pub name: String,
    pub online: bool,
    pub addr: Option<String>,
    pub last_sync: Option<String>,
    pub syncing: bool,
    pub error: Option<String>,
    /// Только что сопряжено: ждёт выбора «объединить / заменить», синхронизации пока нет.
    pub hold: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NearbyStatus {
    pub id: String,
    pub name: String,
    pub addr: String,
    pub pairing: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PairingStatus {
    pub code: String,
    pub seconds_left: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    pub id: String,
    pub name: String,
    pub port: u16,
    pub peers: Vec<PeerStatus>,
    pub nearby: Vec<NearbyStatus>,
    pub pairing: Option<PairingStatus>,
    pub conflicts: Vec<Conflict>,
}

struct Nearby {
    name: String,
    addr: SocketAddr,
    pairing: bool,
    seen: Instant,
}

struct Pairing {
    code: String,
    until: Instant,
    tries: u32,
}

#[derive(Default)]
struct Rt {
    enabled: bool,
    name: String,
    nearby: HashMap<String, Nearby>,
    pairing: Option<Pairing>,
    busy: HashSet<String>,
    errors: HashMap<String, String>,
}

struct Inner {
    cfg: Config,
    me: String,
    store: tokio::sync::Mutex<Store>,
    rt: Mutex<Rt>,
    emit: Box<dyn Fn(Event) + Send + Sync>,
    port: AtomicU16,
    net_up: AtomicBool,
    beacon_now: Notify,
}

/// Сосед считается в сети, если его маяк слышали недавно.
const ONLINE: Duration = Duration::from_secs(16);
const BEACON_EVERY: Duration = Duration::from_secs(5);
const PAIRING_TTL: Duration = Duration::from_secs(300);
const PAIRING_TRIES: u32 = 5;

#[derive(Clone)]
pub struct LanSync(Arc<Inner>);

impl LanSync {
    /// Открывает базу и, если синхронизация включена, поднимает сеть. Вызывать внутри tokio.
    pub async fn start(cfg: Config, emit: impl Fn(Event) + Send + Sync + 'static) -> Res<LanSync> {
        let mut st = Store::open(&cfg.db, cfg.tables.clone()).await?;
        let enabled = st.state("enabled").await?.as_deref() == Some("1");
        let me = st.me.clone();
        let name = st.name.clone();
        let auto = cfg.auto;
        let ls = LanSync(Arc::new(Inner {
            cfg,
            me,
            store: tokio::sync::Mutex::new(st),
            rt: Mutex::new(Rt { enabled, name, ..Default::default() }),
            emit: Box::new(emit),
            port: AtomicU16::new(0),
            net_up: AtomicBool::new(false),
            beacon_now: Notify::new(),
        }));
        if enabled {
            ls.net().await?;
        }
        if auto {
            let me = ls.clone();
            tokio::spawn(async move { me.ticker().await });
        }
        Ok(ls)
    }

    fn rt(&self) -> std::sync::MutexGuard<'_, Rt> {
        self.0.rt.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn enabled(&self) -> bool {
        self.rt().enabled
    }

    pub fn id(&self) -> &str {
        &self.0.me
    }

    pub fn port(&self) -> u16 {
        self.0.port.load(Ordering::Relaxed)
    }

    /// Поднимает TCP-сервер и обнаружение (один раз). Здесь Windows спросит разрешение брандмауэра.
    async fn net(&self) -> Res<()> {
        if self.0.net_up.swap(true, Ordering::SeqCst) {
            return Ok(());
        }
        let listener = match TcpListener::bind(("0.0.0.0", self.0.cfg.tcp_port)).await {
            Ok(l) => l,
            Err(_) => TcpListener::bind(("0.0.0.0", 0)).await.map_err(|e| e.to_string())?,
        };
        self.0.port.store(listener.local_addr().map_err(|e| e.to_string())?.port(), Ordering::Relaxed);
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                let Ok((sock, addr)) = listener.accept().await else { continue };
                let me = me.clone();
                tokio::spawn(async move {
                    if let Err(e) = me.serve(Conn::new(sock), addr).await {
                        eprintln!("[lansync] входящее от {addr}: {e}");
                    }
                });
            }
        });
        if self.0.cfg.discovery {
            match net::discovery_socket(self.0.cfg.udp_port) {
                Ok(sock) => {
                    let sock = Arc::new(sock);
                    let (a, b) = (self.clone(), self.clone());
                    let (s1, s2) = (sock.clone(), sock);
                    tokio::spawn(async move { a.listen(s1).await });
                    tokio::spawn(async move { b.announce(s2).await });
                }
                Err(e) => eprintln!("[lansync] обнаружение недоступно: {e}"),
            }
        }
        Ok(())
    }

    // ——— фон ———

    async fn ticker(&self) {
        let mut last_full = Instant::now();
        loop {
            tokio::time::sleep(Duration::from_millis(1500)).await;
            if !self.enabled() {
                continue;
            }
            let changed = self.0.store.lock().await.scan_if_changed().await.unwrap_or_else(|e| {
                eprintln!("[lansync] скан: {e}");
                0
            });
            // Код сопряжения истёк — убираем.
            let expired = {
                let mut rt = self.rt();
                let gone = rt.pairing.as_ref().is_some_and(|p| p.until < Instant::now());
                if gone {
                    rt.pairing = None;
                }
                gone
            };
            if expired {
                self.0.beacon_now.notify_one();
                (self.0.emit)(Event::Status);
            }
            if changed > 0 || last_full.elapsed() > Duration::from_secs(45) {
                last_full = Instant::now();
                self.sync_all(changed == 0).await;
            }
        }
    }

    /// Синхронизация со всеми сопряжёнными. `quiet_only_online`: в плановом проходе не стучимся к тем, кого не слышно.
    async fn sync_all(&self, quiet_only_online: bool) {
        let peers = match self.0.store.lock().await.peers().await {
            Ok(p) => p,
            Err(_) => return,
        };
        for p in peers {
            if p.hold {
                continue;
            }
            let online = self.rt().nearby.get(&p.id).is_some_and(|n| n.seen.elapsed() < ONLINE);
            if !online && (quiet_only_online || p.addr.is_none()) {
                continue;
            }
            let me = self.clone();
            tokio::spawn(async move {
                let _ = me.sync_peer(&p.id).await;
            });
        }
    }

    async fn listen(&self, sock: Arc<tokio::net::UdpSocket>) {
        let mut buf = vec![0u8; 2048];
        loop {
            let Ok((n, from)) = sock.recv_from(&mut buf).await else { continue };
            let Ok(b) = serde_json::from_slice::<Beacon>(&buf[..n]) else { continue };
            if b.lansync != PROTO || b.app != self.0.cfg.app || b.id == self.0.me {
                continue;
            }
            let addr = SocketAddr::new(from.ip(), b.port);
            let (fresh, changed) = {
                let mut rt = self.rt();
                let prev = rt.nearby.get(&b.id);
                let fresh = prev.is_none_or(|p| p.seen.elapsed() >= ONLINE);
                let changed = fresh || prev.is_some_and(|p| p.name != b.name || p.pairing != b.pairing || p.addr != addr);
                rt.nearby.insert(b.id.clone(), Nearby { name: b.name, addr, pairing: b.pairing, seen: Instant::now() });
                (fresh, changed)
            };
            if changed {
                (self.0.emit)(Event::Status);
            }
            // Сопряжённое устройство появилось в сети — сразу обмениваемся.
            if fresh && self.enabled() {
                let me = self.clone();
                let id = b.id.clone();
                tokio::spawn(async move {
                    let known = me.0.store.lock().await.peer(&id).await.ok().flatten();
                    if known.is_some_and(|p| !p.hold) {
                        let _ = me.sync_peer(&id).await;
                    }
                });
            }
        }
    }

    async fn announce(&self, sock: Arc<tokio::net::UdpSocket>) {
        loop {
            if self.enabled() {
                let (name, pairing) = {
                    let rt = self.rt();
                    (rt.name.clone(), rt.pairing.is_some())
                };
                let b = Beacon { lansync: PROTO, app: self.0.cfg.app.clone(), id: self.0.me.clone(), name, port: self.port(), pairing };
                if let Ok(data) = serde_json::to_vec(&b) {
                    for to in net::broadcast_targets(self.0.cfg.udp_port) {
                        let _ = sock.send_to(&data, to).await;
                    }
                }
            }
            tokio::select! {
                _ = tokio::time::sleep(BEACON_EVERY) => {}
                _ = self.0.beacon_now.notified() => {}
            }
        }
    }

    // ——— обмен (инициатор) ———

    /// Один полный обмен с устройством. Возвращает, сколько строк пришло.
    pub async fn sync_peer(&self, peer_id: &str) -> Res<usize> {
        if !self.rt().busy.insert(peer_id.to_string()) {
            return Ok(0); // уже идёт
        }
        (self.0.emit)(Event::Status);
        let res = self.sync_peer_inner(peer_id).await;
        {
            let mut rt = self.rt();
            rt.busy.remove(peer_id);
            match &res {
                Ok(_) => rt.errors.remove(peer_id),
                Err(e) => rt.errors.insert(peer_id.to_string(), e.clone()),
            };
        }
        (self.0.emit)(Event::Status);
        res
    }

    fn peer_addr(&self, peer_id: &str, stored: Option<&str>) -> Option<SocketAddr> {
        if let Some(n) = self.rt().nearby.get(peer_id) {
            if n.seen.elapsed() < ONLINE {
                return Some(n.addr);
            }
        }
        stored.and_then(|a| a.parse().ok())
    }

    async fn sync_peer_inner(&self, peer_id: &str) -> Res<usize> {
        let peer = self.0.store.lock().await.peer(peer_id).await?.ok_or("устройство не сопряжено")?;
        let addr = self.peer_addr(peer_id, peer.addr.as_deref()).ok_or("устройство не в сети")?;
        let mut c = net::connect(addr).await?;
        let nonce = crypto::random_bytes(32);
        let name = self.rt().name.clone();
        c.send(&Msg::Hello { v: PROTO, app: self.0.cfg.app.clone(), id: self.0.me.clone(), name, nonce: b64(&nonce), port: self.port() }).await?;
        let (their_name, their_nonce) = match c.expect().await {
            Ok(Msg::Hello { id, name, nonce, .. }) if id == peer_id => (name, unb64(&nonce)?),
            Ok(Msg::Hello { .. }) => return Err("по этому адресу теперь другое устройство".into()),
            Ok(_) => return Err("неожиданный ответ".into()),
            Err(e) if e.starts_with("unknown") => return Err("на той стороне это устройство отвязано — сопрягите заново".into()),
            Err(e) => return Err(e),
        };
        c.cipher = Some(Cipher::new(&peer.key, &nonce, &their_nonce, &self.0.me, peer_id, true));

        let have = {
            let mut st = self.0.store.lock().await;
            st.scan().await?;
            st.peer(peer_id).await?.map(|p| p.cursor).unwrap_or(0)
        };
        c.send(&Msg::Pull { have }).await?;
        let Msg::Changes { rows: theirs, upto: their_upto, have: Some(their_have) } = c.expect().await? else {
            return Err("неожиданный ответ на запрос правок".into());
        };
        let (mine, my_upto) = self.0.store.lock().await.delta(their_have).await?;
        c.send(&Msg::Changes { rows: mine, upto: my_upto, have: None }).await?;
        let applied = {
            let mut st = self.0.store.lock().await;
            let a = st.apply(&their_name, theirs).await?;
            st.synced(peer_id, &their_name, their_upto, Some(&addr.to_string())).await?;
            a
        };
        match c.expect().await? {
            Msg::Done => {}
            _ => return Err("неожиданное завершение".into()),
        }
        self.report(&their_name, &applied);
        Ok(applied.rows.len())
    }

    fn report(&self, peer: &str, a: &store::Applied) {
        if a.rows.is_empty() && a.conflicts == 0 {
            return;
        }
        let mut tables: Vec<String> = a.rows.iter().map(|(t, _)| t.clone()).collect();
        tables.sort();
        tables.dedup();
        (self.0.emit)(Event::Applied { peer: peer.to_string(), rows: a.rows.len(), tables, conflicts: a.conflicts });
    }

    // ——— обмен (принимающая сторона) ———

    async fn serve(&self, mut c: Conn, from: SocketAddr) -> Res<()> {
        let first = c.recv().await?;
        if !self.enabled() {
            return c.send(&err("disabled", "синхронизация на этом устройстве выключена")).await;
        }
        match first {
            Msg::Hello { v, app, id, name, nonce, port } => {
                if v != PROTO || app != self.0.cfg.app {
                    return c.send(&err("version", "другая версия протокола или другое приложение")).await;
                }
                let Some(peer) = self.0.store.lock().await.peer(&id).await? else {
                    return c.send(&err("unknown", "устройство не сопряжено")).await;
                };
                let my_nonce = crypto::random_bytes(32);
                let my_name = self.rt().name.clone();
                c.send(&Msg::Hello { v: PROTO, app: self.0.cfg.app.clone(), id: self.0.me.clone(), name: my_name, nonce: b64(&my_nonce), port: self.port() }).await?;
                c.cipher = Some(Cipher::new(&peer.key, &unb64(&nonce)?, &my_nonce, &id, &self.0.me, false));
                self.rt().busy.insert(id.clone());
                let back = (port != 0).then(|| SocketAddr::new(from.ip(), port));
                let res = self.serve_sync(&mut c, &id, &name, back).await;
                self.rt().busy.remove(&id);
                (self.0.emit)(Event::Status);
                res
            }
            Msg::Pair { v, app, id, name, spake, port, .. } => {
                if v != PROTO || app != self.0.cfg.app {
                    return c.send(&err("version", "другая версия протокола или другое приложение")).await;
                }
                let back = (port != 0).then(|| SocketAddr::new(from.ip(), port));
                self.serve_pair(c, id, name, spake, back).await
            }
            _ => c.send(&err("proto", "ожидалось знакомство")).await,
        }
    }

    async fn serve_sync(&self, c: &mut Conn, peer_id: &str, peer_name: &str, back: Option<SocketAddr>) -> Res<()> {
        let Msg::Pull { have: their_have } = c.expect().await? else { return Err("ожидался запрос правок".into()) };
        let (rows, upto, have) = {
            let mut st = self.0.store.lock().await;
            st.scan().await?;
            let (rows, upto) = st.delta(their_have).await?;
            let have = st.peer(peer_id).await?.map(|p| p.cursor).unwrap_or(0);
            (rows, upto, have)
        };
        c.send(&Msg::Changes { rows, upto, have: Some(have) }).await?;
        let Msg::Changes { rows: theirs, upto: their_upto, .. } = c.expect().await? else { return Err("ожидались правки".into()) };
        // Обратный адрес: IP входящего соединения и порт, который та сторона слушает, — чтобы потом стучаться самим.
        let addr = back.map(|a| a.to_string()).or_else(|| self.rt().nearby.get(peer_id).map(|n| n.addr.to_string()));
        let applied = {
            let mut st = self.0.store.lock().await;
            let a = st.apply(peer_name, theirs).await?;
            st.synced(peer_id, peer_name, their_upto, addr.as_deref()).await?;
            a
        };
        c.send(&Msg::Done).await?;
        self.rt().errors.remove(peer_id);
        self.report(peer_name, &applied);
        Ok(())
    }

    // ——— сопряжение ———

    /// Показать код на этом устройстве: следующие 5 минут к нему можно подключиться с этим кодом.
    pub async fn pair_host(&self) -> Res<PairingStatus> {
        self.set_enabled(true).await?;
        let code = crypto::pairing_code();
        self.rt().pairing = Some(Pairing { code: code.clone(), until: Instant::now() + PAIRING_TTL, tries: 0 });
        self.0.beacon_now.notify_one();
        (self.0.emit)(Event::Status);
        Ok(PairingStatus { code, seconds_left: PAIRING_TTL.as_secs() })
    }

    pub fn pair_cancel(&self) {
        self.rt().pairing = None;
        self.0.beacon_now.notify_one();
        (self.0.emit)(Event::Status);
    }

    async fn serve_pair(&self, mut c: Conn, join_id: String, join_name: String, spake: String, back: Option<SocketAddr>) -> Res<()> {
        let code = self.rt().pairing.as_ref().filter(|p| p.until > Instant::now()).map(|p| p.code.clone());
        let Some(code) = code else {
            return c.send(&err("not_pairing", "это устройство сейчас не ждёт сопряжения — нажмите там «Показать код»")).await;
        };
        let host = Pake::host(&code);
        let host_msg = host.msg.clone();
        let keys = match host.finish(&unb64(&spake)?, &self.0.cfg.app, &self.0.me, &join_id) {
            Ok(k) => k,
            Err(e) => return c.send(&err("pair", &e)).await,
        };
        let name = self.rt().name.clone();
        c.send(&Msg::Pair { v: PROTO, app: self.0.cfg.app.clone(), id: self.0.me.clone(), name, spake: b64(&host_msg), confirm: Some(b64(&keys.host_confirm())), port: self.port() }).await?;
        let ok = match c.recv().await {
            Ok(Msg::PairConfirm { confirm }) => Paired::check(&keys.join_confirm(), &unb64(&confirm).unwrap_or_default()),
            _ => false,
        };
        if !ok {
            // Неверный код. После нескольких попыток код сгорает: перебирать его онлайн бессмысленно.
            let burnt = {
                let mut rt = self.rt();
                let burnt = rt.pairing.as_mut().map(|p| {
                    p.tries += 1;
                    p.tries >= PAIRING_TRIES
                });
                if burnt == Some(true) {
                    rt.pairing = None;
                }
                burnt == Some(true)
            };
            if burnt {
                self.0.beacon_now.notify_one();
            }
            (self.0.emit)(Event::Status);
            let _ = c.send(&err("bad_code", "неверный код")).await;
            return Err("неверный код сопряжения".into());
        }
        let addr = back.map(|a| a.to_string()).or_else(|| self.rt().nearby.get(&join_id).map(|n| n.addr.to_string()));
        self.0.store.lock().await.add_peer(&join_id, &join_name, &keys.long_term_key(), addr.as_deref(), true).await?;
        self.rt().pairing = None;
        self.0.beacon_now.notify_one();
        c.send(&Msg::Paired).await?;
        (self.0.emit)(Event::Paired { peer: join_id, name: join_name });
        (self.0.emit)(Event::Status);
        Ok(())
    }

    /// Ввести код с другого устройства. `target` — id соседа из списка или адрес «192.168.1.20[:порт]».
    pub async fn pair_join(&self, target: &str, code: &str) -> Res<PeerStatus> {
        self.set_enabled(true).await?;
        let code: String = code.chars().filter(char::is_ascii_digit).collect();
        if code.len() != 6 {
            return Err("код — 6 цифр".into());
        }
        let addr = self.resolve_target(target)?;
        let mut c = net::connect(addr).await?;
        let join = Pake::join(&code);
        let join_msg = join.msg.clone();
        let name = self.rt().name.clone();
        c.send(&Msg::Pair { v: PROTO, app: self.0.cfg.app.clone(), id: self.0.me.clone(), name, spake: b64(&join_msg), confirm: None, port: self.port() }).await?;
        let (host_id, host_name, host_msg, host_confirm) = match c.expect().await? {
            Msg::Pair { id, name, spake, confirm: Some(cf), .. } => (id, name, unb64(&spake)?, unb64(&cf)?),
            _ => return Err("неожиданный ответ".into()),
        };
        let keys = join.finish(&host_msg, &self.0.cfg.app, &host_id, &self.0.me)?;
        if !Paired::check(&keys.host_confirm(), &host_confirm) {
            let _ = c.send(&err("bad_code", "неверный код")).await;
            return Err("неверный код".into());
        }
        c.send(&Msg::PairConfirm { confirm: b64(&keys.join_confirm()) }).await?;
        match c.expect().await? {
            Msg::Paired => {}
            _ => return Err("сопряжение не подтверждено".into()),
        }
        let addr_s = addr.to_string();
        self.0.store.lock().await.add_peer(&host_id, &host_name, &keys.long_term_key(), Some(&addr_s), true).await?;
        (self.0.emit)(Event::Paired { peer: host_id.clone(), name: host_name.clone() });
        (self.0.emit)(Event::Status);
        Ok(PeerStatus { id: host_id, name: host_name, online: true, addr: Some(addr_s), last_sync: None, syncing: false, error: None, hold: true })
    }

    fn resolve_target(&self, target: &str) -> Res<SocketAddr> {
        if let Some(n) = self.rt().nearby.get(target) {
            return Ok(n.addr);
        }
        let t = target.trim();
        if let Ok(a) = t.parse::<SocketAddr>() {
            return Ok(a);
        }
        if let Ok(ip) = t.parse::<IpAddr>() {
            return Ok(SocketAddr::new(ip, self.0.cfg.tcp_port));
        }
        Err(format!("не понял адрес «{t}»: нужен вид 192.168.1.20 или 192.168.1.20:47812"))
    }

    /// После сопряжения: `replace = false` — объединить данные; `true` — стереть здесь и взять с того устройства.
    pub async fn adopt(&self, peer_id: &str, replace: bool) -> Res<usize> {
        {
            let mut st = self.0.store.lock().await;
            if replace {
                st.wipe().await?;
            }
            st.set_hold(peer_id, false).await?;
        }
        self.sync_peer(peer_id).await
    }

    // ——— управление ———

    pub async fn set_enabled(&self, on: bool) -> Res<()> {
        self.0.store.lock().await.set_state("enabled", if on { "1" } else { "0" }).await?;
        self.rt().enabled = on;
        if on {
            self.net().await?;
            self.0.beacon_now.notify_one();
        } else {
            self.rt().pairing = None;
        }
        (self.0.emit)(Event::Status);
        Ok(())
    }

    pub async fn rename(&self, name: &str) -> Res<()> {
        let name = name.trim();
        if name.is_empty() {
            return Err("имя не может быть пустым".into());
        }
        self.0.store.lock().await.set_name(name).await?;
        self.rt().name = name.to_string();
        self.0.beacon_now.notify_one();
        (self.0.emit)(Event::Status);
        Ok(())
    }

    pub async fn unpair(&self, peer_id: &str) -> Res<()> {
        self.0.store.lock().await.remove_peer(peer_id).await?;
        self.rt().errors.remove(peer_id);
        (self.0.emit)(Event::Status);
        Ok(())
    }

    pub async fn resolve(&self, conflict_id: i64, restore: bool) -> Res<()> {
        self.0.store.lock().await.resolve(conflict_id, restore).await?;
        (self.0.emit)(Event::Status);
        if restore {
            self.sync_all(true).await;
        }
        Ok(())
    }

    /// Найти свои правки прямо сейчас (обычно это делает фоновый цикл).
    pub async fn scan_now(&self) -> Res<usize> {
        self.0.store.lock().await.scan().await
    }

    /// Синхронизироваться со всеми, кто в сети, не дожидаясь фонового цикла.
    pub async fn sync_now(&self) {
        let _ = self.scan_now().await;
        self.sync_all(false).await;
    }

    pub async fn status(&self) -> Res<Status> {
        let (peers, conflicts) = {
            let mut st = self.0.store.lock().await;
            (st.peers().await?, st.conflicts().await?)
        };
        let rt = self.rt();
        let known: HashSet<&str> = peers.iter().map(|p| p.id.as_str()).collect();
        Ok(Status {
            enabled: rt.enabled,
            id: self.0.me.clone(),
            name: rt.name.clone(),
            port: self.port(),
            peers: peers
                .iter()
                .map(|p| {
                    let near = rt.nearby.get(&p.id).filter(|n| n.seen.elapsed() < ONLINE);
                    PeerStatus {
                        id: p.id.clone(),
                        name: near.map(|n| n.name.clone()).unwrap_or_else(|| p.name.clone()),
                        online: near.is_some(),
                        addr: near.map(|n| n.addr.to_string()).or_else(|| p.addr.clone()),
                        last_sync: p.last_sync.clone(),
                        syncing: rt.busy.contains(&p.id),
                        error: rt.errors.get(&p.id).cloned(),
                        hold: p.hold,
                    }
                })
                .collect(),
            nearby: rt
                .nearby
                .iter()
                .filter(|(id, n)| n.seen.elapsed() < ONLINE && !known.contains(id.as_str()))
                .map(|(id, n)| NearbyStatus { id: id.clone(), name: n.name.clone(), addr: n.addr.to_string(), pairing: n.pairing })
                .collect(),
            pairing: rt.pairing.as_ref().filter(|p| p.until > Instant::now()).map(|p| PairingStatus { code: p.code.clone(), seconds_left: p.until.saturating_duration_since(Instant::now()).as_secs() }),
            conflicts,
        })
    }
}
