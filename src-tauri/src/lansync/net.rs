//! Сеть lansync: кадры поверх TCP, сообщения протокола и обнаружение соседей по UDP.

use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use socket2::{Domain, Protocol, Socket, Type};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpStream, UdpSocket};

use super::crypto::Cipher;
use super::store::WireRow;

/// Версия протокола. Несовместимые изменения — только с повышением.
pub const PROTO: u32 = 1;
/// Самый большой кадр: первая синхронизация большой базы — несколько мегабайт, берём с запасом.
const MAX_FRAME: usize = 256 * 1024 * 1024;
pub const IO_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Serialize, Deserialize, Debug)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum Msg {
    /// Начало сеанса уже сопряжённых устройств (открытым текстом).
    /// `port` — на каком порту слушает отправитель: по нему до него можно достучаться и без маяков.
    Hello { v: u32, app: String, id: String, name: String, nonce: String, #[serde(default)] port: u16 },
    /// Сопряжение: SPAKE2-сообщение; у хоста ещё и подтверждение ключа.
    Pair { v: u32, app: String, id: String, name: String, spake: String, confirm: Option<String>, #[serde(default)] port: u16 },
    PairConfirm { confirm: String },
    Paired,
    /// Дальше — только зашифрованное.
    Pull { have: i64 },
    Changes { rows: Vec<WireRow>, upto: i64, have: Option<i64> },
    Done,
    Err { code: String, msg: String },
}

pub fn err(code: &str, msg: &str) -> Msg {
    Msg::Err { code: code.into(), msg: msg.into() }
}

async fn write_frame(s: &mut TcpStream, data: &[u8]) -> Result<(), String> {
    let len = u32::try_from(data.len()).map_err(|_| "слишком большой кадр".to_string())?;
    let fut = async {
        s.write_all(&len.to_be_bytes()).await?;
        s.write_all(data).await?;
        s.flush().await
    };
    tokio::time::timeout(IO_TIMEOUT, fut).await.map_err(|_| "таймаут записи".to_string())?.map_err(|e| e.to_string())
}

async fn read_frame(s: &mut TcpStream) -> Result<Vec<u8>, String> {
    let fut = async {
        let mut len = [0u8; 4];
        s.read_exact(&mut len).await.map_err(|e| e.to_string())?;
        let len = u32::from_be_bytes(len) as usize;
        if len > MAX_FRAME {
            return Err("слишком большой кадр".to_string());
        }
        let mut buf = vec![0u8; len];
        s.read_exact(&mut buf).await.map_err(|e| e.to_string())?;
        Ok(buf)
    };
    tokio::time::timeout(IO_TIMEOUT, fut).await.map_err(|_| "таймаут чтения".to_string())?
}

/// Соединение: сначала открытый текст (знакомство), потом — всё через шифр.
pub struct Conn {
    pub s: TcpStream,
    pub cipher: Option<Cipher>,
}

impl Conn {
    pub fn new(s: TcpStream) -> Self {
        let _ = s.set_nodelay(true);
        Conn { s, cipher: None }
    }

    pub async fn send(&mut self, m: &Msg) -> Result<(), String> {
        let plain = serde_json::to_vec(m).map_err(|e| e.to_string())?;
        let data = match self.cipher.as_mut() {
            Some(c) => c.seal(&plain),
            None => plain,
        };
        write_frame(&mut self.s, &data).await
    }

    pub async fn recv(&mut self) -> Result<Msg, String> {
        let data = read_frame(&mut self.s).await?;
        let plain = match self.cipher.as_mut() {
            Some(c) => c.open(&data)?,
            None => data,
        };
        serde_json::from_slice(&plain).map_err(|e| format!("непонятное сообщение: {e}"))
    }

    /// Ждёт сообщение; ошибку с той стороны превращает в Err.
    pub async fn expect(&mut self) -> Result<Msg, String> {
        match self.recv().await? {
            Msg::Err { code, msg } => Err(format!("{code}: {msg}")),
            m => Ok(m),
        }
    }
}

pub async fn connect(addr: SocketAddr) -> Result<Conn, String> {
    let s = tokio::time::timeout(Duration::from_secs(4), TcpStream::connect(addr)).await.map_err(|_| "устройство не отвечает".to_string())?.map_err(|e| e.to_string())?;
    Ok(Conn::new(s))
}

// ——— обнаружение ———

/// Маяк: «я здесь, приложение такое-то, TCP-порт такой-то». Ничего секретного.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Beacon {
    pub lansync: u32,
    pub app: String,
    pub id: String,
    pub name: String,
    pub port: u16,
    pub pairing: bool,
}

/// UDP-сокет на общем порту обнаружения. SO_REUSEADDR — чтобы несколько копий приложения
/// (или разных приложений на lansync) на одном компьютере слушали один порт.
pub fn discovery_socket(port: u16) -> Result<UdpSocket, String> {
    let s = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).map_err(|e| e.to_string())?;
    s.set_reuse_address(true).map_err(|e| e.to_string())?;
    s.set_broadcast(true).map_err(|e| e.to_string())?;
    s.set_nonblocking(true).map_err(|e| e.to_string())?;
    s.bind(&SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, port)).into()).map_err(|e| e.to_string())?;
    UdpSocket::from_std(s.into()).map_err(|e| e.to_string())
}

/// Куда слать маяк: общий широковещательный адрес и адрес каждой локальной сети отдельно
/// (на Windows 255.255.255.255 уходит только в одну сетевую карту).
pub fn broadcast_targets(port: u16) -> Vec<SocketAddr> {
    let mut out = vec![SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::BROADCAST, port))];
    if let Ok(ifs) = if_addrs::get_if_addrs() {
        for i in ifs {
            if let if_addrs::IfAddr::V4(v4) = i.addr {
                if v4.ip.is_loopback() {
                    continue;
                }
                let b = Ipv4Addr::from(u32::from(v4.ip) | !u32::from(v4.netmask));
                let a = SocketAddr::V4(SocketAddrV4::new(b, port));
                if !out.contains(&a) {
                    out.push(a);
                }
            }
        }
    }
    out.push(SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port)));
    out
}
