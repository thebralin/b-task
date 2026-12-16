//! Криптография lansync.
//!
//! Сопряжение — SPAKE2 по 6-значному коду: из короткого кода получается общий 256-битный ключ,
//! а подслушавший или подменивший трафик может проверить только одну догадку за попытку
//! (перебрать миллион кодов офлайн нельзя). Обе стороны подтверждают ключ HMAC-ом от всей переписки.
//!
//! Сеанс — ChaCha20-Poly1305 с ключами, выведенными через HKDF из постоянного ключа пары
//! и двух свежих случайных чисел. Знать постоянный ключ = доказать, что ты то самое устройство;
//! свежие числа не дают проиграть старую запись трафика заново.

use base64::{engine::general_purpose::STANDARD, Engine};
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use rand::{Rng, RngCore};
use sha2::{Digest, Sha256};
use spake2::{Ed25519Group, Identity, Password, Spake2};

pub fn random_bytes(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut b);
    b
}

pub fn random_hex(n: usize) -> String {
    random_bytes(n).iter().map(|b| format!("{b:02x}")).collect()
}

/// Код сопряжения: 6 цифр, ведущие нули сохраняются.
pub fn pairing_code() -> String {
    format!("{:06}", rand::thread_rng().gen_range(0..1_000_000))
}

pub fn b64(b: &[u8]) -> String {
    STANDARD.encode(b)
}

pub fn unb64(s: &str) -> Result<Vec<u8>, String> {
    STANDARD.decode(s).map_err(|e| e.to_string())
}

