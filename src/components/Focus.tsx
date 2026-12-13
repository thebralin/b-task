import { useEffect, useRef, useState } from "react";
import { ArrowsInSimple, Check as CheckIcon, Pause, Play, Stop } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { clock } from "../lib/date";
import { notify } from "../lib/platform";
import { focusElapsed, useStore } from "../store";

/** Живёт всё время, пока идёт фокус: сообщает, когда плановое время вышло. */
export function FocusWatch() {
  const focus = useStore((s) => s.focus);
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (!focus) return;
    const i = setInterval(() => {
      const f = useStore.getState().focus;
      if (!f || told.current === f.startISO || focusElapsed(f) < f.target) return;
      told.current = f.startISO;
      const t = useStore.getState().tasks.find((x) => x.id === f.taskId);
      void notify("Время вышло", t ? `«${t.title}»: закрыть или продолжить?` : "");
    }, 1000);
    return () => clearInterval(i);
  }, [focus]);
  return null;
}

export function FocusOverlay() {
  const focus = useStore((s) => s.focus)!;
  const task = useStore((s) => s.tasks.find((t) => t.id === focus.taskId));
  const { toggleFocus, stopFocus, minimizeFocus, updateTask } = useStore.getState();
  const [, tick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => tick((x) => x + 1), 500);
    return () => clearInterval(i);
  }, []);

  const el = focusElapsed(focus);
  const left = focus.target - el;
  const R = 46;
  const C = 2 * Math.PI * R;
  const running = !!focus.startedAt;

  return (
    <motion.div
      className={`focus ${running ? "" : "paused"}`}
      initial={{ clipPath: "circle(0% at 50% 60%)" }}
      animate={{ clipPath: "circle(150% at 50% 60%)" }}
      exit={{ opacity: 0, scale: 1.03, transition: { duration: 0.2 } }}
      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="wave" />
      <div className="top">
        <button title="Свернуть: таймер останется поверх окон" onClick={() => minimizeFocus(true)}>
          <ArrowsInSimple size={18} weight="bold" />
        </button>
      </div>
      <div className="ring">
        <svg viewBox="0 0 100 100">
          <circle className="track" cx="50" cy="50" r={R} style={{ strokeWidth: 4 }} />
          <circle className="prog" cx="50" cy="50" r={R} style={{ strokeWidth: 4 }} strokeDasharray={C} strokeDashoffset={C * (1 - Math.min(1, el / focus.target))} />
        </svg>
        <div className="time">
          {left >= 0 ? clock(left) : `+${clock(-left)}`}
          <small>{!running ? "Пауза" : left >= 0 ? `из ${Math.round(focus.target / 60)} мин` : "сверх плана"}</small>
        </div>
      </div>
      <h2>{task?.title}</h2>
      {task && task.subtasks.length > 0 && (
        <div className="subs">
          {task.subtasks.map((s) => (
            <button key={s.id} className={s.done ? "on" : ""} onClick={() => updateTask(task.id, { subtasks: task.subtasks.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)) })}>
              <i>{s.done && <CheckIcon size={12} weight="bold" />}</i>
              {s.title}
            </button>
          ))}
        </div>
      )}
      <div className="ctl">
        <button className="btn glass" onClick={toggleFocus}>
          {running ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
          {running ? "Пауза" : "Продолжить"}
        </button>
        <button className="btn white" onClick={() => stopFocus(true)}>
          <CheckIcon size={16} weight="bold" /> Задача сделана
        </button>
        <button className="btn glass" onClick={() => stopFocus(false)}>
          <Stop size={16} weight="fill" /> Закончить
        </button>
      </div>
    </motion.div>
  );
}
