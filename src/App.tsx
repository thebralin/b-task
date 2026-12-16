import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { emit, listen, setGlobalHotkey, showQuickWindow, win } from "./lib/platform";
import { focusPayload, startReminders, themeContext, useStore } from "./store";
import { Sidebar, Titlebar } from "./components/Shell";
import { ListView, TodayView } from "./components/Lists";
import { CalendarView } from "./components/Calendar";
import { TaskDetail } from "./components/TaskDetail";
import { Confetti, QuickAdd, Search, SettingsDialog, Toasts } from "./components/Overlays";
import { Rituals } from "./components/Rituals";
import { RemindersView } from "./components/Reminders";
import { IdeasView } from "./components/Ideas";
import { FocusOverlay, FocusWatch } from "./components/Focus";
import { applyTheme, resolveMode, themeById } from "./themes";

function useTheme() {
  const ready = useStore((s) => s.ready);
  const theme = useStore((s) => s.settings.theme);
  const themeId = useStore((s) => s.settings.themeId);
  const [system, setSystem] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => setSystem(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const want = theme === "dark" || (theme === "system" && system);
  const dark = resolveMode(themeById(themeId), want) === "dark";
  useEffect(() => {
    // До загрузки базы держим тему из кэша, иначе мигнёт оформление по умолчанию.
    if (!ready) return;
    applyTheme(themeId, dark);
    emit("focus-state", focusPayload());
  }, [ready, themeId, dark]);
  return dark;
}

export default function App() {
  const ready = useStore((s) => s.ready);
  const view = useStore((s) => s.view);
  const hotkey = useStore((s) => s.settings.hotkey);
  const openTask = useStore((s) => s.tasks.find((t) => t.id === s.openTaskId));
  const focus = useStore((s) => s.focus);
  const dark = useTheme();

  // Глобальный быстрый ввод: в приложении — отдельное окно, в браузере — обычная шторка.
  const globalQuick = useCallback(async () => {
    emit("quick-context", themeContext());
    if (!(await showQuickWindow())) useStore.getState().openQuick();
  }, []);

  useEffect(() => {
    void useStore.getState().init();
  }, []);

  useEffect(() => {
    if (!ready) return;
    const timer = startReminders();
    const s = () => useStore.getState();
    const offs = [
      listen<string>("quick-add", (text) => {
        const t = s().addFromText(text);
        if (t) s().toast("Задача добавлена");
      }),
      listen("tray-quick-add", () => void globalQuick()),
      listen("focus-hello", () => emit("focus-state", focusPayload())),
      listen<string>("focus-cmd", (cmd) => {
        if (cmd === "toggle") s().toggleFocus();
        if (cmd === "done") s().stopFocus(true);
        if (cmd === "open") {
          void win.show();
          s().minimizeFocus(false);
        }
      }),
    ];
    return () => {
      clearInterval(timer);
      offs.forEach((f) => f());
    };
  }, [ready, globalQuick]);

  useEffect(() => {
    if (!ready) return;
    void setGlobalHotkey(hotkey, globalQuick).then((ok) => {
      if (!ok) useStore.getState().toast(`Сочетание ${hotkey} занято. Поменяй его в настройках`);
    });
    // регистрируем один раз при запуске; смену обрабатывают настройки
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName);
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyK") {
        e.preventDefault();
        return s.set("searchOpen", !s.searchOpen);
      }
      if (e.key === "Escape") {
        if (s.quick.open) return s.closeQuick();
        if (s.searchOpen) return s.set("searchOpen", false);
        if (s.settingsOpen) return s.set("settingsOpen", false);
        if (s.ritual) return s.set("ritual", null);
        if (s.focus && !s.focus.minimized) return s.minimizeFocus(true);
        if (s.openTaskId) return s.openTask(null);
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (s.quick.open || s.searchOpen || s.settingsOpen || s.ritual) return;
      if (s.focus && !s.focus.minimized) {
        if (e.code === "Space") (e.preventDefault(), s.toggleFocus());
        return;
      }
      // По физическим клавишам: работает и в русской раскладке.
      const map: Record<string, () => void> = {
        KeyN: () => s.openQuick(),
        KeyT: () => s.setView({ kind: "today" }),
        KeyI: () => s.setView({ kind: "inbox" }),
        KeyU: () => s.setView({ kind: "upcoming" }),
        KeyR: () => s.setView({ kind: "reminders" }),
        KeyX: () => s.setView({ kind: "ideas" }),
        KeyD: () => s.setCal("day"),
        KeyW: () => s.setCal("week"),
        KeyM: () => s.setCal("month"),
        Slash: () => s.set("searchOpen", true),
      };
      if (map[e.code]) {
        e.preventDefault();
        map[e.code]();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!ready) return <div className="app" />;
  const viewKey = view.kind + ((view as { id?: string }).id ?? "");

  return (
    <div className="app">
      <Titlebar dark={dark} />
      <Sidebar />
      <main className="main">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={viewKey} style={{ flex: 1, minWidth: 0, display: "flex" }} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.08 } }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
            {view.kind === "today" ? <TodayView /> : view.kind === "calendar" ? <CalendarView /> : view.kind === "reminders" ? <RemindersView /> : view.kind === "ideas" ? <IdeasView /> : <ListView />}
          </motion.div>
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {openTask && (
            <motion.aside className="detail" key="detail" initial={{ width: 0, opacity: 0 }} animate={{ width: 380, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={{ type: "spring", stiffness: 420, damping: 38 }}>
              <TaskDetail key={openTask.id} task={openTask} />
            </motion.aside>
          )}
        </AnimatePresence>
        <AnimatePresence>{focus && !focus.minimized && <FocusOverlay key="focus" />}</AnimatePresence>
      </main>
      <FocusWatch />
      <QuickAdd />
      <Search />
      <SettingsDialog onHotkey={globalQuick} />
      <Rituals />
      <Toasts />
      <Confetti />
    </div>
  );
}
