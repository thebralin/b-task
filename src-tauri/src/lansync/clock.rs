//! Гибридные логические часы (HLC): время стены + счётчик + id устройства.
//!
//! Метка — строка «0001734567890123-000042-a1b2c3d4e5f6», которую можно сравнивать как текст:
//! сначала миллисекунды, потом счётчик, потом устройство (чтобы у равных меток был детерминированный победитель).
//! Увидев чужую метку из будущего, часы подтягиваются к ней, поэтому любая следующая своя правка
//! окажется «позже» всего, что устройство уже видело, даже если системные часы немного отстают.

use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug)]
pub struct Hlc {
    ms: u64,
    c: u32,
    device: String,
}

fn wall_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Разбирает метку на (мс, счётчик). Чужие кривые метки считаем нулевыми.
pub fn parse(stamp: &str) -> (u64, u32) {
    let mut it = stamp.splitn(3, '-');
    let ms = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
    let c = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
    (ms, c)
}

/// Устройство, поставившее метку.
pub fn device_of(stamp: &str) -> &str {
    stamp.splitn(3, '-').nth(2).unwrap_or("")
}

impl Hlc {
    pub fn new(device: &str, last: &str) -> Self {
        let (ms, c) = parse(last);
        Hlc { ms, c, device: device.to_string() }
    }

    /// Новая метка для своей правки.
    pub fn tick(&mut self) -> String {
        let now = wall_ms();
        if now > self.ms {
            self.ms = now;
            self.c = 0;
        } else {
            self.c += 1;
        }
        self.current()
    }

    /// Учесть чужую метку: следующие свои будут позже неё.
    pub fn observe(&mut self, stamp: &str) {
        let (ms, c) = parse(stamp);
        if (ms, c) > (self.ms, self.c) {
            self.ms = ms;
            self.c = c;
        }
    }

    pub fn current(&self) -> String {
        format!("{:016}-{:06}-{}", self.ms, self.c, self.device)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monotonic_and_observes_future() {
        let mut a = Hlc::new("aaa", "");
        let t1 = a.tick();
        let t2 = a.tick();
        assert!(t2 > t1);
        let future = format!("{:016}-{:06}-zzz", wall_ms() + 60_000, 5);
        a.observe(&future);
        let t3 = a.tick();
        assert!(t3 > future, "{t3} should be after {future}");
        assert_eq!(device_of(&t3), "aaa");
    }
}
