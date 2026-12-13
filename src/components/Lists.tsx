import { useMemo, useState } from "react";
import { CaretDown, DotsThree, MoonStars, Sparkle, Trash } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import type { Task } from "../lib/types";
import { AREA_COLORS } from "../lib/types";
import { addDays, dayMonth, dowFull, fromYmd, humanDate, MONTHS_GEN, plural, today, ymd } from "../lib/date";
import { byPlan, streak, useStore, viewDefaults } from "../store";
import { Art, Mark, SmartInput } from "./bits";
import { TaskRow } from "./TaskRow";
import { TodayReminders } from "./Reminders";

const rowAnim = {
  layout: "position" as const,
  initial: { opacity: 0, y: -8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, x: 24, transition: { duration: 0.18 } },
  transition: { type: "spring" as const, stiffness: 500, damping: 36 },
};

export function Rows({ tasks, ...rest }: { tasks: Task[] } & Omit<Parameters<typeof TaskRow>[0], "task">) {
  return (
    <AnimatePresence initial={false}>
      {tasks.map((t) => (
        <motion.div key={t.id} {...rowAnim}>
          <TaskRow task={t} {...rest} />
        </motion.div>
      ))}
    </AnimatePresence>
  );
}

function Group({ title, n, danger, action, children, collapsible }: { title: string; n?: number; danger?: boolean; action?: React.ReactNode; children: React.ReactNode; collapsible?: boolean }) {
  const [open, setOpen] = useState(!collapsible);
  return (
    <section>
      <div className={`group-h ${danger ? "danger" : ""}`}>
        {collapsible ? (
          <button className="link" style={{ display: "flex", alignItems: "center", gap: 6, color: "inherit", fontWeight: 700 }} onClick={() => setOpen(!open)}>
            <motion.span animate={{ rotate: open ? 0 : -90 }} style={{ display: "grid" }}>
              <CaretDown size={12} weight="bold" />
            </motion.span>
            {title}
          </button>
        ) : (
          title
        )}
        {n !== undefined && <span className="n">{n}</span>}
        <span className="spacer" />
        {action}
      </div>
      {open && children}
    </section>
  );
}

function AddBar({ placeholder }: { placeholder?: string }) {
  const addFromText = useStore((s) => s.addFromText);
  return <SmartInput placeholder={placeholder ?? "Новая задача: «завтра 15:00 врач #быт»"} onSubmit={(text) => addFromText(text, viewDefaults(useStore.getState()))} />;
}

const greeting = (name: string) => {
  const h = new Date().getHours();
  const g = h < 5 ? "Доброй ночи" : h < 12 ? "Доброе утро" : h < 18 ? "Добрый день" : "Добрый вечер";
  return name ? `${g}, ${name}` : g;
};

