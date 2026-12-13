import { useMemo, useState } from "react";
import { Bell, BellSlash, CaretDown, Trash } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import type { Reminder, ReminderRepeat } from "../lib/types";
import { DOW_SHORT, humanDate, isoDow, today } from "../lib/date";
import { describeRepeat, nowStamp, occurrencesOn, stampDate, stampTime } from "../lib/reminders";
import { useStore } from "../store";
import { Art, Mark, SmartInput } from "./bits";

const KINDS: [ReminderRepeat["kind"] | "", string][] = [
  ["", "Один раз"],
  ["daily", "По дням"],
  ["weekdays", "По будням"],
  ["weekly", "По неделям"],
  ["monthly", "По месяцам"],
  ["yearly", "По годам"],
  ["hourly", "Каждые N часов"],
];

/** Когда сработает: «Сегодня, 18:30», «пт, 19 декабря, 10:00». */
const whenLabel = (r: Reminder) => {
  const at = r.snoozeAt && (!r.nextAt || r.snoozeAt < r.nextAt) ? r.snoozeAt : r.nextAt;
  if (!at) return r.lastAt ? `Было ${humanDate(stampDate(r.lastAt)).toLowerCase()} в ${stampTime(r.lastAt)}` : "Не запланировано";
  return `${humanDate(stampDate(at))}, ${stampTime(at)}${at === r.snoozeAt ? " (отложено)" : ""}`;
};

export function RemindersView() {
  const reminders = useStore((s) => s.reminders);
  const { addReminderFromText, toast } = useStore.getState();
  const [open, setOpen] = useState<string | null>(null);
  const [showOff, setShowOff] = useState(false);

  const { soon, later, repeating, off } = useMemo(() => {
    const t0 = today();
    const on = reminders.filter((r) => r.active).sort((a, b) => (a.snoozeAt ?? a.nextAt ?? "9").localeCompare(b.snoozeAt ?? b.nextAt ?? "9"));
    const next = (r: Reminder) => stampDate(r.snoozeAt ?? r.nextAt ?? "9999");
    return {
      soon: on.filter((r) => next(r) <= t0),
      later: on.filter((r) => next(r) > t0 && !r.repeat),
      repeating: on.filter((r) => next(r) > t0 && r.repeat),
      off: reminders.filter((r) => !r.active).sort((a, b) => (b.lastAt ?? b.createdAt).localeCompare(a.lastAt ?? a.createdAt)),
    };
  }, [reminders]);

  const list = (items: Reminder[]) => (
    <AnimatePresence initial={false}>
      {items.map((r) => (
        <motion.div key={r.id} layout="position" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 24, transition: { duration: 0.16 } }}>
          <ReminderRow r={r} open={open === r.id} onOpen={() => setOpen(open === r.id ? null : r.id)} />
        </motion.div>
      ))}
    </AnimatePresence>
  );

  return (
    <div className="page">
      <div className="page-in">
        <div className="page-head">
          <div>
            <h1>Напоминания</h1>
            <div className="sub">Разовые и повторяющиеся. Срабатывают, пока BTasks открыт или свёрнут в трей</div>
          </div>
        </div>
        <SmartInput
          placeholder="«завтра в 9 позвонить маме», «каждые 2 часа с 10 до 18 вода»"
          onSubmit={(text) => {
            const r = addReminderFromText(text);
            if (r) toast(r.nextAt ? `Напомню ${humanDate(stampDate(r.nextAt)).toLowerCase()} в ${stampTime(r.nextAt)}` : "Это время уже прошло");
          }}
        />
        <div className="hint">
          Понимает: <b>завтра</b>, <b>в пятницу в 19</b>, <b>15 января</b>, <b>каждый день</b>, <b>по будням</b>, <b>каждую среду</b>, <b>каждый месяц</b>, <b>каждый год</b>, <b>каждые 2 часа с 9 до 18</b>
        </div>

        {soon.length > 0 && (
          <section>
            <div className="group-h">
              Сегодня <span className="n">{soon.length}</span>
            </div>
            {list(soon)}
          </section>
        )}
        {later.length > 0 && (
          <section>
            <div className="group-h">
              Впереди <span className="n">{later.length}</span>
            </div>
            {list(later)}
          </section>
        )}
        {repeating.length > 0 && (
          <section>
            <div className="group-h">
              Повторяются <span className="n">{repeating.length}</span>
            </div>
            {list(repeating)}
          </section>
        )}
        {!soon.length && !later.length && !repeating.length && (
          <div className="empty">
            <Art kind="clear" />
            <b>Напоминаний нет</b>
            Напиши в поле выше, о чём и когда напомнить. Можно с повтором.
          </div>
        )}
        {off.length > 0 && (
          <section>
            <div className="group-h">
              <button className="link" style={{ display: "flex", alignItems: "center", gap: 6, color: "inherit", fontWeight: 700 }} onClick={() => setShowOff(!showOff)}>
                <motion.span animate={{ rotate: showOff ? 0 : -90 }} style={{ display: "grid" }}>
                  <CaretDown size={12} weight="bold" />
                </motion.span>
                Выключенные и прошедшие
              </button>
              <span className="n">{off.length}</span>
            </div>
            {showOff && list(off)}
          </section>
        )}
      </div>
    </div>
  );
}

