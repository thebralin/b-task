import type { Area, Project, Tag, Task, FocusSession, DayLog, Reminder, Idea } from "./types";
import { addDays, today, uid } from "./date";
import { scheduleNext } from "./reminders";

const task = (p: Partial<Task>): Task => ({
  id: uid(),
  title: "",
  notes: "",
  areaId: null,
  projectId: null,
  tags: [],
  date: null,
  time: null,
  duration: null,
  priority: 0,
  done: false,
  doneAt: null,
  subtasks: [],
  recurrence: null,
  remind: null,
  remindedAt: null,
  sort: Date.now() + Math.random(),
  createdAt: new Date().toISOString(),
  ...p,
});
export const blankTask = task;

export function firstRun() {
  const areas: Area[] = [
    { id: uid(), name: "Работа", color: "red", shape: "square", sort: 1 },
    { id: uid(), name: "Быт", color: "saffron", shape: "triangle", sort: 2 },
    { id: uid(), name: "Личное", color: "sea", shape: "circle", sort: 3 },
  ];
  const t = today();
  const tasks: Task[] = [
    task({ title: "Нажми N и напиши: завтра 10:00 позвонить в банк #быт", date: t, priority: 1 }),
    task({ title: "Перетащи эту задачу на время в календаре", date: t, areaId: areas[2].id }),
    task({
      title: "Открой меня: внутри подзадачи и повтор",
      date: t,
      areaId: areas[2].id,
      subtasks: [
        { id: uid(), title: "Отметь подзадачу", done: false },
        { id: uid(), title: "Настрой повтор", done: false },
      ],
    }),
    task({ title: "Вечером нажми «Закрыть день»", date: t }),
  ];
  return { areas, projects: [] as Project[], tags: [] as Tag[], tasks };
}

