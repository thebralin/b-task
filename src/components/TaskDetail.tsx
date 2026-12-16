import { useEffect, useRef, useState } from "react";
import { Flag, Lightbulb, Play, Plus, Trash, X } from "@phosphor-icons/react";
import type { Priority, Recurrence, Task } from "../lib/types";
import { addDays, DOW_SHORT, humanDate, humanDuration, isoDow, today, uid } from "../lib/date";
import { describe } from "../lib/recurrence";
import { useStore } from "../store";
import { Check } from "./bits";

const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240];
const REMINDS: [number, string][] = [
  [0, "В момент начала"],
  [5, "За 5 минут"],
  [10, "За 10 минут"],
  [30, "За 30 минут"],
  [60, "За час"],
];

export function TaskDetail({ task }: { task: Task }) {
  const areas = useStore((s) => s.areas);
  const projects = useStore((s) => s.projects);
  const tags = useStore((s) => s.tags);
  const focusSec = useStore((s) => s.sessions.filter((x) => x.taskId === task.id).reduce((a, x) => a + x.seconds, 0));
  const { updateTask, toggleTask, deleteTask, openTask, startFocus, ensureTag, taskToIdea } = useStore.getState();
  const up = (patch: Partial<Task>) => updateTask(task.id, patch);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const [newTag, setNewTag] = useState("");

  useEffect(() => {
    const el = titleRef.current;
    if (el) {
      el.style.height = "0";
      el.style.height = el.scrollHeight + "px";
    }
  }, [task.title, task.id]);

  const t0 = today();
  const subDone = task.subtasks.filter((x) => x.done).length;
  const place = task.projectId ? `p:${task.projectId}` : task.areaId ? `a:${task.areaId}` : "";
  const rec = task.recurrence;
  const setRec = (r: Recurrence | null) => up({ recurrence: r, date: r && !task.date ? t0 : task.date });

  return (
    <div className="detail-in">
      <div className="detail-top">
        <span style={{ fontSize: 12.5, color: "var(--ink-3)" }}>{task.done ? "Сделано" : task.date ? humanDate(task.date) : "Без даты"}</span>
        <span className="spacer" />
        {!task.done && (
          <button className="icon-btn" title="Убрать в черновики: сделать, когда будет время" onClick={() => taskToIdea(task.id)}>
            <Lightbulb size={16} weight="bold" />
          </button>
        )}
        <button className="icon-btn" title="Удалить задачу" onClick={() => deleteTask(task.id)}>
          <Trash size={16} weight="bold" />
        </button>
        <button className="icon-btn" title="Закрыть (Esc)" onClick={() => openTask(null)}>
          <X size={16} weight="bold" />
        </button>
      </div>
      <div className="detail-body">
        <div className="detail-title">
          <Check on={task.done} priority={task.priority} onToggle={() => toggleTask(task.id)} />
          <textarea ref={titleRef} rows={1} value={task.title} placeholder="Название" onChange={(e) => up({ title: e.target.value.replace(/\n/g, "") })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
        </div>

        <div className="field">
          <label>Когда</label>
          <div className="row">
            {(
              [
                ["Сегодня", t0],
                ["Завтра", addDays(t0, 1)],
                ["Суббота", addDays(t0, (6 - isoDow(t0) + 7) % 7 || 7)],
                ["Через неделю", addDays(t0, 7)],
              ] as const
            ).map(([label, d]) => (
              <button key={label} className={`chip plain btnlike ${task.date === d ? "on" : ""}`} onClick={() => up({ date: task.date === d ? null : d })}>
                {label}
              </button>
            ))}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <input className="inp" type="date" value={task.date ?? ""} onChange={(e) => up({ date: e.target.value || null })} />
            <input className="inp" type="time" value={task.time ?? ""} onChange={(e) => up({ time: e.target.value || null, date: task.date ?? t0 })} />
            <select className="inp" value={task.duration ?? ""} onChange={(e) => up({ duration: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Длительность</option>
              {[...new Set([...DURATIONS, ...(task.duration ? [task.duration] : [])])]
                .sort((a, b) => a - b)
                .map((d) => (
                  <option key={d} value={d}>
                    {humanDuration(d)}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div className="field">
          <label>Где</label>
          <select
            className="inp"
            style={{ width: "100%" }}
            value={place}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) up({ areaId: null, projectId: null });
              else if (v.startsWith("a:")) up({ areaId: v.slice(2), projectId: null });
              else {
                const p = projects.find((x) => x.id === v.slice(2));
                up({ projectId: p?.id ?? null, areaId: p?.areaId ?? null });
              }
            }}
          >
            <option value="">Входящие</option>
            {areas.map((a) => (
              <optgroup key={a.id} label={a.name}>
                <option value={`a:${a.id}`}>{a.name}, без проекта</option>
                {projects
                  .filter((p) => p.areaId === a.id)
                  .map((p) => (
                    <option key={p.id} value={`p:${p.id}`}>
                      {p.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="field">
          <label>Приоритет</label>
          <div className="row">
            {([1, 2, 3] as Priority[]).map((p) => (
              <button key={p} className={`chip plain btnlike ${task.priority === p ? "on" : ""}`} onClick={() => up({ priority: task.priority === p ? 0 : p })}>
                <Flag size={13} weight="fill" className={task.priority === p ? "" : `flag-${p}`} />
                {["Высокий", "Средний", "Низкий"][p - 1]}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>
            Подзадачи{task.subtasks.length ? ` ${subDone} из ${task.subtasks.length}` : ""}
          </label>
          {task.subtasks.length > 0 && (
            <div className="bar">
              <i style={{ width: `${(subDone / task.subtasks.length) * 100}%` }} />
            </div>
          )}
          {task.subtasks.map((s) => (
            <div key={s.id} className={`subtask ${s.done ? "done" : ""}`}>
              <Check small on={s.done} onToggle={() => up({ subtasks: task.subtasks.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)) })} />
              <input value={s.title} onChange={(e) => up({ subtasks: task.subtasks.map((x) => (x.id === s.id ? { ...x, title: e.target.value } : x)) })} />
              <button className="icon-btn" aria-label="Убрать подзадачу" onClick={() => up({ subtasks: task.subtasks.filter((x) => x.id !== s.id) })}>
                <X size={13} weight="bold" />
              </button>
            </div>
          ))}
          <div className="subtask">
            <Plus size={16} weight="bold" color="var(--ink-3)" style={{ margin: "0 1px" }} />
            <input
              placeholder="Добавить шаг"
              onKeyDown={(e) => {
                const v = e.currentTarget.value.trim();
                if (e.key === "Enter" && v) {
                  up({ subtasks: [...task.subtasks, { id: uid(), title: v, done: false }] });
                  e.currentTarget.value = "";
                }
              }}
            />
          </div>
        </div>

        <div className="field">
          <label>Повтор</label>
          <div className="row">
            <select
              className="inp"
              value={rec?.kind ?? ""}
              onChange={(e) => {
                const k = e.target.value as Recurrence["kind"] | "";
                setRec(k ? { kind: k, interval: 1, days: k === "weekly" && task.date ? [isoDow(task.date)] : undefined } : null);
              }}
            >
              <option value="">Не повторять</option>
              <option value="daily">По дням</option>
              <option value="weekdays">По будням</option>
              <option value="weekly">По неделям</option>
              <option value="monthly">По месяцам</option>
            </select>
            {rec && rec.kind !== "weekdays" && (
              <>
                <span style={{ color: "var(--ink-3)", fontSize: 13 }}>каждые</span>
                <input className="inp" type="number" min={1} max={99} style={{ width: 58 }} value={rec.interval} onChange={(e) => setRec({ ...rec, interval: Math.max(1, Number(e.target.value) || 1) })} />
              </>
            )}
          </div>
          {rec?.kind === "weekly" && (
            <div className="days" style={{ marginTop: 8 }}>
              {DOW_SHORT.map((d, i) => {
                const on = rec.days?.includes(i + 1);
                return (
                  <button
                    key={d}
                    className={on ? "on" : ""}
                    onClick={() => {
                      const days = on ? (rec.days ?? []).filter((x) => x !== i + 1) : [...(rec.days ?? []), i + 1].sort();
                      setRec({ ...rec, days });
                    }}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
          )}
          {rec && <div style={{ fontSize: 12.5, color: "var(--ink-3)", marginTop: 8 }}>{describe(rec)}. Следующая появится, когда закроешь эту.</div>}
        </div>

        {task.time && (
          <div className="field">
            <label>Напоминание</label>
            <select className="inp" value={task.remind ?? ""} onChange={(e) => up({ remind: e.target.value === "" ? null : Number(e.target.value), remindedAt: null })}>
              <option value="">Не напоминать</option>
              {REMINDS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="field">
          <label>Теги</label>
          <div className="row">
            {tags.map((t) => {
              const on = task.tags.includes(t.id);
              return (
                <button key={t.id} className={`chip plain btnlike ${on ? "on" : ""}`} onClick={() => up({ tags: on ? task.tags.filter((x) => x !== t.id) : [...task.tags, t.id] })}>
                  #{t.name}
                </button>
              );
            })}
            <input
              className="inp"
              style={{ width: 110, height: 26, fontSize: 13 }}
              placeholder="новый тег"
              value={newTag}
              onChange={(e) => setNewTag(e.target.value.replace(/[\s#]/g, ""))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newTag) {
                  up({ tags: [...new Set([...task.tags, ensureTag(newTag).id])] });
                  setNewTag("");
                }
              }}
            />
          </div>
        </div>

        <div className="field">
          <label>Заметка</label>
          <textarea className="inp" value={task.notes} placeholder="Детали, ссылки, мысли" onChange={(e) => up({ notes: e.target.value })} />
        </div>

        {!task.done && (
          <div className="field" style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button className="btn primary" onClick={() => startFocus(task.id)}>
              <Play size={15} weight="fill" /> Начать фокус
            </button>
            {focusSec >= 60 && <span style={{ color: "var(--ink-3)", fontSize: 13 }}>Уже в фокусе: {humanDuration(Math.round(focusSec / 60))}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
