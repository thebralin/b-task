import { useMemo, useState } from "react";
import { MagicWand, MoonStars, Trash, X } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import type { Task } from "../lib/types";
import { addDays, humanDate, humanDuration, nowMin, plural, today, ymd } from "../lib/date";
import { byPlan, streak, useStore } from "../store";
import { Check, Mark } from "./bits";
import { Scrim } from "./Overlays";

const slide = {
  initial: { opacity: 0, x: 28 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -28, transition: { duration: 0.14 } },
  transition: { type: "spring" as const, stiffness: 420, damping: 34 },
};

function Steps({ n, i }: { n: number; i: number }) {
  return (
    <div className="steps" aria-label={`Шаг ${i + 1} из ${n}`}>
      {Array.from({ length: n }, (_, k) => (
        <i key={k} className={k === i ? "on" : ""} />
      ))}
    </div>
  );
}

/** Строка «куда деть задачу»: решение применяется сразу, строка остаётся на месте. */
function Decide({ task, options }: { task: Task; options: [string, Partial<Task>][] }) {
  const { updateTask, deleteTask } = useStore.getState();
  const area = useStore((s) => s.areas.find((a) => a.id === task.areaId));
  const exists = useStore((s) => s.tasks.some((t) => t.id === task.id));
  const live = useStore((s) => s.tasks.find((t) => t.id === task.id)) ?? task;
  return (
    <div className={`rit-row ${exists ? "" : "gone"}`}>
      <Mark area={area} />
      <div className="t">
        {task.title}
        <small>{task.date ? `было на ${humanDate(task.date).toLowerCase()}` : "без даты"}</small>
      </div>
      {exists &&
        options.map(([label, patch]) => (
          <button key={label} className={`chip plain btnlike ${"date" in patch && live.date === patch.date ? "on" : ""}`} onClick={() => updateTask(task.id, patch)}>
            {label}
          </button>
        ))}
      {exists ? (
        <button className="icon-btn" title="Удалить" onClick={() => deleteTask(task.id)}>
          <Trash size={15} weight="bold" />
        </button>
      ) : (
        <span style={{ color: "var(--ink-3)", fontSize: 13 }}>удалена</span>
      )}
    </div>
  );
}