/** Насыщенные данные для просмотра интерфейса: откройте в браузере с ?demo */
export function demo() {
  const [work, home, me]: Area[] = [
    { id: "a-work", name: "Работа", color: "red", shape: "square", sort: 1 },
    { id: "a-home", name: "Быт", color: "saffron", shape: "triangle", sort: 2 },
    { id: "a-me", name: "Личное", color: "sea", shape: "circle", sort: 3 },
  ];
  const projects: Project[] = [
    { id: "p-rel", areaId: work.id, name: "Релиз 2.4", sort: 1 },
    { id: "p-hire", areaId: work.id, name: "Найм", sort: 2 },
    { id: "p-rep", areaId: home.id, name: "Ремонт кухни", sort: 1 },
    { id: "p-trip", areaId: me.id, name: "Поездка в Алматы", sort: 1 },
  ];
  const tags: Tag[] = [
    { id: "t-call", name: "звонки" },
    { id: "t-buy", name: "покупки" },
    { id: "t-deep", name: "глубокая" },
  ];
  const t = today();
  const sub = (title: string, done = false) => ({ id: uid(), title, done });
  const done = (p: Partial<Task>) => task({ ...p, done: true, doneAt: new Date().toISOString() });
  const tasks: Task[] = [
    done({ title: "Разобрать почту", date: t, time: "09:00", duration: 30, areaId: work.id }),
    done({ title: "Планёрка команды", date: t, time: "10:00", duration: 45, areaId: work.id, recurrence: { kind: "weekdays", interval: 1 } }),
    task({ title: "Дописать спецификацию экспорта", date: t, time: "11:00", duration: 120, areaId: work.id, projectId: "p-rel", priority: 1, tags: ["t-deep"], subtasks: [sub("Формат CSV", true), sub("Права доступа", true), sub("Граничные случаи"), sub("Отдать на ревью")] }),
    task({ title: "Обед и прогулка", date: t, time: "13:30", duration: 60, areaId: me.id }),
    task({ title: "Собеседование: дизайнер", date: t, time: "15:00", duration: 60, areaId: work.id, projectId: "p-hire", priority: 2, remind: 10 }),
    task({ title: "Позвонить мастеру по столешнице", date: t, time: "16:30", duration: 15, areaId: home.id, projectId: "p-rep", tags: ["t-call"] }),
    task({ title: "Зал", date: t, time: "19:00", duration: 90, areaId: me.id, recurrence: { kind: "weekly", interval: 1, days: [2, 4, 6] } }),
    task({ title: "Купить фильтр для воды", date: t, areaId: home.id, tags: ["t-buy"] }),
    task({ title: "Ответить Айгерим про отпуск", date: t, areaId: work.id, priority: 3 }),
    task({ title: "Оплатить интернет", date: addDays(t, -1), areaId: home.id, priority: 1, recurrence: { kind: "monthly", interval: 1 } }),
    task({ title: "Ревью пул-реквестов", date: addDays(t, 1), time: "10:30", duration: 60, areaId: work.id, projectId: "p-rel" }),
    task({ title: "Стоматолог", date: addDays(t, 1), time: "17:00", duration: 60, areaId: me.id, priority: 1, remind: 60 }),
    task({ title: "Выбрать плитку для фартука", date: addDays(t, 2), time: "12:00", duration: 90, areaId: home.id, projectId: "p-rep" }),
    task({ title: "Демо для заказчика", date: addDays(t, 2), time: "15:00", duration: 60, areaId: work.id, projectId: "p-rel", priority: 1 }),
    task({ title: "Забронировать отель", date: addDays(t, 3), areaId: me.id, projectId: "p-trip" }),
    task({ title: "Ужин с родителями", date: addDays(t, 3), time: "19:00", duration: 120, areaId: me.id }),
    task({ title: "Ретро спринта", date: addDays(t, -1), time: "16:00", duration: 60, areaId: work.id, done: true, doneAt: new Date().toISOString() }),
    task({ title: "Генеральная уборка", date: addDays(t, 4), time: "11:00", duration: 120, areaId: home.id }),
    task({ title: "Собрать фидбек после демо", date: addDays(t, 6), areaId: work.id, projectId: "p-rel" }),
    task({ title: "Продлить страховку на машину", date: addDays(t, 9), areaId: home.id, priority: 2 }),
    task({ title: "День рождения Данияра", date: addDays(t, 12), areaId: me.id }),
    task({ title: "Квартальный отчёт", date: addDays(t, 15), areaId: work.id, priority: 1 }),
    task({ title: "Найти подарок сестре", tags: ["t-buy"] }),
  ];
  const at = (h: number, m: number) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  const sessions: FocusSession[] = [
    { id: uid(), taskId: tasks[0].id, date: t, start: at(9, 5), seconds: 22 * 60 },
    { id: uid(), taskId: tasks[2].id, date: t, start: at(11, 10), seconds: 48 * 60 },
  ];
  const daylogs: DayLog[] = [1, 2, 3].map((n) => ({ id: addDays(t, -n), plannedAt: at(9, 0), closedAt: at(21, 0), note: "" }));
  const rem = (p: Partial<Reminder>): Reminder => {
    const r: Reminder = { id: uid(), title: "", notes: "", date: t, time: "09:00", repeat: null, active: true, areaId: null, nextAt: null, snoozeAt: null, lastAt: null, createdAt: new Date().toISOString(), ...p };
    return { ...r, nextAt: scheduleNext(r) };
  };
  const reminders: Reminder[] = [
    rem({ title: "Выпить воды", time: "10:00", repeat: { kind: "hourly", interval: 2, until: "18:00", days: [1, 2, 3, 4, 5] }, areaId: me.id }),
    rem({ title: "Витамины", time: "08:30", repeat: { kind: "daily", interval: 1 }, areaId: me.id }),
    rem({ title: "Оплатить аренду", date: addDays(t, 5), time: "10:00", repeat: { kind: "monthly", interval: 1 }, areaId: home.id }),
    rem({ title: "Забрать посылку на почте", date: addDays(t, 1), time: "18:30", areaId: home.id }),
    rem({ title: "Отправить таймшит", time: "17:30", repeat: { kind: "weekly", interval: 1, days: [5] }, areaId: work.id }),
  ];
  const idea = (title: string, areaId: string | null = null, days = 0, notes = ""): Idea => ({ id: uid(), title, notes, areaId, sort: Date.now() - days * 86400000, createdAt: new Date(Date.now() - days * 86400000).toISOString() });
  const ideas: Idea[] = [
    idea("Разобрать гардероб", home.id, 12, "Зимнее — наверх, ненужное — на благотворительность"),
    idea("Собрать любимые плейлисты", me.id, 6),
    idea("Подготовить подарки к Новому году", me.id, 3),
    idea("Автоотчёты по пятницам", work.id, 9),
    idea("Повесить полку в прихожей", home.id, 20),
    idea("Посмотреть курс по Rust", null, 1),
  ];
  return { areas: [work, home, me], projects, tags, tasks, reminders, ideas, sessions, daylogs };
}
