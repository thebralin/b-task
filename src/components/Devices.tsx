import { useCallback, useEffect, useState } from "react";
import { ArrowsClockwise, Desktop, Key, LinkBreak, Plus, WifiHigh, WifiSlash } from "@phosphor-icons/react";
import { lansync, type Conflict, type PeerStatus, type SyncStatus } from "../lib/lansync";
import { humanDate } from "../lib/date";
import { useStore } from "../store";

/** «только что», «5 мин назад», «вчера в 18:40». */
function ago(iso: string | null) {
  if (!iso) return "ещё не было";
  const d = new Date(iso);
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин назад`;
  if (min < 24 * 60) return `${Math.round(min / 60)} ч назад`;
  return `${humanDate(d.toISOString().slice(0, 10)).toLowerCase()} в ${d.toTimeString().slice(0, 5)}`;
}

const FIELD: Record<string, string> = {
  title: "название",
  name: "название",
  notes: "заметка",
  date: "дата",
  time: "время",
  duration: "длительность",
  priority: "приоритет",
  done: "готово",
  areaId: "сфера",
  projectId: "проект",
  tags: "теги",
  subtasks: "подзадачи",
  recurrence: "повтор",
  repeat: "повтор",
  remind: "напоминание",
  active: "включено",
  color: "цвет",
  plannedAt: "план дня",
  closedAt: "итог дня",
  note: "заметка дня",
};
const TABLE: Record<string, string> = { tasks: "Задача", reminders: "Напоминание", ideas: "Черновик", areas: "Сфера", projects: "Проект", tags: "Тег", sessions: "Фокус", daylogs: "День" };

function useValue() {
  const areas = useStore((s) => s.areas);
  const projects = useStore((s) => s.projects);
  return (field: string, v: unknown): string => {
    if (v === null || v === undefined || v === "") return "пусто";
    if (field === "done" || field === "active") return v ? "да" : "нет";
    if (field === "areaId") return areas.find((a) => a.id === v)?.name ?? "другая сфера";
    if (field === "projectId") return projects.find((p) => p.id === v)?.name ?? "другой проект";
    if (field === "date" && typeof v === "string") return humanDate(v);
    if (typeof v === "string" && (v.startsWith("[") || v.startsWith("{"))) {
      try {
        const x = JSON.parse(v);
        if (Array.isArray(x)) return x.length ? `${x.length} шт.` : "нет";
        return "задано";
      } catch {
        /* обычная строка */
      }
    }
    const s = String(v);
    return s.length > 60 ? `${s.slice(0, 60)}…` : s;
  };
}

export function Devices() {
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useStore((s) => s.toast);

  const load = useCallback(async () => {
    try {
      setSt(await lansync.status());
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);
  useEffect(() => {
    if (!lansync.available) return;
    void load();
    const un = lansync.onStatus(() => void load());
    const t = window.setInterval(() => void load(), 2000);
    return () => {
      un();
      clearInterval(t);
    };
  }, [load]);

  /** Команда с обновлением статуса и понятной ошибкой в тосте. */
  const run = async (f: () => Promise<unknown>, ok?: string) => {
    try {
      await f();
      if (ok) toast(ok);
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""));
    }
    void load();
  };

  if (!lansync.available) {
    return (
      <div className="sync">
        <p className="ai-legend">Синхронизация по локальной сети работает в приложении BTasks для Windows. В браузере данные живут только в этой вкладке.</p>
      </div>
    );
  }
  if (!st) return <div className="sync">{error ? <p className="ai-legend">Не запустилась: {error}</p> : <p className="ai-legend">Загружаю…</p>}</div>;

  return (
    <div className="sync">
      <label className="tgl">
        <input type="checkbox" checked={st.enabled} onChange={(e) => void run(() => lansync.setEnabled(e.target.checked))} />
        <i />
        <span>
          <b>Синхронизировать по локальной сети</b>
          <small>Ноутбук, ПК, планшет в одной Wi-Fi или проводной сети обмениваются задачами сами, пока оба включены. Без облака и аккаунтов, всё шифруется.</small>
        </span>
      </label>

      <div className={`ai-body ${st.enabled ? "" : "dim"}`}>
        <div className="sync-me">
          <Desktop size={18} weight="duotone" />
          <span>Это устройство:</span>
          <DeviceName name={st.name} onSave={(name) => void run(() => lansync.rename(name))} />
        </div>

        <h3>Мои устройства</h3>
        {st.peers.length ? (
          <div className="sync-peers">
            {st.peers.map((p) => (
              <PeerRow key={p.id} p={p} run={run} />
            ))}
          </div>
        ) : (
          <p className="ai-legend">Пока ни одного. Добавь второе устройство ниже — один раз, по коду.</p>
        )}
        {st.peers.some((p) => !p.hold) && (
          <button className="btn small" style={{ marginTop: 10 }} onClick={() => void run(() => lansync.syncNow())}>
            <ArrowsClockwise size={14} weight="bold" /> Синхронизировать сейчас
          </button>
        )}

        <h3>Добавить устройство</h3>
        <Pairing st={st} run={run} />

        {st.conflicts.length > 0 && (
          <>
            <h3>Расхождения</h3>
            <p className="ai-legend">
              Одно и то же меняли на двух устройствах, пока они не видели друг друга. Оставлена более поздняя правка — проверь и, если нужно, верни другую.
            </p>
            <div className="sync-conf">
              {st.conflicts.map((c) => (
                <ConflictRow key={c.id} c={c} run={run} />
              ))}
            </div>
          </>
        )}

        <p className="hint" style={{ marginTop: 18 }}>
          При первом включении Windows спросит, пускать ли BTasks в сеть, — разреши для <b>частных сетей</b>. Синхронизируются задачи, сферы, напоминания, черновики и история; тема и доступ для ИИ у каждого устройства свои.
        </p>
      </div>
    </div>
  );
}

function DeviceName({ name, onSave }: { name: string; onSave: (n: string) => void }) {
  const [v, setV] = useState(name);
  useEffect(() => setV(name), [name]);
  const save = () => v.trim() && v.trim() !== name && onSave(v.trim());
  return <input className="inp small sync-name" value={v} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />;
}

type Run = (f: () => Promise<unknown>, ok?: string) => Promise<void>;

function PeerRow({ p, run }: { p: PeerStatus; run: Run }) {
  const [sure, setSure] = useState(false);
  const status = p.syncing ? "синхронизируется…" : p.error ? p.error : p.online ? `в сети · обмен ${ago(p.lastSync)}` : `не в сети · последний обмен ${ago(p.lastSync)}`;
  return (
    <div className={`sync-peer ${p.online ? "on" : ""}`}>
      <div className="sync-peer-row">
        {p.online ? <WifiHigh size={18} weight="bold" className="ico" /> : <WifiSlash size={18} weight="bold" className="ico" />}
        <div className="body">
          <b>{p.name}</b>
          <small className={p.error ? "err" : ""}>{status}</small>
        </div>
        {sure ? (
          <span className="row" style={{ gap: 6 }}>
            <button className="btn small danger" onClick={() => void run(() => lansync.unpair(p.id), `«${p.name}» отвязано`)}>
              Отвязать
            </button>
            <button className="btn small" onClick={() => setSure(false)}>
              Нет
            </button>
          </span>
        ) : (
          <button className="icon-btn" title="Отвязать устройство" onClick={() => setSure(true)}>
            <LinkBreak size={16} weight="bold" />
          </button>
        )}
      </div>
      {p.hold && <Adopt p={p} run={run} />}
    </div>
  );
}

/** Сразу после сопряжения: что делать с задачами, которые уже есть на этом устройстве. */
function Adopt({ p, run }: { p: PeerStatus; run: Run }) {
  const [replace, setReplace] = useState(false);
  return (
    <div className="sync-adopt">
      <b>Сопряжено. Что сделать с данными?</b>
      <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button className="btn small primary" onClick={() => void run(() => lansync.adopt(p.id, false), "Данные объединены")}>
          Объединить
        </button>
        {replace ? (
          <>
            <button
              className="btn small danger"
              onClick={() =>
                void run(async () => {
                  await lansync.adopt(p.id, true);
                  location.reload();
                })
              }
            >
              Да, стереть здесь и взять с «{p.name}»
            </button>
            <button className="btn small" onClick={() => setReplace(false)}>
              Отмена
            </button>
          </>
        ) : (
          <button className="btn small" onClick={() => setReplace(true)}>
            Заменить данными «{p.name}»
          </button>
        )}
      </div>
      <small>
        {replace
          ? "Задачи, сферы, напоминания и черновики этого устройства удалятся, вместо них придут данные с другого. Отменить нельзя — сначала можно сделать экспорт на вкладке «Основное»."
          : "«Объединить» — сложить задачи обоих устройств. «Заменить» — если здесь только примеры или старая копия."}
      </small>
    </div>
  );
}

function Pairing({ st, run }: { st: SyncStatus; run: Run }) {
  const [mode, setMode] = useState<"show" | "enter" | null>(st.pairing ? "show" : null);
  const [target, setTarget] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (st.pairing) setMode("show");
  }, [st.pairing]);

  if (mode === "show" && st.pairing) {
    const m = Math.floor(st.pairing.secondsLeft / 60);
    const s = String(st.pairing.secondsLeft % 60).padStart(2, "0");
    return (
      <div className="sync-pair">
        <div className="sync-code">{st.pairing.code.replace(/(\d{3})(\d{3})/, "$1 $2")}</div>
        <p className="ai-legend">
          На другом устройстве: <b>Настройки → Устройства → Ввести код</b>, выбери «{st.name}» и введи эти цифры. Код действует ещё {m}:{s}.
        </p>
        <button
          className="btn small"
          onClick={() => {
            setMode(null);
            void run(() => lansync.pairCancel());
          }}
        >
          Отмена
        </button>
      </div>
    );
  }

  if (mode === "enter") {
    const pairing = st.nearby.filter((n) => n.pairing);
    const others = st.nearby.filter((n) => !n.pairing);
    const join = async () => {
      setBusy(true);
      await run(async () => {
        const p = await lansync.pairJoin(target, code);
        setMode(null);
        setCode("");
        setTarget("");
        return p;
      }, "Сопряжено");
      setBusy(false);
    };
    return (
      <div className="sync-pair">
        <div className="sync-near">
          {pairing.map((n) => (
            <button key={n.id} className={`chip btnlike ${target === n.id ? "on" : ""}`} onClick={() => setTarget(n.id)}>
              <Desktop size={13} weight="bold" /> {n.name}
            </button>
          ))}
          {others.map((n) => (
            <span key={n.id} className="chip plain" title="Нажми там «Показать код»">
              <Desktop size={13} weight="bold" /> {n.name} — не ждёт
            </span>
          ))}
          {!st.nearby.length && <span className="ai-legend">Ищу устройства в сети… На другом нажми «Показать код».</span>}
        </div>
        <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          <input className="inp small" style={{ width: 190 }} placeholder="или адрес: 192.168.1.20" value={pairing.some((n) => n.id === target) ? "" : target} onChange={(e) => setTarget(e.target.value)} />
          <input
            className="inp small sync-code-inp"
            inputMode="numeric"
            placeholder="код"
            maxLength={7}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))}
            onKeyDown={(e) => e.key === "Enter" && target && code.replace(/\D/g, "").length === 6 && void join()}
          />
          <button className="btn small primary" disabled={busy || !target || code.replace(/\D/g, "").length !== 6} onClick={() => void join()}>
            {busy ? "Подключаю…" : "Подключить"}
          </button>
          <button className="btn small" onClick={() => setMode(null)}>
            Отмена
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
      <button className="btn small" onClick={() => void run(async () => (await lansync.pairHost(), setMode("show")))}>
        <Key size={14} weight="bold" /> Показать код на этом
      </button>
      <button
        className="btn small"
        onClick={() => {
          setMode("enter");
          if (!st.enabled) void run(() => lansync.setEnabled(true));
        }}
      >
        <Plus size={14} weight="bold" /> Ввести код с другого
      </button>
    </div>
  );
}

function ConflictRow({ c, run }: { c: Conflict; run: Run }) {
  const value = useValue();
  const what = `${TABLE[c.table] ?? c.table} «${c.title}»`;
  if (c.field === "_del") {
    return (
      <div className="sync-c">
        <div>
          <b>{what}</b>
          <small>
            Удалено на «{c.peer}», но потом его меняли — оставил.
          </small>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn small" onClick={() => void run(() => lansync.resolve(c.id, false))}>
            Оставить
          </button>
          <button className="btn small danger" onClick={() => void run(() => lansync.resolve(c.id, true), "Удалено")}>
            Удалить
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="sync-c">
      <div>
        <b>{what}</b>
        <small>
          {FIELD[c.field] ?? c.field}: оставлено <i>{value(c.field, c.kept)}</i>, другая версия — <i>{value(c.field, c.lost)}</i>. Обмен с «{c.peer}», {ago(c.at)}
        </small>
      </div>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn small" onClick={() => void run(() => lansync.resolve(c.id, false))}>
          Так и оставить
        </button>
        <button className="btn small" onClick={() => void run(() => lansync.resolve(c.id, true), "Вернул")}>
          Вернуть другое
        </button>
      </div>
    </div>
  );
}
