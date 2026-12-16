import { useEffect, useState } from "react";
import { Bell, CalendarBlank, CalendarDots, CheckCircle, GearSix, Hash, Lightbulb, MagnifyingGlass, Minus, Moon, Plus, Square, Sun, SunHorizon, Tray, X } from "@phosphor-icons/react";
import { motion } from "motion/react";
import type { View } from "../lib/types";
import { clock, today } from "../lib/date";
import { stampDate } from "../lib/reminders";
import { isTauri, win } from "../lib/platform";
import { focusElapsed, useStore } from "../store";
import { Mark } from "./bits";
import { modesOf, themeById } from "../themes";

export function Titlebar({ dark }: { dark: boolean }) {
  const focus = useStore((s) => s.focus);
  const title = useStore((s) => (s.focus ? s.tasks.find((t) => t.id === s.focus!.taskId)?.title : ""));
  const oneMode = useStore((s) => modesOf(themeById(s.settings.themeId)).length === 1);
  const { set, setSettings, minimizeFocus } = useStore.getState();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!focus) return;
    const i = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(i);
  }, [focus]);

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="brand">
        <i>
          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="var(--on-accent)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 6.4 5 8.8l4.6-5.4" />
          </svg>
        </i>
        BTasks
      </div>
      <div className="grow" data-tauri-drag-region />
      {focus?.minimized && (
        <motion.button className="focus-pill" initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={() => minimizeFocus(false)} title="Вернуться в фокус">
          <i className="dot" style={focus.startedAt ? undefined : { animation: "none", opacity: 0.5 }} />
          <span>{title}</span>
          <b>{clock(focusElapsed(focus))}</b>
        </motion.button>
      )}
      <button className="tb-search" onClick={() => set("searchOpen", true)}>
        <MagnifyingGlass size={15} weight="bold" />
        Найти задачу
        <kbd>Ctrl K</kbd>
      </button>
      <button className="tb-btn" style={oneMode ? { display: "none" } : undefined} title={dark ? "Светлая тема" : "Тёмная тема"} onClick={() => setSettings({ theme: dark ? "light" : "dark" })}>
        <motion.span key={String(dark)} initial={{ rotate: -90, scale: 0.4, opacity: 0 }} animate={{ rotate: 0, scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 300, damping: 16 }} style={{ display: "grid" }}>
          {dark ? <Sun size={17} weight="fill" /> : <Moon size={17} weight="fill" />}
        </motion.span>
      </button>
      {isTauri ? (
        <div className="win-ctl">
          <button onClick={() => win.minimize()} aria-label="Свернуть">
            <Minus size={15} />
          </button>
          <button onClick={() => win.toggleMaximize()} aria-label="Развернуть">
            <Square size={13} />
          </button>
          <button className="close" onClick={() => win.hide()} aria-label="Скрыть в трей" title="Скрыть в трей">
            <X size={15} />
          </button>
        </div>
      ) : (
        <span style={{ width: 8 }} />
      )}
    </header>
  );
}

const same = (a: View, b: View) => a.kind === b.kind && (a as { id?: string }).id === (b as { id?: string }).id;

function Nav({ to, icon, label, count, hot, sub, onDropTask, extra }: { to: View; icon: React.ReactNode; label: string; count?: number; hot?: boolean; sub?: boolean; onDropTask?: (id: string) => void; extra?: React.ReactNode }) {
  const on = useStore((s) => same(s.view, to));
  const setView = useStore((s) => s.setView);
  const [over, setOver] = useState(false);
  return (
    <button
      className={`nav ${on ? "on" : ""} ${sub ? "sub" : ""} ${over ? "drop" : ""}`}
      onClick={() => setView(to)}
      onDragOver={(e) => {
        if (onDropTask && e.dataTransfer.types.includes("text/task")) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = e.dataTransfer.getData("text/task");
        if (id && onDropTask) onDropTask(id);
      }}
    >
      {on && <motion.span layoutId="nav-pill" className="pill" transition={{ type: "spring", stiffness: 480, damping: 34 }} />}
      {icon}
      <span className="label">{label}</span>
      {extra}
      {count ? <span className={`count ${hot ? "hot" : ""}`}>{count}</span> : null}
    </button>
  );
}