function Morning({ close }: { close: () => void }) {
  const tasks = useStore((s) => s.tasks);
  const st = useStore((s) => s.settings);
  const { updateTask, autoSchedule, saveLog, setCal, toast } = useStore.getState();
  const t0 = today();
  // Список хвостов фиксируем при открытии, чтобы строки не прыгали после решения.
  const [tails] = useState(() => tasks.filter((t) => !t.done && t.date && t.date < t0).sort(byPlan));
  const [pool] = useState(() =>
    tasks
      .filter((t) => !t.done && (!t.date || t.date <= t0))
      .sort((a, b) => Number(b.date === t0) - Number(a.date === t0) || byPlan(a, b))
      .slice(0, 40),
  );
  const [step, setStep] = useState(tails.length ? 0 : 1);
  const n = tails.length ? 2 : 1;

  const mine = tasks.filter((t) => !t.done && t.date === t0);
  const planned = mine.reduce((a, t) => a + (t.duration ?? 30), 0);
  const free = Math.max(60, st.dayEnd * 60 - Math.max(st.dayStart * 60, nowMin()));
  const loose = mine.filter((t) => !t.time).length;

  const finish = (auto: boolean) => {
    const placed = auto ? autoSchedule(t0) : 0;
    saveLog(t0, { plannedAt: new Date().toISOString() });
    close();
    setCal("day", t0);
    toast(auto ? (placed ? `День собран, расставлено задач: ${placed}` : "День собран") : "День собран. Перетащи задачи на время");
  };

  return (
    <div className="dialog">
      <div className="dialog-head">
        <div style={{ flex: 1 }}>
          <h2>{step === 0 ? "Сначала хвосты" : "Что берём на сегодня"}</h2>
          <p>{step === 0 ? `${tails.length} ${plural(tails.length, "задача осталась", "задачи остались", "задач осталось")} с прошлых дней. Реши судьбу каждой.` : "Отметь то, что реально успеть. Остальное подождёт."}</p>
        </div>
        <button className="icon-btn" onClick={close} aria-label="Закрыть">
          <X size={16} weight="bold" />
        </button>
      </div>
      <div className="dialog-body">
        <AnimatePresence mode="wait">
          {step === 0 ? (
            <motion.div key="tails" {...slide}>
              {tails.map((t) => (
                <Decide
                  key={t.id}
                  task={t}
                  options={[
                    ["Сегодня", { date: t0 }],
                    ["Завтра", { date: addDays(t0, 1) }],
                    ["Без даты", { date: null }],
                  ]}
                />
              ))}
            </motion.div>
          ) : (
            <motion.div key="pick" {...slide}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5 }}>
                <b>
                  {mine.length} {plural(mine.length, "задача", "задачи", "задач")}, {humanDuration(planned)}
                </b>
                <span style={{ color: "var(--ink-3)" }}>до конца дня {humanDuration(Math.round(free / 15) * 15)}</span>
              </div>
              <div className={`load ${planned > free ? "over" : ""}`}>
                <i style={{ width: `${Math.min(100, (planned / free) * 100)}%` }} />
              </div>
              <div style={{ fontSize: 12.5, color: planned > free ? "var(--danger)" : "var(--ink-3)", marginBottom: 10 }}>{planned > free ? "Многовато. Сними пару задач, иначе день закончится хвостами." : "Задачи без длительности считаю по 30 минут."}</div>
              {pool.map((p) => {
                const t = tasks.find((x) => x.id === p.id);
                if (!t || t.done) return null;
                const on = t.date === t0;
                return (
                  <div className="rit-row" key={t.id} style={{ cursor: "pointer" }} onClick={() => updateTask(t.id, { date: on ? (p.date === t0 ? addDays(t0, 1) : p.date && p.date < t0 ? null : p.date) : t0 })}>
                    <Check small on={on} onToggle={() => updateTask(t.id, { date: on ? (p.date === t0 ? addDays(t0, 1) : null) : t0 })} />
                    <div className="t" style={on ? undefined : { color: "var(--ink-2)" }}>
                      {t.title}
                      <small>
                        {t.time ? `${t.time}, ` : ""}
                        {humanDuration(t.duration ?? 30)}
                        {!on && t.date === addDays(t0, 1) ? ", перенесена на завтра" : ""}
                      </small>
                    </div>
                    {t.priority === 1 && <span className="chip">важно</span>}
                  </div>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="dialog-foot">
        <Steps n={n} i={n === 1 ? 0 : step} />
        <span className="spacer" />
        {step === 0 ? (
          <button className="btn primary" onClick={() => setStep(1)}>
            Дальше
          </button>
        ) : (
          <>
            <button className="btn ghost" onClick={() => finish(false)}>
              Расставлю сам
            </button>
            <button className="btn primary" onClick={() => finish(true)} disabled={!mine.length}>
              <MagicWand size={16} weight="fill" /> {loose ? "Расставить по времени" : "Готово"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function Evening({ close }: { close: () => void }) {
  const tasks = useStore((s) => s.tasks);
  const sessions = useStore((s) => s.sessions);
  const logs = useStore((s) => s.logs);
  const { updateTask, saveLog, celebrate, toast } = useStore.getState();
  const t0 = today();
  const tomorrow = addDays(t0, 1);
  const done = useMemo(() => tasks.filter((t) => t.done && t.doneAt && ymd(new Date(t.doneAt)) === today()), [tasks]);
  const [undone] = useState(() => tasks.filter((t) => !t.done && t.date && t.date <= t0).sort(byPlan));
  const focusMin = Math.round(sessions.filter((s) => s.date === t0).reduce((a, s) => a + s.seconds, 0) / 60);
  const [step, setStep] = useState(0);
  const [note, setNote] = useState(logs[t0]?.note ?? "");
  const order = undone.length ? [0, 1, 2] : [0, 2];
  const pos = order.indexOf(step);
  const still = tasks.filter((t) => !t.done && t.date && t.date <= t0).length;

  const finish = () => {
    saveLog(t0, { closedAt: new Date().toISOString(), note });
    close();
    celebrate();
    const n = streak({ ...logs, [t0]: { id: t0, plannedAt: null, closedAt: "x", note } });
    toast(n > 1 ? `День закрыт. ${n} ${plural(n, "день", "дня", "дней")} подряд` : "День закрыт. До завтра");
  };

  return (
    <div className="dialog">
      <div className="dialog-head">
        <div style={{ flex: 1 }}>
          <h2>{["Вот что получилось", "Что с остальным", "Точка в конце дня"][step]}</h2>
          <p>{[done.length ? "Посмотри на это ещё раз. Это сделал ты." : "Бывают и такие дни. Завтра новый.", "Незакрытое не должно висеть. Перенеси или отпусти.", "Одна строчка о дне. Через месяц будет интересно перечитать."][step]}</p>
        </div>
        <button className="icon-btn" onClick={close} aria-label="Закрыть">
          <X size={16} weight="bold" />
        </button>
      </div>
      <div className="dialog-body">
        <AnimatePresence mode="wait">
          {step === 0 && (
            <motion.div key="sum" {...slide}>
              <div className="stats">
                <div>
                  <motion.div className="bignum" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 260, damping: 14, delay: 0.1 }}>
                    {done.length}
                  </motion.div>
                  <small>{plural(done.length, "задача закрыта", "задачи закрыты", "задач закрыто")}</small>
                </div>
                {focusMin > 0 && (
                  <div>
                    <div className="mid">{humanDuration(focusMin)}</div>
                    <small>в фокусе</small>
                  </div>
                )}
              </div>
              {done.slice(0, 12).map((t, i) => (
                <motion.div key={t.id} className="rit-row" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.05 }}>
                  <Check small on onToggle={() => {}} />
                  <div className="t">{t.title}</div>
                </motion.div>
              ))}
            </motion.div>
          )}
          {step === 1 && (
            <motion.div key="rest" {...slide}>
              <div style={{ display: "flex", marginBottom: 6 }}>
                <span style={{ flex: 1 }} />
                <button className="btn ghost small" disabled={!still} onClick={() => undone.forEach((t) => useStore.getState().tasks.some((x) => x.id === t.id && !x.done && x.date && x.date <= t0) && updateTask(t.id, { date: tomorrow }))}>
                  Всё на завтра
                </button>
              </div>
              {undone.map((t) => (
                <Decide
                  key={t.id}
                  task={t}
                  options={[
                    ["Завтра", { date: tomorrow }],
                    ["Без даты", { date: null }],
                  ]}
                />
              ))}
            </motion.div>
          )}
          {step === 2 && (
            <motion.div key="note" {...slide}>
              <textarea className="inp" autoFocus style={{ minHeight: 120, fontSize: 15 }} value={note} placeholder="Чем запомнился день?" onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="dialog-foot">
        <Steps n={order.length} i={pos} />
        <span className="spacer" />
        {pos > 0 && (
          <button className="btn ghost" onClick={() => setStep(order[pos - 1])}>
            Назад
          </button>
        )}
        {pos < order.length - 1 ? (
          <button className="btn primary" onClick={() => setStep(order[pos + 1])}>
            Дальше
          </button>
        ) : (
          <button className="btn primary" onClick={finish}>
            <MoonStars size={16} weight="fill" /> Закрыть день
          </button>
        )}
      </div>
    </div>
  );
}

export function Rituals() {
  const ritual = useStore((s) => s.ritual);
  const close = () => useStore.getState().set("ritual", null);
  return (
    <AnimatePresence>
      {ritual && (
        <Scrim center onClose={close}>
          {ritual === "morning" ? <Morning close={close} /> : <Evening close={close} />}
        </Scrim>
      )}
    </AnimatePresence>
  );
}

