import { create } from "zustand";
import type { Area, CalMode, DayLog, Draft, FocusSession, ID, Idea, Project, Reminder, Settings, Tag, Task, View } from "./lib/types";
import { DEFAULT_SETTINGS } from "./lib/types";
import { openRepo, type ExternalChange, type Repo, type Row, type Snapshot } from "./lib/db";
import { addDays, fromMin, humanDate, nowMin, toMin, today, uid, ymd } from "./lib/date";
import { parse } from "./lib/parse";
import { nextDate } from "./lib/recurrence";
import { addMinutes, fromRecurrence, nextAfter, nowStamp, preparse, scheduleNext, stampTime } from "./lib/reminders";
import { DEFAULT_MCP, type McpSettings } from "./lib/mcp";
import { blankTask, demo, firstRun } from "./lib/seed";
import { emit, notify, showFocusWidget } from "./lib/platform";
import { lansync } from "./lib/lansync";

export interface FocusState {
  taskId: ID;
  startISO: string;
  startedAt: number | null; // null — на паузе
  acc: number; // накопленные секунды до последней паузы
  target: number; // план в секундах
  minimized: boolean;
}

export type SettingsTab = "main" | "ai" | "devices";

export interface Toast {
  id: ID;
  text: string;
  action?: { label: string; run: () => void };
}

interface State {
  ready: boolean;
  areas: Area[];
  projects: Project[];
  tags: Tag[];
  tasks: Task[];
  reminders: Reminder[];
  ideas: Idea[];
  sessions: FocusSession[];
  logs: Record<string, DayLog>;
  settings: Settings;
  mcp: McpSettings;

  view: View;
  calMode: CalMode;
  calDate: string;
  openTaskId: ID | null;
  quick: { open: boolean; defaults: Partial<Draft> };
  ritual: "morning" | "evening" | null;
  focus: FocusState | null;
  toasts: Toast[];
  searchOpen: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  party: number; // растёт каждый раз, когда есть что отпраздновать

  init(): Promise<void>;
  setView(v: View): void;
  setCal(mode: CalMode, date?: string): void;
  openTask(id: ID | null): void;
  openQuick(defaults?: Partial<Draft>): void;
  closeQuick(): void;
  openSettings(tab?: SettingsTab): void;
  set<K extends keyof State>(key: K, value: State[K]): void;

  addTask(p: Partial<Task>): Task;
  addFromText(text: string, defaults?: Partial<Draft>): Task | null;
  updateTask(id: ID, patch: Partial<Task>): void;
  toggleTask(id: ID): void;
  deleteTask(id: ID): void;
  deleteTaskSilently(id: ID): void;
  autoSchedule(date: string): number;

  addArea(name: string): Area;
  updateArea(id: ID, patch: Partial<Area>): void;
  deleteArea(id: ID): void;
  addProject(areaId: ID, name: string): Project;
  updateProject(id: ID, patch: Partial<Project>): void;
  deleteProject(id: ID): void;
  ensureTag(name: string): Tag;
  renameTag(id: ID, name: string): void;
  deleteTag(id: ID): void;

  addReminder(p: Partial<Reminder>): Reminder;
  addReminderFromText(text: string, defaults?: Partial<Reminder>): Reminder | null;
  updateReminder(id: ID, patch: Partial<Reminder>): void;
  deleteReminder(id: ID): void;
  snoozeReminder(id: ID, minutes: number): void;

  addIdea(text: string, areaId?: ID | null): Idea | null;
  updateIdea(id: ID, patch: Partial<Idea>): void;
  deleteIdea(id: ID): void;
  ideaToTask(id: ID, patch?: Partial<Task>): Task | null;
  taskToIdea(id: ID): void;

  setSettings(patch: Partial<Settings>): void;
  setMcp(patch: Partial<McpSettings>): void;
  saveLog(date: string, patch: Partial<DayLog>): void;
  applyExternal(changes: ExternalChange[]): void;

  startFocus(taskId: ID): void;
  toggleFocus(): void;
  stopFocus(markDone: boolean): void;
  minimizeFocus(min: boolean): void;

  toast(text: string, action?: Toast["action"], ms?: number): void;
  dismissToast(id: ID): void;
  celebrate(): void;

  exportData(): string;
  importData(json: string): Promise<boolean>;
}