export function Sidebar() {
  const areas = useStore((s) => s.areas);
  const projects = useStore((s) => s.projects);
  const tags = useStore((s) => s.tags);
  const tasks = useStore((s) => s.tasks);
  const { updateTask, addArea, addProject, set, setView, taskToIdea } = useStore.getState();
  const [adding, setAdding] = useState<string | null>(null); // "area" или id сферы
  const t0 = today();
  const live = tasks.filter((t) => !t.done);
  const nToday = live.filter((t) => t.date && t.date <= t0).length;
  const late = live.some((t) => t.date && t.date < t0);
  const nInbox = live.filter((t) => !t.areaId).length;
  // Сколько напоминаний ещё сработает сегодня.
  const nIdeas = useStore((s) => s.ideas.length);
  const nRem = useStore((s) => s.reminders.filter((r) => r.active && stampDate(r.snoozeAt ?? r.nextAt ?? "9") === t0).length);

  const adder = ({ onAdd, placeholder }: { onAdd: (name: string) => void; placeholder: string }) => (
    <input
      className="side-input"
      autoFocus
      placeholder={placeholder}
      onBlur={() => setAdding(null)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") setAdding(null);
        if (e.key === "Enter" && e.currentTarget.value.trim()) {
          onAdd(e.currentTarget.value.trim());
          setAdding(null);
        }
      }}
    />
  );

  return (
    <nav className="sidebar">
      <Nav to={{ kind: "today" }} icon={<SunHorizon size={18} weight="fill" />} label="Сегодня" count={nToday} hot={late} onDropTask={(id) => updateTask(id, { date: t0 })} />
      <Nav to={{ kind: "inbox" }} icon={<Tray size={18} weight="fill" />} label="Входящие" count={nInbox} onDropTask={(id) => updateTask(id, { areaId: null, projectId: null })} />
      <Nav to={{ kind: "upcoming" }} icon={<CalendarDots size={18} weight="fill" />} label="Предстоящие" />
      <Nav to={{ kind: "calendar" }} icon={<CalendarBlank size={18} weight="fill" />} label="Календарь" />
      <Nav to={{ kind: "reminders" }} icon={<Bell size={18} weight="fill" />} label="Напоминания" count={nRem} />
      <Nav to={{ kind: "ideas" }} icon={<Lightbulb size={18} weight="fill" />} label="Черновики" count={nIdeas} onDropTask={(id) => taskToIdea(id)} />
      <Nav to={{ kind: "done" }} icon={<CheckCircle size={18} weight="fill" />} label="Сделано" />

      <div className="side-h">
        Сферы
        <button title="Новая сфера" onClick={() => setAdding("area")}>
          <Plus size={13} weight="bold" />
        </button>
      </div>
      {areas.map((a) => (
        <div key={a.id}>
          <Nav
            to={{ kind: "area", id: a.id }}
            icon={<Mark area={a} size={12} />}
            label={a.name}
            count={live.filter((t) => t.areaId === a.id).length}
            onDropTask={(id) => updateTask(id, { areaId: a.id, projectId: null })}
            extra={
              <span
                className="hover-btn"
                title="Новый проект"
                onClick={(e) => {
                  e.stopPropagation();
                  setAdding(a.id);
                }}
              >
                <Plus size={12} weight="bold" />
              </span>
            }
          />
          {projects
            .filter((p) => p.areaId === a.id)
            .map((p) => (
              <Nav key={p.id} sub to={{ kind: "project", id: p.id }} icon={null} label={p.name} count={live.filter((t) => t.projectId === p.id).length} onDropTask={(id) => updateTask(id, { areaId: a.id, projectId: p.id })} />
            ))}
          {adding === a.id && adder({ placeholder: "Название проекта", onAdd: (name) => setView({ kind: "project", id: addProject(a.id, name).id }) })}
        </div>
      ))}
      {adding === "area" && adder({ placeholder: "Название сферы", onAdd: (name) => setView({ kind: "area", id: addArea(name).id }) })}

      {tags.length > 0 && <div className="side-h">Теги</div>}
      {tags.map((t) => (
        <Nav
          key={t.id}
          to={{ kind: "tag", id: t.id }}
          icon={<Hash size={16} weight="bold" />}
          label={t.name}
          count={live.filter((x) => x.tags.includes(t.id)).length}
          onDropTask={(id) => {
            const task = tasks.find((x) => x.id === id);
            if (task && !task.tags.includes(t.id)) updateTask(id, { tags: [...task.tags, t.id] });
          }}
        />
      ))}

      <div className="side-foot">
        <button className="nav" onClick={() => set("settingsOpen", true)}>
          <GearSix size={18} weight="fill" />
          <span className="label">Настройки</span>
        </button>
      </div>
    </nav>
  );
}