fn hkdf(ikm: &[u8], salt: &[u8], info: &[u8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    Hkdf::<Sha256>::new(Some(salt), ikm).expand(info, &mut out).expect("32 байта HKDF всегда помещаются");
    out
}

fn hmac(key: &[u8], parts: &[&[u8]]) -> Vec<u8> {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("HMAC принимает ключ любой длины");
    for p in parts {
        m.update(p);
    }
    m.finalize().into_bytes().to_vec()
}

/// Сравнение без утечки по времени.
fn eq_ct(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

const ID_HOST: &[u8] = b"lansync-host";
const ID_JOIN: &[u8] = b"lansync-join";

/// Одна сторона SPAKE2 в процессе.
pub struct Pake {
    state: Spake2<Ed25519Group>,
    pub msg: Vec<u8>,
    host: bool,
}

impl Pake {
    /// Устройство, которое показывает код.
    pub fn host(code: &str) -> Self {
        let (state, msg) = Spake2::<Ed25519Group>::start_a(&Password::new(code.as_bytes()), &Identity::new(ID_HOST), &Identity::new(ID_JOIN));
        Pake { state, msg, host: true }
    }

    /// Устройство, на котором код вводят.
    pub fn join(code: &str) -> Self {
        let (state, msg) = Spake2::<Ed25519Group>::start_b(&Password::new(code.as_bytes()), &Identity::new(ID_HOST), &Identity::new(ID_JOIN));
        Pake { state, msg, host: false }
    }

    /// Завершает обмен. Возвращает материал для подтверждений и постоянного ключа.
    pub fn finish(self, their_msg: &[u8], app: &str, host_id: &str, join_id: &str) -> Result<Paired, String> {
        let k = self.state.finish(their_msg).map_err(|_| "повреждённое сообщение сопряжения".to_string())?;
        let (msg_a, msg_b): (&[u8], &[u8]) = if self.host { (&self.msg, their_msg) } else { (their_msg, &self.msg) };
        let mut h = Sha256::new();
        for part in [app.as_bytes(), host_id.as_bytes(), join_id.as_bytes(), msg_a, msg_b] {
            h.update((part.len() as u32).to_be_bytes());
            h.update(part);
        }
        Ok(Paired { k, transcript: h.finalize().to_vec() })
    }
}

pub struct Paired {
    k: Vec<u8>,
    transcript: Vec<u8>,
}

impl Paired {
    pub fn host_confirm(&self) -> Vec<u8> {
        hmac(&self.k, &[b"host", &self.transcript])
    }
    pub fn join_confirm(&self) -> Vec<u8> {
        hmac(&self.k, &[b"join", &self.transcript])
    }
    pub fn check(expected: &[u8], got: &[u8]) -> bool {
        eq_ct(expected, got)
    }
    /// Постоянный ключ пары — хранится на обоих устройствах.
    pub fn long_term_key(&self) -> Vec<u8> {
        hkdf(&self.k, &self.transcript, b"lansync v1 pair key").to_vec()
    }
}

/// Шифр одного сеанса: свой ключ и счётчик на каждое направление.
pub struct Cipher {
    send: ChaCha20Poly1305,
    recv: ChaCha20Poly1305,
    sn: u64,
    rn: u64,
}

impl Cipher {
    /// `initiator` — сторона, открывшая соединение.
    pub fn new(key: &[u8], nonce_client: &[u8], nonce_server: &[u8], client_id: &str, server_id: &str, initiator: bool) -> Self {
        let mut salt = nonce_client.to_vec();
        salt.extend_from_slice(nonce_server);
        let c2s = hkdf(key, &salt, format!("lansync v1 c2s {client_id} {server_id}").as_bytes());
        let s2c = hkdf(key, &salt, format!("lansync v1 s2c {client_id} {server_id}").as_bytes());
        let (send, recv) = if initiator { (c2s, s2c) } else { (s2c, c2s) };
        Cipher { send: ChaCha20Poly1305::new(Key::from_slice(&send)), recv: ChaCha20Poly1305::new(Key::from_slice(&recv)), sn: 0, rn: 0 }
    }

    fn nonce(n: u64) -> [u8; 12] {
        let mut b = [0u8; 12];
        b[4..].copy_from_slice(&n.to_be_bytes());
        b
    }

    pub fn seal(&mut self, plain: &[u8]) -> Vec<u8> {
        let n = Self::nonce(self.sn);
        self.sn += 1;
        self.send.encrypt(Nonce::from_slice(&n), plain).expect("шифрование в памяти не падает")
    }

    pub fn open(&mut self, data: &[u8]) -> Result<Vec<u8>, String> {
        let n = Self::nonce(self.rn);
        self.rn += 1;
        self.recv.decrypt(Nonce::from_slice(&n), data).map_err(|_| "не удалось расшифровать: другой ключ или подмена".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(host_code: &str, join_code: &str) -> (Paired, Paired) {
        let h = Pake::host(host_code);
        let j = Pake::join(join_code);
        let (hm, jm) = (h.msg.clone(), j.msg.clone());
        (h.finish(&jm, "app", "H", "J").unwrap(), j.finish(&hm, "app", "H", "J").unwrap())
    }

    #[test]
    fn same_code_same_key() {
        let (h, j) = pair("123456", "123456");
        assert!(Paired::check(&h.host_confirm(), &j.host_confirm()));
        assert!(Paired::check(&h.join_confirm(), &j.join_confirm()));
        assert_eq!(h.long_term_key(), j.long_term_key());
    }

    #[test]
    fn wrong_code_fails_confirmation() {
        let (h, j) = pair("123456", "123457");
        assert!(!Paired::check(&h.host_confirm(), &j.host_confirm()));
    }

    #[test]
    fn session_roundtrip_and_tamper() {
        let key = random_bytes(32);
        let (nc, ns) = (random_bytes(32), random_bytes(32));
        let mut c = Cipher::new(&key, &nc, &ns, "C", "S", true);
        let mut s = Cipher::new(&key, &nc, &ns, "C", "S", false);
        let x = c.seal(b"hello");
        assert_eq!(s.open(&x).unwrap(), b"hello");
        let y = s.seal(b"back");
        assert_eq!(c.open(&y).unwrap(), b"back");
        let mut z = c.seal(b"again");
        z[0] ^= 1;
        assert!(s.open(&z).is_err());
        // Чужой ключ не открывает.
        let mut other = Cipher::new(&random_bytes(32), &nc, &ns, "C", "S", false);
        assert!(other.open(&c.seal(b"x")).is_err());
    }
}