export function TodayView() {
  const tasks = useStore((s) => s.tasks);
  const logs = useStore((s) => s.logs);
  const name = useStore((s) => s.settings.name);
  const { updateTask, set } = useStore.getState();
  const t0 = today();
  const d = fromYmd(t0);

  const { late, timed, loose, done } = useMemo(() => {
    const mine = tasks.filter((t) => t.date && t.date <= t0);
    const live = mine.filter((t) => !t.done);
    return {
      late: live.filter((t) => t.date! < t0).sort(byPlan),
      timed: live.filter((t) => t.date === t0 && t.time).sort(byPlan),
      loose: live.filter((t) => t.date === t0 && !t.time).sort(byPlan),
      done: mine.filter((t) => t.done && t.date === t0).sort((a, b) => (a.doneAt ?? "").localeCompare(b.doneAt ?? "")),
    };
  }, [tasks, t0]);

  const total = timed.length + loose.length + done.length;
  const log = logs[t0];
  const hour = new Date().getHours();
  const left = late.length + timed.length + loose.length;
  const days = streak(logs);
  const ritual = !log?.plannedAt && hour < 15 && left > 0 ? "morning" : !log?.closedAt && hour >= 17 && total + late.length > 0 ? "evening" : null;

  const mood = left === 0 && done.length ? "Всё закрыто. Можно выдохнуть" : left === 0 ? "День пока свободен" : `${left} ${plural(left, "дело", "дела", "дел")} впереди`;

  return (
    <div className="page">
      <div className="page-in">
        <div className="today-hero">
          <div className="today-num">{d.getDate()}</div>
          <div className="today-meta">
            <div className="dow">
              {MONTHS_GEN[d.getMonth()]}, {dowFull(t0)}
            </div>
            <div className="hello">
              {greeting(name)}. {mood}
              {days > 1 ? `, ${days} ${plural(days, "день", "дня", "дней")} подряд закрыто` : ""}
            </div>
            {total > 0 && (
              <div className="beads" aria-label={`Сделано ${done.length} из ${total}`}>
                {Array.from({ length: Math.min(total, 24) }, (_, i) => (
                  <i key={i} className={`bead ${i < done.length ? "on" : ""}`} style={{ transitionDelay: `${i * 18}ms` }} />
                ))}
                <small>
                  {done.length} из {total}
                </small>
              </div>
            )}
          </div>
        </div>

        <AnimatePresence>
          {ritual && (
            <motion.div className="cta" initial={{ opacity: 0, height: 0, marginBottom: 0 }} animate={{ opacity: 1, height: "auto", marginBottom: 22 }} exit={{ opacity: 0, height: 0, marginBottom: 0 }}>
              <div>
                <b>{ritual === "morning" ? "Соберём день за минуту?" : "Пора закрывать день"}</b>
                <span>{ritual === "morning" ? "Разберём хвосты, выберем главное и расставим по времени." : "Посмотрим, что получилось, и перенесём остальное."}</span>
              </div>
              <button className="btn primary" onClick={() => set("ritual", ritual)}>
                {ritual === "morning" ? <Sparkle size={16} weight="fill" /> : <MoonStars size={16} weight="fill" />}
                {ritual === "morning" ? "Собрать день" : "Закрыть день"}
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <TodayReminders />
        <AddBar placeholder="Что нужно сделать? Например: «в 15 созвон 30м @работа»" />

        {late.length > 0 && (
          <Group
            title="Просрочено"
            n={late.length}
            danger
            action={
              <button className="link" onClick={() => late.forEach((t) => updateTask(t.id, { date: t0 }))}>
                Перенести на сегодня
              </button>
            }
          >
            <Rows tasks={late} />
          </Group>
        )}
        {timed.length > 0 && (
          <Group title="По времени" n={timed.length}>
            <Rows tasks={timed} when showDate={false} />
          </Group>
        )}
        {loose.length > 0 && (
          <Group title="В любое время" n={loose.length}>
            <Rows tasks={loose} showDate={false} />
          </Group>
        )}
        {left === 0 && (
          <div className="empty">
            <Art kind="clear" />
            <b>{done.length ? "На сегодня всё" : "На сегодня пусто"}</b>
            {done.length ? "Отличная работа. Завтрашний день можно собрать заранее." : "Напиши задачу в поле выше или перетащи её из «Входящих»."}
          </div>
        )}
        {done.length > 0 && (
          <Group title="Сделано" n={done.length} collapsible>
            <Rows tasks={done} showDate={false} />
          </Group>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 30 }}>
          {ritual !== "morning" && left > 0 && !log?.closedAt && (
            <button className="btn ghost small" onClick={() => set("ritual", "morning")}>
              <Sparkle size={14} weight="fill" /> {log?.plannedAt ? "Пересобрать день" : "Собрать день"}
            </button>
          )}
          {ritual !== "evening" && !log?.closedAt && total + late.length > 0 && (
            <button className="btn ghost small" onClick={() => set("ritual", "evening")}>
              <MoonStars size={14} weight="fill" /> Закрыть день
            </button>
          )}
          {log?.closedAt && <span style={{ color: "var(--ink-3)", fontSize: 13 }}>День закрыт{log.note ? `: «${log.note}»` : ""}</span>}
        </div>
      </div>
    </div>
  );
}

function Head({ title, sub, children }: { title: React.ReactNode; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      <span className="spacer" />
      {children}
    </div>
  );
}

export function ListView() {
  const view = useStore((s) => s.view);
  const tasks = useStore((s) => s.tasks);
  const areas = useStore((s) => s.areas);
  const projects = useStore((s) => s.projects);
  const tags = useStore((s) => s.tags);
  const [editing, setEditing] = useState(false);
  const { updateArea, deleteArea, updateProject, deleteProject, renameTag, deleteTag } = useStore.getState();
  const t0 = today();
  const live = tasks.filter((t) => !t.done);

  if (view.kind === "inbox") {
    const list = live.filter((t) => !t.areaId).sort(byPlan);
    return (
      <div className="page">
        <div className="page-in">
          <Head title="Входящие" sub="Всё, что ещё не разложено по сферам" />
          <AddBar placeholder="Запиши, чтобы не держать в голове" />
          <div style={{ height: 14 }} />
          <Rows tasks={list} />
          {!list.length && (
            <div className="empty">
              <Art kind="inbox" />
              <b>Входящие разобраны</b>
              Сюда падает всё без сферы. Перетащи задачу на сферу слева, чтобы разложить.
            </div>
          )}
        </div>
      </div>
    );
  }

  if (view.kind === "upcoming") {
    const future = live.filter((t) => t.date && t.date > t0).sort(byPlan);
    const days = Array.from({ length: 7 }, (_, i) => addDays(t0, i + 1));
    const later = future.filter((t) => t.date! > days[6]);
    return (
      <div className="page">
        <div className="page-in">
          <Head title="Предстоящие" sub="Ближайшая неделя по дням и всё, что дальше" />
          <AddBar placeholder="Например: «в пятницу отчёт !1»" />
          {days.map((d) => {
            const list = future.filter((t) => t.date === d);
            return (
              <Group key={d} title={`${humanDate(d).replace(/^./, (c) => c.toUpperCase())}${[1, 2].includes(days.indexOf(d) + 1) ? `, ${dayMonth(d)}` : ""}`} n={list.length || undefined}>
                {list.length ? <Rows tasks={list} showDate={false} /> : <div style={{ color: "var(--ink-3)", fontSize: 13, padding: "2px 0 4px" }}>Свободно</div>}
              </Group>
            );
          })}
          {later.length > 0 && (
            <Group title="Позже" n={later.length}>
              <Rows tasks={later} />
            </Group>
          )}
        </div>
      </div>
    );
  }

  if (view.kind === "done") {
    const list = tasks
      .filter((t) => t.done)
      .sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""))
      .slice(0, 300);
    const groups = new Map<string, Task[]>();
    for (const t of list) {
      const k = t.doneAt ? ymd(new Date(t.doneAt)) : "";
      groups.set(k, [...(groups.get(k) ?? []), t]);
    }
    return (
      <div className="page">
        <div className="page-in">
          <Head title="Сделано" sub="Журнал закрытых задач" />
          {[...groups].map(([d, items]) => (
            <Group key={d} title={d ? humanDate(d).replace(/^./, (c) => c.toUpperCase()) : "Раньше"} n={items.length}>
              <Rows tasks={items} showDate={false} />
            </Group>
          ))}
          {!list.length && (
            <div className="empty">
              <Art kind="done" />
              <b>Журнал пока пуст</b>
              Закрытые задачи будут собираться здесь по дням.
            </div>
          )}
        </div>
      </div>
    );
  }

  if (view.kind === "area") {
    const area = areas.find((a) => a.id === view.id);
    if (!area) return null;
    const mine = live.filter((t) => t.areaId === area.id).sort(byPlan);
    const projs = projects.filter((p) => p.areaId === area.id);
    return (
      <div className="page">
        <div className="page-in">
          <Head
            title={
              <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <Mark area={area} size={18} />
                {area.name}
              </span>
            }
          >
            <button className="icon-btn" title="Настроить сферу" onClick={() => setEditing(!editing)}>
              <DotsThree size={20} weight="bold" />
            </button>
          </Head>
          {editing && (
            <motion.div className="cta" style={{ flexWrap: "wrap" }} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
              <input className="inp" style={{ width: 170 }} defaultValue={area.name} onBlur={(e) => e.target.value.trim() && updateArea(area.id, { name: e.target.value.trim() })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
              <div className="swatches">
                {Object.entries(AREA_COLORS).map(([k, c]) => (
                  <button key={k} title={c.label} className={area.color === k ? "on" : ""} style={{ background: c.hex }} onClick={() => updateArea(area.id, { color: k })} />
                ))}
              </div>
              <div className="row">
                {(["square", "triangle", "circle", "diamond"] as const).map((sh) => (
                  <button key={sh} className={`icon-btn`} style={area.shape === sh ? { background: "var(--bg)" } : undefined} onClick={() => updateArea(area.id, { shape: sh })} aria-label={sh}>
                    <Mark area={{ ...area, shape: sh }} size={14} />
                  </button>
                ))}
              </div>
              <span style={{ flex: 1 }} />
              <button
                className="btn ghost small"
                onClick={() => {
                  setEditing(false);
                  deleteArea(area.id);
                }}
              >
                <Trash size={14} weight="bold" /> Удалить сферу
              </button>
            </motion.div>
          )}
          <AddBar placeholder={`Новая задача в «${area.name}»`} />
          <div style={{ height: 14 }} />
          <Rows tasks={mine.filter((t) => !t.projectId)} hidePlace />
          {projs.map((p) => {
            const list = mine.filter((t) => t.projectId === p.id);
            return (
              <Group key={p.id} title={p.name} n={list.length || undefined}>
                <Rows tasks={list} hidePlace />
              </Group>
            );
          })}
          {!mine.length && (
            <div className="empty">
              <Art kind="plan" />
              <b>В сфере пока тихо</b>
              Добавь задачу выше или заведи проект: плюс рядом с названием сферы слева.
            </div>
          )}
        </div>
      </div>
    );
  }

  if (view.kind === "project") {
    const p = projects.find((x) => x.id === view.id);
    if (!p) return null;
    const area = areas.find((a) => a.id === p.areaId);
    const all = tasks.filter((t) => t.projectId === p.id);
    const list = all.filter((t) => !t.done).sort(byPlan);
    const done = all.filter((t) => t.done);
    return (
      <div className="page">
        <div className="page-in">
          <Head
            title={editing ? <input className="inp" autoFocus defaultValue={p.name} style={{ font: "inherit", height: 40, width: 380 }} onBlur={(e) => (e.target.value.trim() && updateProject(p.id, { name: e.target.value.trim() }), setEditing(false))} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /> : <span onDoubleClick={() => setEditing(true)}>{p.name}</span>}
            sub={`${area?.name ?? ""}${all.length ? `, сделано ${done.length} из ${all.length}` : ""}`}
          >
            <button className="btn ghost small" onClick={() => setEditing(true)}>
              Переименовать
            </button>
            <button className="icon-btn" title="Удалить проект" onClick={() => deleteProject(p.id)}>
              <Trash size={16} weight="bold" />
            </button>
          </Head>
          {all.length > 0 && (
            <div className="bar" style={{ marginBottom: 18 }}>
              <i style={{ width: `${(done.length / all.length) * 100}%` }} />
            </div>
          )}
          <AddBar placeholder={`Новая задача в «${p.name}»`} />
          <div style={{ height: 14 }} />
          <Rows tasks={list} hidePlace />
          {!list.length && (
            <div className="empty">
              <Art kind={done.length ? "done" : "plan"} />
              <b>{done.length ? "Проект закрыт" : "Проект ждёт первого шага"}</b>
              {done.length ? "Все задачи сделаны." : "С чего начнём?"}
            </div>
          )}
          {done.length > 0 && (
            <Group title="Сделано" n={done.length} collapsible>
              <Rows tasks={done} hidePlace />
            </Group>
          )}
        </div>
      </div>
    );
  }

  if (view.kind === "tag") {
    const tag = tags.find((t) => t.id === view.id);
    if (!tag) return null;
    const list = live.filter((t) => t.tags.includes(tag.id)).sort(byPlan);
    return (
      <div className="page">
        <div className="page-in">
          <Head title={editing ? <input className="inp" autoFocus defaultValue={tag.name} style={{ font: "inherit", height: 40, width: 280 }} onBlur={(e) => (e.target.value.trim() && renameTag(tag.id, e.target.value.trim().toLowerCase().replace(/\s+/g, "-")), setEditing(false))} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /> : `#${tag.name}`} sub="Тег собирает задачи из любых сфер">
            <button className="btn ghost small" onClick={() => setEditing(true)}>
              Переименовать
            </button>
            <button className="icon-btn" title="Удалить тег" onClick={() => deleteTag(tag.id)}>
              <Trash size={16} weight="bold" />
            </button>
          </Head>
          <AddBar placeholder={`Новая задача с тегом #${tag.name}`} />
          <div style={{ height: 14 }} />
          <Rows tasks={list} />
          {!list.length && (
            <div className="empty">
              <Art kind="clear" />
              <b>С этим тегом всё сделано</b>
            </div>
          )}
        </div>
      </div>
    );
  }
  return null;
}
