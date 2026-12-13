import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CaretLeft, CaretRight, MagicWand, Play, Plus } from "@phosphor-icons/react";
import { motion } from "motion/react";
import type { CalMode, Task } from "../lib/types";
import { addDays, addMonths, dayMonth, dowFull, dowShort, DOW_SHORT, fromMin, fromYmd, humanDuration, isoDow, MONTHS, MONTHS_GEN, nowMin, toMin, today, weekStart, ymd } from "../lib/date";
import { byPlan, useStore } from "../store";
import { areaHex } from "./bits";
import { Rows } from "./Lists";

const HOUR = 56;
const SNAP = 15;
const snap = (m: number) => Math.round(m / SNAP) * SNAP;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function useColor() {
  const areas = useStore((s) => s.areas);
  return (t: Task) => areaHex(areas.find((a) => a.id === t.areaId));
}

function useNow() {
  const [, set] = useState(0);
  useEffect(() => {
    const i = setInterval(() => set((x) => x + 1), 30000);
    return () => clearInterval(i);
  }, []);
  return nowMin();
}

export function CalendarView() {
  const mode = useStore((s) => s.calMode);
  const date = useStore((s) => s.calDate);
  const { setCal, openQuick } = useStore.getState();
  const d = fromYmd(date);

  const step = (dir: number) => setCal(mode, mode === "day" ? addDays(date, dir) : mode === "week" ? addDays(date, dir * 7) : addMonths(date, dir));
  const ws = weekStart(date);
  const we = addDays(ws, 6);
  const title =
    mode === "day" ? (
      <>
        {dowFull(date).replace(/^./, (c) => c.toUpperCase())}, <span>{dayMonth(date)}</span>
      </>
    ) : mode === "week" ? (
      <>
        {fromYmd(ws).getDate()}
        {fromYmd(ws).getMonth() !== fromYmd(we).getMonth() ? ` ${MONTHS_GEN[fromYmd(ws).getMonth()]}` : ""} – {dayMonth(we)}
      </>
    ) : (
      <>
        {MONTHS[d.getMonth()]} <span>{d.getFullYear()}</span>
      </>
    );

  return (
    <div className="cal">
      <div className="cal-head">
        <h1>{title}</h1>
        <button className="icon-btn" onClick={() => step(-1)} aria-label="Назад">
          <CaretLeft size={16} weight="bold" />
        </button>
        <button className="icon-btn" onClick={() => step(1)} aria-label="Вперёд">
          <CaretRight size={16} weight="bold" />
        </button>
        <button className="btn ghost small" onClick={() => setCal(mode, today())} disabled={mode === "day" ? date === today() : mode === "week" ? ws === weekStart(today()) : date.slice(0, 7) === today().slice(0, 7)}>
          Сегодня
        </button>
        <span className="spacer" />
        <div className="seg">
          {(["day", "week", "month"] as CalMode[]).map((m) => (
            <button key={m} className={mode === m ? "on" : ""} onClick={() => setCal(m)}>
              {mode === m && <motion.span layoutId="cal-thumb" className="thumb" transition={{ type: "spring", stiffness: 520, damping: 36 }} />}
              {{ day: "День", week: "Неделя", month: "Месяц" }[m]}
            </button>
          ))}
        </div>
        <button className="btn primary" onClick={() => openQuick(mode === "day" ? { date } : {})}>
          <Plus size={15} weight="bold" /> Задача
        </button>
      </div>
      <motion.div key={mode + (mode === "month" ? date.slice(0, 7) : mode === "week" ? ws : date)} className="cal-body" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }}>
        {mode === "month" ? <Month date={date} /> : <TimeGrid days={mode === "day" ? [date] : Array.from({ length: 7 }, (_, i) => addDays(ws, i))} />}
        {mode === "day" && <DayTray date={date} />}
      </motion.div>
    </div>
  );
}

type Drag =
  | { kind: "move" | "resize"; id: string; y0: number; start0: number; dur0: number; start: number; dur: number; day: number; moved: boolean }
  | { kind: "draw"; day: number; a: number; b: number };

