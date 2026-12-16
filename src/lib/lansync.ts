/**
 * Синхронизация по локальной сети: обёртки над командами Rust-модуля src-tauri/src/lansync.
 * В браузере её нет — всё возвращает «недоступно».
 */
import { isTauri, listen } from "./platform";

export interface PeerStatus {
  id: string;
  name: string;
  online: boolean;
  addr: string | null;
  lastSync: string | null;
  syncing: boolean;
  error: string | null;
  hold: boolean; // только что сопряжено: ждёт выбора «объединить / заменить»
}

export interface Conflict {
  id: number;
  table: string;
  rowId: string;
  field: string; // "_del" — спор удаления с правкой
  title: string;
  kept: unknown;
  lost: unknown;
  peer: string;
  at: string;
}

export interface SyncStatus {
  enabled: boolean;
  id: string;
  name: string;
  port: number;
  peers: PeerStatus[];
  nearby: { id: string; name: string; addr: string; pairing: boolean }[];
  pairing: { code: string; secondsLeft: number } | null;
  conflicts: Conflict[];
}

export interface Applied {
  peer: string;
  rows: number;
  tables: string[];
  conflicts: number;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/**
 * Браузер с ?demo: правдоподобная имитация, чтобы посмотреть экран «Устройства» без двух компьютеров.
 * Ничего никуда не отправляет.
 */
const demo = !isTauri && typeof location !== "undefined" && new URLSearchParams(location.search).has("demo");
const fake: SyncStatus = {
  enabled: true,
  id: "demo-pc",
  name: "ПК",
  port: 47812,
  peers: [{ id: "demo-laptop", name: "Ноутбук", online: true, addr: "192.168.1.24:47812", lastSync: new Date(Date.now() - 120000).toISOString(), syncing: false, error: null, hold: false }],
  nearby: [{ id: "demo-tab", name: "Планшет", addr: "192.168.1.31:47812", pairing: true }],
  pairing: null,
  conflicts: [
    { id: 1, table: "tasks", rowId: "x", field: "time", title: "Стоматолог", kept: "17:30", lost: "17:00", peer: "Ноутбук", at: new Date(Date.now() - 600000).toISOString() },
    { id: 2, table: "tasks", rowId: "y", field: "_del", title: "Позвонить мастеру", kept: false, lost: true, peer: "Ноутбук", at: new Date(Date.now() - 900000).toISOString() },
  ],
};
const ok = <T,>(f: () => T) => new Promise<T>((r) => setTimeout(() => r(f()), 250));
const demoApi = {
  status: () => ok(() => structuredClone(fake)),
  setEnabled: (on: boolean) => ok(() => void (fake.enabled = on)),
  rename: (name: string) => ok(() => void (fake.name = name)),
  pairHost: () => ok(() => (fake.pairing = { code: "482915", secondsLeft: 300 })),
  pairCancel: () => ok(() => void (fake.pairing = null)),
  pairJoin: (target: string) =>
    ok(() => {
      const n = fake.nearby.find((x) => x.id === target);
      const p: PeerStatus = { id: target, name: n?.name ?? target, online: true, addr: n?.addr ?? target, lastSync: null, syncing: false, error: null, hold: true };
      fake.nearby = fake.nearby.filter((x) => x.id !== target);
      fake.peers.push(p);
      return p;
    }),
  adopt: (peer: string) => ok(() => (fake.peers = fake.peers.map((p) => (p.id === peer ? { ...p, hold: false, lastSync: new Date().toISOString() } : p))).length),
  unpair: (peer: string) => ok(() => void (fake.peers = fake.peers.filter((p) => p.id !== peer))),
  syncNow: () => ok(() => void (fake.peers = fake.peers.map((p) => ({ ...p, lastSync: new Date().toISOString() })))),
  resolve: (id: number) => ok(() => void (fake.conflicts = fake.conflicts.filter((c) => c.id !== id))),
};

export const lansync = demo
  ? { available: true, init: () => Promise.resolve(), ...demoApi, onStatus: () => () => {}, onApplied: () => () => {} }
  : {
  available: isTauri,
  init: () => (isTauri ? call<void>("lansync_init") : Promise.resolve()),
  status: () => call<SyncStatus>("lansync_status"),
  setEnabled: (on: boolean) => call<void>("lansync_set_enabled", { on }),
  rename: (name: string) => call<void>("lansync_rename", { name }),
  pairHost: () => call<{ code: string; secondsLeft: number }>("lansync_pair_host"),
  pairCancel: () => call<void>("lansync_pair_cancel"),
  pairJoin: (target: string, code: string) => call<PeerStatus>("lansync_pair_join", { target, code }),
  adopt: (peer: string, replace: boolean) => call<number>("lansync_adopt", { peer, replace }),
  unpair: (peer: string) => call<void>("lansync_unpair", { peer }),
  syncNow: () => call<void>("lansync_sync_now"),
  resolve: (id: number, restore: boolean) => call<void>("lansync_resolve", { id, restore }),
  onStatus: (cb: () => void) => listen<null>("lansync://status", cb),
  onApplied: (cb: (a: Applied) => void) => listen<Applied>("lansync://applied", cb),
};