function ReminderRow({ r, open, onOpen }: { r: Reminder; open: boolean; onOpen: () => void }) {
  const area = useStore((s) => s.areas.find((a) => a.id === r.areaId));
  const { updateReminder } = useStore.getState();
  return (
    <div className={`rem ${r.active ? "" : "off"} ${open ? "open" : ""}`}>
      <div className="rem-row" onClick={onOpen}>
        <button
          className={`rem-bell ${r.active ? "on" : ""}`}
          title={r.active ? "Выключить" : "Включить"}
          onClick={(e) => {
            e.stopPropagation();
            updateReminder(r.id, { active: !r.active });
          }}
        >
          {r.active ? <Bell size={16} weight="fill" /> : <BellSlash size={16} weight="bold" />}
        </button>
        <div className="body">
          <span className="title">{r.title}</span>
          <div className="meta">
            <span>{whenLabel(r)}</span>
            <span>{describeRepeat(r.repeat)}</span>
            {area && (
              <span>
                <Mark area={area} size={9} />
                {area.name}
              </span>
            )}
          </div>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: "hidden" }}>
            <ReminderEditor r={r} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ReminderEditor({ r }: { r: Reminder }) {
  const areas = useStore((s) => s.areas);
  const { updateReminder, deleteReminder } = useStore.getState();
  const up = (patch: Partial<Reminder>) => updateReminder(r.id, patch);
  const rep = r.repeat;
  const setRep = (next: ReminderRepeat | null) => up({ repeat: next });
  const days = rep?.days ?? [];
  return (
    <div className="rem-edit">
      <div className="field" style={{ marginTop: 4 }}>
        <label>Текст</label>
        <input className="inp" style={{ width: "100%" }} value={r.title} onChange={(e) => up({ title: e.target.value })} />
      </div>
      <div className="field">
        <label>{rep ? "Начиная с" : "Когда"}</label>
        <div className="row">
          <input className="inp" type="date" value={r.date} onChange={(e) => e.target.value && up({ date: e.target.value })} />
          <input className="inp" type="time" value={r.time} onChange={(e) => e.target.value && up({ time: e.target.value })} />
          {rep?.kind === "hourly" && (
            <>
              <span style={{ color: "var(--ink-3)", fontSize: 13 }}>до</span>
              <input className="inp" type="time" value={rep.until ?? ""} onChange={(e) => setRep({ ...rep, until: e.target.value || null })} />
            </>
          )}
        </div>
      </div>
      <div className="field">
        <label>Повтор</label>
        <div className="row">
          <select
            className="inp"
            value={rep?.kind ?? ""}
            onChange={(e) => {
              const k = e.target.value as ReminderRepeat["kind"] | "";
              if (!k) return setRep(null);
              setRep({ kind: k, interval: k === "hourly" ? 2 : 1, days: k === "weekly" ? [isoDow(r.date)] : undefined, until: k === "hourly" ? "20:00" : undefined });
            }}
          >
            {KINDS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          {rep && rep.kind !== "weekdays" && (
            <>
              <span style={{ color: "var(--ink-3)", fontSize: 13 }}>каждые</span>
              <input className="inp" type="number" min={1} max={99} style={{ width: 58 }} value={rep.interval} onChange={(e) => setRep({ ...rep, interval: Math.max(1, Number(e.target.value) || 1) })} />
              <span style={{ color: "var(--ink-3)", fontSize: 13 }}>{{ daily: "дн.", weekly: "нед.", monthly: "мес.", yearly: "г.", hourly: "ч" }[rep.kind as "daily"]}</span>
            </>
          )}
        </div>
        {(rep?.kind === "weekly" || rep?.kind === "hourly") && (
          <div className="days" style={{ marginTop: 8 }}>
            {DOW_SHORT.map((d, i) => {
              const on = days.includes(i + 1);
              return (
                <button key={d} className={on ? "on" : ""} onClick={() => setRep({ ...rep, days: on ? days.filter((x) => x !== i + 1) : [...days, i + 1].sort() })}>
                  {d}
                </button>
              );
            })}
          </div>
        )}
        {rep?.kind === "hourly" && !days.length && <div style={{ fontSize: 12.5, color: "var(--ink-3)", marginTop: 6 }}>Дни не выбраны — каждый день.</div>}
      </div>
      <div className="field">
        <label>Сфера</label>
        <select className="inp" value={r.areaId ?? ""} onChange={(e) => up({ areaId: e.target.value || null })}>
          <option value="">Без сферы</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label>Подробности для уведомления</label>
        <input className="inp" style={{ width: "100%" }} value={r.notes} placeholder="Необязательно" onChange={(e) => up({ notes: e.target.value })} />
      </div>
      <div className="field row" style={{ justifyContent: "flex-end" }}>
        <button className="btn danger small" onClick={() => deleteReminder(r.id)}>
          <Trash size={14} weight="bold" /> Удалить
        </button>
      </div>
    </div>
  );
}

/** Строка на экране «Сегодня»: что ещё напомнит до конца дня. */
export function TodayReminders() {
  const reminders = useStore((s) => s.reminders);
  const setView = useStore((s) => s.setView);
  const t0 = today();
  const now = nowStamp();
  const items = reminders
    .filter((r) => r.active)
    .flatMap((r) => occurrencesOn(r, t0).map((at) => ({ r, at })))
    .filter((x) => x.at >= now)
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(0, 8);
  if (!items.length) return null;
  return (
    <div className="today-rem">
      <Bell size={14} weight="fill" />
      {items.map(({ r, at }) => (
        <button key={r.id + at} className="chip plain btnlike" onClick={() => setView({ kind: "reminders" })}>
          <b>{stampTime(at)}</b> {r.title}
        </button>
      ))}
    </div>
  );
}