/** Раскладывает пересекающиеся блоки по колонкам внутри дня. */
function layout(items: { id: string; start: number; end: number }[]) {
  const out = new Map<string, { col: number; cols: number }>();
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  let cluster: typeof sorted = [];
  let clusterEnd = -1;
  const flush = () => {
    const ends: number[] = [];
    const cols = new Map<string, number>();
    for (const it of cluster) {
      let c = ends.findIndex((e) => e <= it.start);
      if (c < 0) c = ends.length;
      ends[c] = it.end;
      cols.set(it.id, c);
    }
    for (const it of cluster) out.set(it.id, { col: cols.get(it.id)!, cols: ends.length });
    cluster = [];
  };
  for (const it of sorted) {
    if (cluster.length && it.start >= clusterEnd) flush();
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  flush();
  return out;
}

function TimeGrid({ days }: { days: string[] }) {
  const tasks = useStore((s) => s.tasks);
  const sessions = useStore((s) => s.sessions);
  const dayStart = useStore((s) => s.settings.dayStart);
  const { updateTask, openTask, openQuick, setCal, startFocus } = useStore.getState();
  const color = useColor();
  const now = useNow();
  const t0 = today();
  const scroll = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const single = days.length === 1;
  const cols = { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` };

  useLayoutEffect(() => {
    const target = days.includes(t0) ? Math.max(0, now - 150) : Math.max(0, dayStart * 60 - 60);
    if (scroll.current) scroll.current.scrollTop = (target / 60) * HOUR;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days[0], days.length]);

  const byDay = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const d of days) m.set(d, []);
    for (const t of tasks) if (t.date && m.has(t.date)) m.get(t.date)!.push(t);
    return m;
  }, [tasks, days]);

  const minAt = (clientY: number) => {
    const r = grid.current!.getBoundingClientRect();
    return clamp(((clientY - r.top) / HOUR) * 60, 0, 24 * 60);
  };
  const dayAt = (clientX: number) => {
    const r = grid.current!.getBoundingClientRect();
    const w = (r.width - 56) / days.length;
    return clamp(Math.floor((clientX - r.left - 56) / w), 0, days.length - 1);
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    if (drag.kind === "draw") return setDrag({ ...drag, b: snap(minAt(e.clientY)) });
    const delta = snap(((e.clientY - drag.y0) / HOUR) * 60);
    if (drag.kind === "move") {
      const start = clamp(drag.start0 + delta, 0, 24 * 60 - SNAP);
      const day = dayAt(e.clientX);
      setDrag({ ...drag, start, day, moved: drag.moved || start !== drag.start0 || day !== drag.day });
    } else {
      const dur = clamp(drag.dur0 + delta, SNAP, 24 * 60 - drag.start0);
      setDrag({ ...drag, dur, moved: drag.moved || dur !== drag.dur0 });
    }
  };
  const onUp = () => {
    if (!drag) return;
    setDrag(null);
    if (drag.kind === "draw") {
      const a = Math.min(drag.a, drag.b);
      const len = Math.abs(drag.b - drag.a);
      openQuick({ date: days[drag.day], time: fromMin(a), duration: len >= SNAP ? len : 60 });
    } else if (!drag.moved) {
      openTask(drag.id);
    } else if (drag.kind === "move") {
      updateTask(drag.id, { date: days[drag.day], time: fromMin(drag.start), remindedAt: null });
    } else {
      updateTask(drag.id, { duration: drag.dur });
    }
  };

  return (
    <div className="tg">
      <div className="tg-scroll" ref={scroll}>
        <div className="tg-head">
      {!single && <div className="tg-days" style={cols}>
        {days.map((d) => (
          <button key={d} className={`tg-day ${d === t0 ? "today" : ""} ${isoDow(d) > 5 ? "we" : ""}`} onClick={() => setCal("day", d)} title="Открыть день">
            {dowShort(d)} <b>{fromYmd(d).getDate()}</b>
          </button>
        ))}
      </div>}
      {!single && (
        <div className="tg-allday" style={cols}>
          {days.map((d) => (
            <div
              key={d}
              className={`tg-allcol ${over === "all" + d ? "over" : ""}`}
              onDragOver={(e) => (e.preventDefault(), setOver("all" + d))}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                setOver(null);
                const id = e.dataTransfer.getData("text/task");
                if (id) updateTask(id, { date: d, time: null });
              }}
            >
              {byDay
                .get(d)!
                .filter((t) => !t.time)
                .sort(byPlan)
                .map((t) => (
                  <PillTask key={t.id} task={t} c={color(t)} />
                ))}
            </div>
          ))}
        </div>
      )}
        </div>
        <div className="tg-grid" ref={grid} style={{ ...cols, height: 24 * HOUR, ["--hour" as string]: `${HOUR}px` }} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)}>
          <div className="tg-hours">
            {Array.from({ length: 23 }, (_, i) => (
              <div key={i} style={{ top: (i + 1) * HOUR }}>
                {String(i + 1).padStart(2, "0")}:00
              </div>
            ))}
          </div>
          {days.map((d, di) => {
            const timed = byDay.get(d)!.filter((t) => t.time);
            const boxes = timed.map((t) => {
              const live = drag && drag.kind !== "draw" && drag.id === t.id ? drag : null;
              const start = live ? live.start : toMin(t.time!);
              const dur = live ? live.dur : t.duration ?? 30;
              return { id: t.id, t, start, end: start + Math.max(dur, 20), dur, live };
            });
            // Блок, который сейчас тащат в другой день, рисуем в целевой колонке.
            const visiting = drag && drag.kind === "move" && drag.day === di ? tasks.find((x) => x.id === drag.id && x.date !== d) : null;
            if (visiting) boxes.push({ id: visiting.id, t: visiting, start: drag!.kind === "move" ? (drag as { start: number }).start : 0, end: 0, dur: (drag as { dur: number }).dur, live: drag as never });
            const lay = layout(boxes.filter((b) => !b.live).map((b) => ({ id: b.id, start: b.start, end: b.end })));
            return (
              <div
                key={d}
                className={`tg-col ${isoDow(d) > 5 ? "off" : ""} ${over === d ? "over" : ""}`}
                onPointerDown={(e) => {
                  if (e.target !== e.currentTarget || e.button !== 0) return;
                  const m = Math.floor(minAt(e.clientY) / SNAP) * SNAP;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDrag({ kind: "draw", day: di, a: m, b: m });
                }}
                onDragOver={(e) => (e.preventDefault(), setOver(d))}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => {
                  setOver(null);
                  const id = e.dataTransfer.getData("text/task");
                  const t = tasks.find((x) => x.id === id);
                  if (t) updateTask(id, { date: d, time: fromMin(Math.floor(minAt(e.clientY) / SNAP) * SNAP), duration: t.duration ?? 30, remindedAt: null });
                }}
              >
                {d === t0 && <div className="now-line" style={{ top: (now / 60) * HOUR - 1 }} />}
                {boxes.map((b) => {
                  if (b.live && b.live.kind === "move" && b.live.day !== di) return null;
                  const pos = b.live ? { col: 0, cols: 1 } : lay.get(b.id) ?? { col: 0, cols: 1 };
                  const h = Math.max((b.dur / 60) * HOUR - 2, 20);
                  const w = 100 / pos.cols;
                  return (
                    <div
                      key={b.id}
                      className={`blk ${b.live ? "drag" : ""} ${b.t.done ? "done" : ""} ${h < 36 ? "tiny" : h < 58 ? "short" : ""}`}
                      style={{ ["--c" as string]: color(b.t), top: (b.start / 60) * HOUR + 1, height: h, left: `calc(${pos.col * w}% + 2px)`, width: `calc(${w}% - ${single ? 12 : 9}px)` }}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        grid.current!.setPointerCapture(e.pointerId);
                        const resize = (e.target as HTMLElement).classList.contains("grip");
                        setDrag({ kind: resize ? "resize" : "move", id: b.id, y0: e.clientY, start0: b.start, dur0: b.dur, start: b.start, dur: b.dur, day: di, moved: false });
                      }}
                    >
                      <b>{b.t.title}</b>
                      {(single || h >= 36 || b.live) && (
                        <small>
                          {fromMin(b.start)}–{fromMin(b.start + b.dur)}
                        </small>
                      )}
                      {!b.t.done && !b.live && h >= 28 && (
                        <button
                          className="play"
                          title="Начать фокус"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            startFocus(b.id);
                          }}
                        >
                          <Play size={11} weight="fill" />
                        </button>
                      )}
                      <span className="grip" />
                    </div>
                  );
                })}
                {sessions
                  .filter((s) => s.date === d)
                  .map((s) => {
                    const st = new Date(s.start);
                    const m = st.getHours() * 60 + st.getMinutes();
                    const title = tasks.find((t) => t.id === s.taskId)?.title ?? "";
                    return <div key={s.id} className="fact" title={`Фокус ${humanDuration(Math.round(s.seconds / 60))}: ${title}`} style={{ top: (m / 60) * HOUR, height: Math.max(6, (s.seconds / 3600) * HOUR) }} />;
                  })}
                {drag?.kind === "draw" && drag.day === di && (
                  <div className="blk ghost" style={{ top: (Math.min(drag.a, drag.b) / 60) * HOUR, height: Math.max((Math.abs(drag.b - drag.a) / 60) * HOUR, 14), left: 2, right: 8 }}>
                    {fromMin(Math.min(drag.a, drag.b))}
                    {drag.a !== drag.b ? `–${fromMin(Math.max(drag.a, drag.b))}` : ""}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PillTask({ task, c }: { task: Task; c: string }) {
  const openTask = useStore((s) => s.openTask);
  return (
    <div
      className={`pill-task ${task.done ? "done" : ""}`}
      style={{ ["--c" as string]: c }}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/task", task.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={(e) => {
        e.stopPropagation();
        openTask(task.id);
      }}
      title={task.title}
    >
      {task.time && <small>{task.time}</small>}
      <span>{task.title}</span>
    </div>
  );
}

function DayTray({ date }: { date: string }) {
  const tasks = useStore((s) => s.tasks);
  const { autoSchedule, toast } = useStore.getState();
  const t0 = today();
  const loose = tasks.filter((t) => !t.done && t.date === date && !t.time).sort(byPlan);
  const late = date === t0 ? tasks.filter((t) => !t.done && t.date && t.date < t0).sort(byPlan) : [];
  const inbox = tasks.filter((t) => !t.done && !t.date).sort(byPlan).slice(0, 12);
  return (
    <aside className="tray">
      <h3>Без времени</h3>
      <p>Перетащи задачу на сетку, чтобы дать ей время.</p>
      {loose.length > 0 && (
        <button
          className="btn ghost small"
          style={{ marginBottom: 8 }}
          onClick={() => {
            const n = autoSchedule(date);
            toast(n ? `Расставлено задач: ${n}` : "Свободных окон до конца дня не осталось");
          }}
        >
          <MagicWand size={14} weight="fill" /> Расставить за меня
        </button>
      )}
      <Rows tasks={loose} showDate={false} />
      {!loose.length && <p>Всё на сегодня уже со временем.</p>}
      {late.length > 0 && (
        <>
          <h3 style={{ color: "var(--danger)", marginTop: 18 }}>Просрочено</h3>
          <Rows tasks={late} />
        </>
      )}
      {inbox.length > 0 && (
        <>
          <h3 style={{ marginTop: 18 }}>Без даты</h3>
          <Rows tasks={inbox} showDate={false} />
        </>
      )}
    </aside>
  );
}

function Month({ date }: { date: string }) {
  const tasks = useStore((s) => s.tasks);
  const { updateTask, setCal, openQuick } = useStore.getState();
  const color = useColor();
  const [over, setOver] = useState<string | null>(null);
  const t0 = today();
  const first = ymd(new Date(fromYmd(date).getFullYear(), fromYmd(date).getMonth(), 1));
  const start = weekStart(first);
  const month = date.slice(0, 7);
  const lastDay = addDays(addMonths(first, 1), -1);
  const weeks = Math.ceil((isoDow(first) - 1 + fromYmd(lastDay).getDate()) / 7);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  const max = weeks > 5 ? 3 : 4;
  const byDay = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of tasks) if (t.date) m.set(t.date, [...(m.get(t.date) ?? []), t]);
    for (const list of m.values()) list.sort(byPlan);
    return m;
  }, [tasks]);

  return (
    <div className="month">
      <div className="month-dow">
        {DOW_SHORT.map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
      <div className="month-grid">
        {cells.map((d) => {
          const list = byDay.get(d) ?? [];
          return (
            <div
              key={d}
              className={`mcell ${d.slice(0, 7) !== month ? "out" : ""} ${d === t0 ? "today" : ""} ${over === d ? "over" : ""}`}
              onDragOver={(e) => (e.preventDefault(), setOver(d))}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                setOver(null);
                const id = e.dataTransfer.getData("text/task");
                if (id) updateTask(id, { date: d, remindedAt: null });
              }}
              onDoubleClick={() => openQuick({ date: d })}
            >
              <button className="num" onClick={() => setCal("day", d)} title="Открыть день">
                {fromYmd(d).getDate()}
              </button>
              <button className="add" onClick={() => openQuick({ date: d })} aria-label="Добавить задачу на этот день">
                <Plus size={13} weight="bold" />
              </button>
              {list.slice(0, max).map((t) => (
                <PillTask key={t.id} task={t} c={color(t)} />
              ))}
              {list.length > max && (
                <button className="more" onClick={() => setCal("day", d)}>
                  ещё {list.length - max}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