let repo: Repo;
const put = (t: Parameters<Repo["put"]>[0], row: unknown) => repo?.put(t, row as Row);
const del = (t: Parameters<Repo["del"]>[0], id: string) => repo?.del(t, id);

export const focusElapsed = (f: FocusState) => f.acc + (f.startedAt ? (Date.now() - f.startedAt) / 1000 : 0);

export const useStore = create<State>((set, get) => ({
  ready: false,
  areas: [],
  projects: [],
  tags: [],
  tasks: [],
  reminders: [],
  ideas: [],
  sessions: [],
  logs: {},
  settings: DEFAULT_SETTINGS,
  mcp: DEFAULT_MCP,

  view: { kind: "today" },
  calMode: "week",
  calDate: today(),
  openTaskId: null,
  quick: { open: false, defaults: {} },
  ritual: null,
  focus: null,
  toasts: [],
  searchOpen: false,
  settingsOpen: false,
  settingsTab: "main",
  party: 0,

  async init() {
    repo = await openRepo();
    let snap = await repo.load();
    const wantDemo = new URLSearchParams(location.search).has("demo");
    if (wantDemo) {
      const d = demo();
      snap = { ...snap, ...d, settings: snap.settings } as unknown as Snapshot;
      await repo.replaceAll(snap);
    } else if (!snap.areas.length && !snap.tasks.length) {
      const seed = firstRun();
      seed.areas.forEach((a) => put("areas", a));
      seed.tasks.forEach((t) => put("tasks", t));
      snap = { ...snap, areas: seed.areas, tasks: seed.tasks } as unknown as Snapshot;
    }
    const settings = { ...DEFAULT_SETTINGS };
    let mcp = DEFAULT_MCP;
    for (const r of snap.settings) {
      if (r.id === "mcp") mcp = { ...DEFAULT_MCP, ...(r.value as Partial<McpSettings>) };
      else (settings as Record<string, unknown>)[r.id] = r.value;
    }
    set({
      ready: true,
      areas: (snap.areas as unknown as Area[]).sort((a, b) => a.sort - b.sort),
      projects: (snap.projects as unknown as Project[]).sort((a, b) => a.sort - b.sort),
      tags: snap.tags as unknown as Tag[],
      tasks: (snap.tasks as unknown as Task[]).map(normTask),
      reminders: (snap.reminders as unknown as Reminder[]).map(normReminder),
      ideas: ((snap.ideas ?? []) as unknown as Idea[]).map(normIdea).sort((a, b) => a.sort - b.sort),
      sessions: snap.sessions as unknown as FocusSession[],
      logs: Object.fromEntries((snap.daylogs as unknown as DayLog[]).map((l) => [l.id, l])),
      settings,
      mcp,
    });
    repo.watchExternal((changes) => get().applyExternal(changes));
    startSync();
  },

  setView: (view) => set({ view, openTaskId: null }),
  setCal: (calMode, date) => set((s) => ({ view: { kind: "calendar" }, calMode, calDate: date ?? s.calDate })),
  openTask: (openTaskId) => set({ openTaskId }),
  openQuick: (defaults) => set({ quick: { open: true, defaults: defaults ?? viewDefaults(get()) } }),
  closeQuick: () => set((s) => ({ quick: { ...s.quick, open: false } })),
  openSettings: (tab) => set((s) => ({ settingsOpen: true, settingsTab: tab ?? s.settingsTab })),
  set: (key, value) => set({ [key]: value } as Partial<State>),

  addTask(p) {
    const s = get();
    const t = blankTask({ ...p, id: uid() });
    if (t.projectId && !t.areaId) t.areaId = s.projects.find((x) => x.id === t.projectId)?.areaId ?? null;
    if (t.time && t.remind === null && p.remind === undefined) t.remind = s.settings.defaultRemind;
    set({ tasks: [...s.tasks, t] });
    put("tasks", t);
    return t;
  },

  addFromText(text, defaults = {}) {
    const { draft } = parse(text);
    if (!draft.title) return null;
    const s = get();
    const merged: Draft = { ...defaults, ...draft };

    // #теги: берём существующие, недостающие создаём
    const tagIds = [...new Set([...(defaults.tagNames ?? []), ...(draft.tagNames ?? [])])].map((n) => get().ensureTag(n).id);

    // @место: сначала проект, потом сфера; совпадение по началу названия
    let areaId = merged.areaId ?? null;
    let projectId = merged.projectId ?? null;
    if (draft.place) {
      const q = draft.place.toLowerCase().replace(/[_-]/g, " ");
      const norm = (x: string) => x.toLowerCase().replace(/[_-]/g, " ");
      const proj = s.projects.find((p) => norm(p.name).startsWith(q)) ?? s.projects.find((p) => norm(p.name).includes(q));
      const area = s.areas.find((a) => norm(a.name).startsWith(q));
      if (proj) {
        projectId = proj.id;
        areaId = proj.areaId;
      } else if (area) {
        areaId = area.id;
        projectId = null;
      } else {
        merged.title = `${merged.title} @${draft.place}`;
      }
    }

    return get().addTask({
      title: merged.title,
      date: merged.date ?? null,
      time: merged.time ?? null,
      duration: merged.duration ?? null,
      priority: merged.priority ?? 0,
      recurrence: merged.recurrence ?? null,
      tags: tagIds,
      areaId,
      projectId,
    });
  },

  updateTask(id, patch) {
    const tasks = get().tasks.map((t) => {
      if (t.id !== id) return t;
      const next = { ...t, ...patch };
      if (!next.date) next.time = null;
      put("tasks", next);
      return next;
    });
    set({ tasks });
  },

  toggleTask(id) {
    const s = get();
    const t = s.tasks.find((x) => x.id === id);
    if (!t) return;
    if (t.done) {
      get().updateTask(id, { done: false, doneAt: null });
      return;
    }
    get().updateTask(id, { done: true, doneAt: new Date().toISOString() });

    // Повторяющаяся задача: выполненная остаётся в истории, следующая появляется сама.
    let spawned: Task | null = null;
    if (t.recurrence) {
      // Просроченный повтор догоняет календарь: следующая дата не раньше сегодняшней.
      let next = nextDate(t.date ?? today(), t.recurrence);
      for (let i = 0; next < today() && i < 1000; i++) next = nextDate(next, t.recurrence);
      spawned = get().addTask({
        ...t,
        done: false,
        doneAt: null,
        remindedAt: null,
        date: next,
        subtasks: t.subtasks.map((x) => ({ ...x, done: false })),
      });
      get().updateTask(id, { recurrence: null });
    }
    const rec = t.recurrence;
    get().toast(spawned ? "Сделано. Следующий повтор уже в плане" : "Сделано", {
      label: "Вернуть",
      run: () => {
        if (spawned) get().deleteTaskSilently(spawned.id);
        get().updateTask(id, { done: false, doneAt: null, recurrence: rec });
      },
    });

    // Последняя задача дня — повод для конфетти.
    if (t.date && t.date <= today()) {
      const left = get().tasks.filter((x) => !x.done && x.date && x.date <= today());
      const doneToday = get().tasks.filter((x) => x.done && x.date === today());
      if (!left.length && doneToday.length >= 2) get().celebrate();
    }
  },

  deleteTask(id) {
    const s = get();
    const t = s.tasks.find((x) => x.id === id);
    if (!t) return;
    set({ tasks: s.tasks.filter((x) => x.id !== id), openTaskId: s.openTaskId === id ? null : s.openTaskId });
    del("tasks", id);
    get().toast("Задача удалена", {
      label: "Вернуть",
      run: () => {
        set({ tasks: [...get().tasks, t] });
        put("tasks", t);
      },
    });
  },

  autoSchedule(date) {
    const s = get();
    const mine = s.tasks.filter((t) => t.date === date && !t.done);
    const busy = mine
      .filter((t) => t.time)
      .map((t) => [toMin(t.time!), toMin(t.time!) + (t.duration ?? 30)] as [number, number])
      .sort((a, b) => a[0] - b[0]);
    const queue = mine.filter((t) => !t.time).sort((a, b) => (a.priority || 4) - (b.priority || 4) || a.sort - b.sort);
    let cursor = s.settings.dayStart * 60;
    if (date === today()) cursor = Math.max(cursor, Math.ceil((nowMin() + 5) / 15) * 15);
    const end = s.settings.dayEnd * 60;
    let placed = 0;
    for (const t of queue) {
      const len = t.duration ?? 30;
      for (;;) {
        const clash = busy.find(([a, b]) => cursor < b && cursor + len > a);
        if (!clash) break;
        cursor = clash[1];
      }
      if (cursor + len > end) continue;
      get().updateTask(t.id, { time: fromMin(cursor), duration: len });
      busy.push([cursor, cursor + len]);
      cursor += len;
      placed++;
    }
    return placed;
  },

  addArea(name) {
    const s = get();
    const colors = ["red", "saffron", "sea", "plum", "moss", "ink"];
    const shapes: Area["shape"][] = ["square", "triangle", "circle", "diamond"];
    const a: Area = { id: uid(), name, color: colors[s.areas.length % colors.length], shape: shapes[s.areas.length % shapes.length], sort: Date.now() };
    set({ areas: [...s.areas, a] });
    put("areas", a);
    return a;
  },
  updateArea(id, patch) {
    set({ areas: get().areas.map((a) => (a.id === id ? (put("areas", { ...a, ...patch }), { ...a, ...patch }) : a)) });
  },
  deleteArea(id) {
    const s = get();
    s.projects.filter((p) => p.areaId === id).forEach((p) => del("projects", p.id));
    const projIds = new Set(s.projects.filter((p) => p.areaId === id).map((p) => p.id));
    const tasks = s.tasks.map((t) => {
      if (t.areaId !== id && !(t.projectId && projIds.has(t.projectId))) return t;
      const next = { ...t, areaId: null, projectId: null };
      put("tasks", next);
      return next;
    });
    del("areas", id);
    set({ areas: s.areas.filter((a) => a.id !== id), projects: s.projects.filter((p) => p.areaId !== id), tasks, view: { kind: "inbox" } });
    get().toast("Сфера удалена, её задачи во «Входящих»");
  },
  addProject(areaId, name) {
    const p: Project = { id: uid(), areaId, name, sort: Date.now() };
    set({ projects: [...get().projects, p] });
    put("projects", p);
    return p;
  },
  updateProject(id, patch) {
    set({ projects: get().projects.map((p) => (p.id === id ? (put("projects", { ...p, ...patch }), { ...p, ...patch }) : p)) });
  },
  deleteProject(id) {
    const s = get();
    const proj = s.projects.find((p) => p.id === id);
    const tasks = s.tasks.map((t) => {
      if (t.projectId !== id) return t;
      const next = { ...t, projectId: null };
      put("tasks", next);
      return next;
    });
    del("projects", id);
    set({ projects: s.projects.filter((p) => p.id !== id), tasks, view: proj ? { kind: "area", id: proj.areaId } : { kind: "inbox" } });
    get().toast("Проект удалён, задачи остались в сфере");
  },
  ensureTag(raw) {
    const name = raw.toLowerCase();
    const found = get().tags.find((x) => x.name.toLowerCase() === name);
    if (found) return found;
    const tag = { id: uid(), name };
    set({ tags: [...get().tags, tag] });
    put("tags", tag);
    return tag;
  },
  renameTag(id, name) {
    set({ tags: get().tags.map((t) => (t.id === id ? (put("tags", { ...t, name }), { ...t, name }) : t)) });
  },
  deleteTag(id) {
    const s = get();
    const tasks = s.tasks.map((t) => {
      if (!t.tags.includes(id)) return t;
      const next = { ...t, tags: t.tags.filter((x) => x !== id) };
      put("tasks", next);
      return next;
    });
    del("tags", id);
    set({ tags: s.tags.filter((t) => t.id !== id), tasks, view: { kind: "today" } });
  },

  addReminder(p) {
    const r = normReminder({ id: uid(), createdAt: new Date().toISOString(), ...p } as Reminder);
    r.nextAt = r.active ? scheduleNext(r) : null;
    if (!r.nextAt) r.active = false;
    set({ reminders: [...get().reminders, r] });
    put("reminders", r);
    return r;
  },
  addReminderFromText(text, defaults = {}) {
    const pre = preparse(text);
    const { draft } = parse(pre.rest);
    if (!draft.title) return null;
    const repeat = pre.repeat ?? fromRecurrence(draft.recurrence);
    // Без времени напоминание бессмысленно: по умолчанию утро, а для «сегодня» — ближайшие полчаса.
    let time = pre.time ?? draft.time ?? null;
    let date = draft.date ?? today();
    if (!time) {
      time = "09:00";
      if (date === today() && nowMin() >= 9 * 60) time = fromMin(Math.ceil((nowMin() + 30) / 15) * 15);
      if (toMin(time) >= 24 * 60 - 1) date = addDays(date, 1);
    }
    return get().addReminder({ ...defaults, title: draft.title, date, time, repeat });
  },
  updateReminder(id, patch) {
    const reminders = get().reminders.map((r) => {
      if (r.id !== id) return r;
      const next = { ...r, ...patch };
      // Поменялось расписание или включили обратно — считаем следующее срабатывание заново.
      if ("date" in patch || "time" in patch || "repeat" in patch || ("active" in patch && patch.active)) {
        next.nextAt = next.active ? scheduleNext(next) : null;
        next.snoozeAt = null;
        if (!next.nextAt) next.active = false;
      }
      if ("active" in patch && !patch.active) next.snoozeAt = null;
      put("reminders", next);
      return next;
    });
    set({ reminders });
  },
  deleteReminder(id) {
    const r = get().reminders.find((x) => x.id === id);
    if (!r) return;
    set({ reminders: get().reminders.filter((x) => x.id !== id) });
    del("reminders", id);
    get().toast("Напоминание удалено", {
      label: "Вернуть",
      run: () => {
        set({ reminders: [...get().reminders, r] });
        put("reminders", r);
      },
    });
  },
  snoozeReminder(id, minutes) {
    const snoozeAt = addMinutes(nowStamp(), minutes);
    const reminders = get().reminders.map((r) => (r.id === id ? (put("reminders", { ...r, snoozeAt, active: true }), { ...r, snoozeAt, active: true }) : r));
    set({ reminders });
    get().toast(`Напомню в ${stampTime(snoozeAt)}`);
  },

  addIdea(text, areaId = null) {
    let title = text.trim();
    if (!title) return null;
    // «@сфера» в конце или середине строки — как у задач; даты в черновике не нужны.
    const m = title.match(/(?:^|\s)@([\p{L}\d_-]+)/u);
    if (m) {
      const q = m[1].toLowerCase().replace(/[_-]/g, " ");
      const area = get().areas.find((a) => a.name.toLowerCase().startsWith(q));
      if (area) {
        areaId = area.id;
        title = title.replace(m[0], " ").replace(/\s+/g, " ").trim();
      }
    }
    const idea: Idea = { id: uid(), title, notes: "", areaId, sort: Date.now(), createdAt: new Date().toISOString() };
    set({ ideas: [...get().ideas, idea] });
    put("ideas", idea);
    return idea;
  },
  updateIdea(id, patch) {
    const ideas = get().ideas.map((x) => (x.id === id ? (put("ideas", { ...x, ...patch }), { ...x, ...patch }) : x));
    set({ ideas });
  },
  deleteIdea(id) {
    const idea = get().ideas.find((x) => x.id === id);
    if (!idea) return;
    set({ ideas: get().ideas.filter((x) => x.id !== id) });
    del("ideas", id);
    get().toast("Черновик удалён", {
      label: "Вернуть",
      run: () => {
        set({ ideas: [...get().ideas, idea] });
        put("ideas", idea);
      },
    });
  },
  ideaToTask(id, patch = {}) {
    const idea = get().ideas.find((x) => x.id === id);
    if (!idea) return null;
    const t = get().addTask({ title: idea.title, notes: idea.notes, areaId: idea.areaId, ...patch });
    set({ ideas: get().ideas.filter((x) => x.id !== id) });
    del("ideas", id);
    const when = t.date ? humanDate(t.date).toLowerCase() : t.areaId ? (get().areas.find((a) => a.id === t.areaId)?.name ?? "сферу") : "«Входящие»";
    get().toast(`Теперь это задача: ${t.date ? when : `в ${when}`}`, {
      label: "Вернуть",
      run: () => {
        get().deleteTaskSilently(t.id);
        set({ ideas: [...get().ideas, idea] });
        put("ideas", idea);
      },
    });
    return t;
  },
  taskToIdea(id) {
    const t = get().tasks.find((x) => x.id === id);
    if (!t) return;
    // Подзадачи не теряем: переезжают в заметку списком.
    const steps = t.subtasks.filter((s) => !s.done).map((s) => `- ${s.title}`).join("\n");
    const notes = [t.notes, steps].filter(Boolean).join("\n\n");
    const idea: Idea = { id: uid(), title: t.title, notes, areaId: t.areaId, sort: Date.now(), createdAt: new Date().toISOString() };
    set({ ideas: [...get().ideas, idea], openTaskId: get().openTaskId === id ? null : get().openTaskId });
    put("ideas", idea);
    get().deleteTaskSilently(id);
    get().toast("Убрано в черновики", {
      label: "Вернуть",
      run: () => {
        set({ ideas: get().ideas.filter((x) => x.id !== idea.id), tasks: [...get().tasks, t] });
        del("ideas", idea.id);
        put("tasks", t);
      },
    });
  },

  setSettings(patch) {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    for (const [k, v] of Object.entries(patch)) put("settings", { id: k, value: v });
  },
  setMcp(patch) {
    const mcp = { ...get().mcp, ...patch };
    set({ mcp });
    put("settings", { id: "mcp", value: mcp });
  },

  applyExternal(changes) {
    const s = get();
    const lists = { tasks: s.tasks, reminders: s.reminders, ideas: s.ideas, areas: s.areas, projects: s.projects, tags: s.tags } as Record<string, { id: string }[]>;
    const touched = new Set<string>();
    const notes: string[] = [];
    for (const c of changes) {
      if (!(c.table in lists)) continue;
      const norm = c.table === "tasks" ? normTask : c.table === "reminders" ? normReminder : c.table === "ideas" ? normIdea : <T,>(x: T) => x;
      const list = lists[c.table].filter((x) => x.id !== c.id);
      lists[c.table] = c.row ? [...list, norm(c.row as never)] : list;
      touched.add(c.table);
      if (c.note) notes.push(c.note);
    }
    // Фокус-сессии и записи дня приходят только с других устройств.
    let sessions = s.sessions;
    let logs = s.logs;
    for (const c of changes) {
      if (c.table === "sessions") sessions = [...sessions.filter((x) => x.id !== c.id), ...(c.row ? [c.row as unknown as FocusSession] : [])];
      if (c.table === "daylogs") {
        logs = { ...logs };
        if (c.row) logs[c.id] = c.row as unknown as DayLog;
        else delete logs[c.id];
      }
    }
    if (sessions !== s.sessions || logs !== s.logs) set({ sessions, logs });
    if (!touched.size) return;
    set(Object.fromEntries([...touched].map((t) => [t, lists[t]])) as Partial<State>);
    if (notes.length) get().toast(notes.length === 1 ? `ИИ: ${notes[0]}` : `ИИ внёс изменений: ${notes.length}`);
  },

  saveLog(date, patch) {
    const prev = get().logs[date] ?? { id: date, plannedAt: null, closedAt: null, note: "" };
    const next = { ...prev, ...patch };
    set({ logs: { ...get().logs, [date]: next } });
    put("daylogs", next);
  },

  startFocus(taskId) {
    const s = get();
    if (s.focus) get().stopFocus(false);
    const t = s.tasks.find((x) => x.id === taskId);
    if (!t) return;
    set({
      focus: { taskId, startISO: new Date().toISOString(), startedAt: Date.now(), acc: 0, target: (t.duration ?? s.settings.focusMinutes) * 60, minimized: false },
      openTaskId: null,
    });
    syncFocus();
  },
  toggleFocus() {
    const f = get().focus;
    if (!f) return;
    set({ focus: f.startedAt ? { ...f, acc: focusElapsed(f), startedAt: null } : { ...f, startedAt: Date.now() } });
    syncFocus();
  },
  stopFocus(markDone) {
    const f = get().focus;
    if (!f) return;
    const seconds = Math.round(focusElapsed(f));
    if (seconds >= 60) {
      const sess: FocusSession = { id: uid(), taskId: f.taskId, date: ymd(new Date(f.startISO)), start: f.startISO, seconds };
      set({ sessions: [...get().sessions, sess] });
      put("sessions", sess);
    }
    set({ focus: null });
    syncFocus();
    const t = get().tasks.find((x) => x.id === f.taskId);
    if (markDone && t && !t.done) get().toggleTask(f.taskId);
    else if (seconds >= 60) get().toast(`Фокус записан: ${Math.round(seconds / 60)} мин`);
  },
  minimizeFocus(minimized) {
    const f = get().focus;
    if (f) set({ focus: { ...f, minimized } });
    syncFocus();
  },

  toast(text, action, ms) {
    const id = uid();
    set({ toasts: [...get().toasts.slice(-2), { id, text, action }] });
    setTimeout(() => get().dismissToast(id), ms ?? (action ? 6000 : 3500));
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  celebrate: () => set({ party: get().party + 1 }),

  exportData() {
    const s = get();
    return JSON.stringify({ app: "BTasks", version: 1, exportedAt: new Date().toISOString(), areas: s.areas, projects: s.projects, tags: s.tags, tasks: s.tasks, reminders: s.reminders, ideas: s.ideas, sessions: s.sessions, daylogs: Object.values(s.logs) }, null, 2);
  },
  async importData(json) {
    try {
      const d = JSON.parse(json);
      if (d.app !== "BTasks" || !Array.isArray(d.tasks)) return false;
      const s = get();
      await repo.replaceAll({
        areas: d.areas ?? [],
        projects: d.projects ?? [],
        tags: d.tags ?? [],
        tasks: d.tasks,
        reminders: d.reminders ?? [],
        ideas: d.ideas ?? [],
        sessions: d.sessions ?? [],
        daylogs: d.daylogs ?? [],
        settings: [...Object.entries(s.settings).map(([id, value]) => ({ id, value })), { id: "mcp", value: s.mcp }],
      } as Snapshot);
      set({ areas: d.areas ?? [], projects: d.projects ?? [], tags: d.tags ?? [], tasks: (d.tasks as Task[]).map(normTask), reminders: ((d.reminders ?? []) as Reminder[]).map(normReminder), ideas: ((d.ideas ?? []) as Idea[]).map(normIdea), sessions: d.sessions ?? [], logs: Object.fromEntries((d.daylogs ?? []).map((l: DayLog) => [l.id, l])), view: { kind: "today" } });
      return true;
    } catch {
      return false;
    }
  },

  // служебное: удаление без тоста (для отмены)
  deleteTaskSilently(id) {
    set({ tasks: get().tasks.filter((x) => x.id !== id) });
    del("tasks", id);
  },
}));

/** Новая задача наследует контекст экрана, на котором её создают. */
export function viewDefaults(s: Pick<State, "view" | "calDate" | "calMode" | "tags">): Partial<Draft> {
  const v = s.view;
  switch (v.kind) {
    case "today":
      return { date: today() };
    case "calendar":
      return s.calMode === "day" ? { date: s.calDate } : {};
    case "area":
      return { areaId: v.id };
    case "project":
      return { projectId: v.id };
    case "tag": {
      const tag = s.tags.find((t) => t.id === v.id);
      return tag ? { tagNames: [tag.name.toLowerCase()] } : {};
    }
    default:
      return {};
  }
}

/**
 * Синхронизация по сети живёт в Rust и пишет прямо в базу. Окну остаётся
 * запустить её после того, как таблицы созданы, и сразу подтягивать пришедшее.
 */
function startSync() {
  if (!lansync.available) return;
  lansync.init().catch((e) => console.warn("[lansync]", e));
  lansync.onApplied((a) => {
    repo?.poke();
    const { toast, openSettings } = useStore.getState();
    if (a.conflicts) toast(`Расхождения с «${a.peer}»: ${a.conflicts}. Победила более поздняя правка`, { label: "Посмотреть", run: () => openSettings("devices") }, 12000);
    else if (a.rows) toast(`Обновлено с «${a.peer}»`);
  });
}

/** Тема для окон-спутников: они не читают базу и берут оформление у главного окна. */
export const themeContext = () => ({ themeId: useStore.getState().settings.themeId, dark: document.documentElement.dataset.theme === "dark" });

/** Состояние фокуса для мини-виджета в отдельном окне. */
export function focusPayload() {
  const s = useStore.getState();
  const f = s.focus;
  const theme = themeContext();
  if (!f) return { active: false, ...theme };
  const t = s.tasks.find((x) => x.id === f.taskId);
  return { active: true, ...theme, title: t?.title ?? "", startedAt: f.startedAt, acc: f.acc, target: f.target };
}
function syncFocus() {
  const f = useStore.getState().focus;
  emit("focus-state", focusPayload());
  void showFocusWidget(!!f && f.minimized);
}

/** Напоминания: проверяем раз в 20 секунд, каждое показываем один раз. */
export function startReminders() {
  const tick = () => {
    const s = useStore.getState();
    const t0 = today();
    const now = nowMin();
    for (const t of s.tasks) {
      if (t.done || t.remind === null || !t.time || t.date !== t0) continue;
      const at = toMin(t.time);
      const key = `${t.date} ${t.time}`;
      if (t.remindedAt === key) continue;
      if (now >= at - t.remind && now <= at + 10) {
        s.updateTask(t.id, { remindedAt: key });
        void notify(t.title, t.remind > 0 && now < at ? `Начало в ${t.time}` : `Сейчас, ${t.time}`);
      }
    }
    fireReminders();
  };
  tick();
  return window.setInterval(tick, 20000);
}

/** Пропущенное, пока компьютер спал или приложение было закрыто, показываем, если прошло не больше 12 часов. */
const MISSED_WINDOW = 12 * 60;

function fireReminders() {
  const s = useStore.getState();
  const now = nowStamp();
  for (const r of s.reminders) {
    if (!r.active) continue;
    const due = [r.snoozeAt, r.nextAt].filter((x): x is string => !!x).sort()[0];
    if (!due || due > now) continue;
    const bySnooze = due === r.snoozeAt;
    const late = due < addMinutes(now, -2);
    if (due >= addMinutes(now, -MISSED_WINDOW)) {
      void notify(r.title, late ? `Было на ${stampTime(due)}` : r.notes || `Напоминание, ${stampTime(due)}`);
      s.toast(`Напоминание: ${r.title}`, { label: "Отложить на 10 мин", run: () => useStore.getState().snoozeReminder(r.id, 10) }, 20000);
    }
    // Следующее срабатывание считаем от «сейчас»: всё пропущенное догонять не нужно.
    const patch: Partial<Reminder> = bySnooze ? { snoozeAt: null } : { lastAt: due };
    if (!bySnooze || (r.nextAt && r.nextAt <= now)) {
      const nextAt = nextAfter(r, now);
      Object.assign(patch, { nextAt, lastAt: due, active: !!nextAt });
    }
    const next = { ...r, ...patch };
    if (!next.nextAt && !next.snoozeAt) next.active = false;
    useStore.setState({ reminders: useStore.getState().reminders.map((x) => (x.id === r.id ? next : x)) });
    put("reminders", next);
  }
}

export function normTask(t: Task): Task {
  return { ...t, tags: t.tags ?? [], subtasks: t.subtasks ?? [], notes: t.notes ?? "", priority: t.priority ?? 0 };
}
export function normIdea(x: Partial<Idea> & { id: ID }): Idea {
  return { title: "", areaId: null, sort: 0, createdAt: new Date().toISOString(), ...x, notes: x.notes ?? "" } as Idea;
}
export function normReminder(r: Partial<Reminder> & { id: ID }): Reminder {
  const base: Omit<Reminder, "id"> = { title: "", notes: "", date: today(), time: "09:00", repeat: null, active: true, areaId: null, nextAt: null, snoozeAt: null, lastAt: null, createdAt: new Date().toISOString() };
  const out = { ...base, ...r } as Reminder;
  // null из базы не должен затирать значения по умолчанию у обязательных полей
  if (out.notes == null) out.notes = "";
  if (out.active == null) out.active = true;
  return out;
}

// ——— выборки ———
const prio = (t: Task) => t.priority || 4;
export const byPlan = (a: Task, b: Task) =>
  Number(a.done) - Number(b.done) ||
  (a.date ?? "9").localeCompare(b.date ?? "9") ||
  (a.time ?? "99").localeCompare(b.time ?? "99") ||
  prio(a) - prio(b) ||
  a.sort - b.sort;

export function streak(logs: Record<string, DayLog>) {
  let n = 0;
  let d = logs[today()]?.closedAt ? today() : addDays(today(), -1);
  while (logs[d]?.closedAt) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}
