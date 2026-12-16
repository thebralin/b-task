import { useEffect, useMemo, useRef, useState } from "react";
import { MagnifyingGlass, X } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { humanDate, humanDuration } from "../lib/date";
import { parse } from "../lib/parse";
import { isTauri, setGlobalHotkey } from "../lib/platform";
import { useStore, type SettingsTab } from "../store";
import { Mark, SmartInput } from "./bits";
import { cssVar, modesOf, themeById, THEMES } from "../themes";
import { AiAccess } from "./AiAccess";
import { Devices } from "./Devices";

const pop = {
  initial: { opacity: 0, scale: 0.94, y: -14 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.97, y: -8, transition: { duration: 0.14 } },
  transition: { type: "spring" as const, stiffness: 460, damping: 30 },
};
const fade = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } };

export function Scrim({ children, onClose, center }: { children: React.ReactNode; onClose: () => void; center?: boolean }) {
  return (
    <motion.div className={`scrim ${center ? "center" : ""}`} {...fade} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div {...pop} style={{ display: "flex", justifyContent: "center", width: "100%", maxHeight: "100%" }}>
        {children}
      </motion.div>
    </motion.div>
  );
}

export function QuickAdd() {
  const quick = useStore((s) => s.quick);
  const { closeQuick, addFromText, toast } = useStore.getState();
  const areas = useStore((s) => s.areas);
  const projects = useStore((s) => s.projects);
  // Что задача получит и без слов: контекст экрана или выбранный слот календаря.
  const d = quick.defaults;
  const [text, setText] = useState("");
  useEffect(() => {
    if (quick.open) setText("");
  }, [quick.open]);
  const typed = useMemo(() => parse(text).draft, [text]);
  const chips = [
    d.date && typed.date === undefined ? humanDate(d.date) : "",
    d.time && typed.time === undefined ? d.time : "",
    d.duration && typed.duration === undefined ? humanDuration(d.duration) : "",
    typed.place ? "" : d.projectId ? projects.find((p) => p.id === d.projectId)?.name ?? "" : d.areaId ? areas.find((a) => a.id === d.areaId)?.name ?? "" : "",
    ...(d.tagNames ?? []).map((t) => `#${t}`),
  ].filter(Boolean);
  return (
    <AnimatePresence>
      {quick.open && (
        <motion.div className="scrim" {...fade} onMouseDown={(e) => e.target === e.currentTarget && closeQuick()}>
          <motion.div className="sheet" {...pop}>
            <SmartInput
              autoFocus
              value={text}
              onChange={setText}
              placeholder="Что нужно сделать?"
              onEscape={closeQuick}
              onSubmit={(text) => {
                const t = addFromText(text, quick.defaults);
                if (t) toast(t.date ? `Добавлено: ${humanDate(t.date).toLowerCase()}${t.time ? ` в ${t.time}` : ""}` : "Добавлено во «Входящие»");
              }}
            />
            {chips.length > 0 && (
              <div className="smart-hint" style={{ padding: "0 14px 6px" }}>
                {chips.map((c) => (
                  <span key={c} className="chip plain">
                    {c}
                  </span>
                ))}
              </div>
            )}
            <div className="sheet-foot">
              <span>
                Пиши как думаешь: <b>завтра 15:00</b>, <b>в пятницу</b>, <b>30м</b>, <b>#тег</b>, <b>@проект</b>, <b>!1</b>, <b>каждый день</b>
              </span>
              <span className="spacer" />
              <kbd>Enter</kbd>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Search() {
  const open = useStore((s) => s.searchOpen);
  const tasks = useStore((s) => s.tasks);
  const areas = useStore((s) => s.areas);
  const { set, openTask } = useStore.getState();
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setQ("");
      setIdx(0);
      setTimeout(() => input.current?.focus(), 30);
    }
  }, [open]);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const pool = s ? tasks.filter((t) => t.title.toLowerCase().includes(s) || t.notes.toLowerCase().includes(s)) : tasks.filter((t) => !t.done);
    return pool.sort((a, b) => Number(a.done) - Number(b.done) || b.createdAt.localeCompare(a.createdAt)).slice(0, 30);
  }, [q, tasks]);
  const close = () => set("searchOpen", false);
  const pick = (i: number) => {
    const t = results[i];
    if (!t) return;
    close();
    openTask(t.id);
  };
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="scrim" {...fade} onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <motion.div className="sheet" {...pop}>
            <div className="smart" style={{ height: 50 }}>
              <MagnifyingGlass size={18} weight="bold" style={{ transform: "none" }} />
              <input
                ref={input}
                autoFocus
                value={q}
                placeholder="Найти задачу"
                style={{ flex: 1, border: 0, outline: 0, background: "none", fontSize: 17 }}
                onChange={(e) => (setQ(e.target.value), setIdx(0))}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Escape") close();
                  if (e.key === "ArrowDown") (e.preventDefault(), setIdx(Math.min(idx + 1, results.length - 1)));
                  if (e.key === "ArrowUp") (e.preventDefault(), setIdx(Math.max(idx - 1, 0)));
                  if (e.key === "Enter") pick(idx);
                }}
              />
            </div>
            <div className="results">
              {results.map((t, i) => (
                <button key={t.id} className={`result ${i === idx ? "on" : ""} ${t.done ? "done" : ""}`} onMouseEnter={() => setIdx(i)} onClick={() => pick(i)}>
                  <Mark area={areas.find((a) => a.id === t.areaId)} />
                  <span>{t.title}</span>
                  <small>{t.date ? humanDate(t.date) : ""}</small>
                </button>
              ))}
              {!results.length && <div style={{ padding: "18px 12px", color: "var(--ink-3)" }}>Ничего не нашлось. Попробуй другое слово.</div>}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function SettingsDialog({ onHotkey }: { onHotkey: () => void }) {
  const open = useStore((s) => s.settingsOpen);
  const st = useStore((s) => s.settings);
  const { set, setSettings, exportData, importData, toast } = useStore.getState();
  const file = useRef<HTMLInputElement>(null);
  const [hotkey, setHotkey] = useState(st.hotkey);
  useEffect(() => setHotkey(st.hotkey), [st.hotkey, open]);
  const close = () => set("settingsOpen", false);
  const oneMode = modesOf(themeById(st.themeId)).length === 1;
  const tab = useStore((s) => s.settingsTab);
  const setTab = (t: SettingsTab) => set("settingsTab", t);

  const applyHotkey = async () => {
    if (hotkey === st.hotkey) return;
    const ok = await setGlobalHotkey(hotkey, onHotkey);
    if (ok) {
      setSettings({ hotkey });
      toast(hotkey ? `Быстрый ввод теперь на ${hotkey}` : "Глобальное сочетание отключено");
    } else {
      toast("Это сочетание занято или записано с ошибкой");
      void setGlobalHotkey(st.hotkey, onHotkey);
      setHotkey(st.hotkey);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <Scrim center onClose={close}>
          <div className="dialog" style={{ width: "min(680px, 100%)" }}>
            <div className="dialog-head">
              <h2>Настройки</h2>
              <div className="seg">
                {(["main", "ai", "devices"] as const).map((t) => (
                  <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
                    {tab === t && <motion.span layoutId="set-tab" className="thumb" transition={{ type: "spring", stiffness: 520, damping: 36 }} />}
                    {{ main: "Основное", ai: "Доступ для ИИ", devices: "Устройства" }[t]}
                  </button>
                ))}
              </div>
              <button className="icon-btn" onClick={close} aria-label="Закрыть">
                <X size={16} weight="bold" />
              </button>
            </div>
            <div className="dialog-body">
              {tab === "ai" ? (
                <AiAccess />
              ) : tab === "devices" ? (
                <Devices />
              ) : (
              <div className="set-grid">
                <label>Как к тебе обращаться</label>
                <input className="inp" value={st.name} placeholder="Имя" onChange={(e) => setSettings({ name: e.target.value })} />

                <label style={{ alignSelf: "start", paddingTop: 6 }}>Оформление</label>
                <div className="themes">
                  {THEMES.map((t) => {
                    const p = (t.light ?? t.dark)!;
                    const q = t.dark ?? t.light!;
                    return (
                      <button key={t.id} className={`theme-card ${st.themeId === t.id ? "on" : ""}`} onClick={() => setSettings({ themeId: t.id })} title={t.hint}>
                        <span className="theme-prev" style={{ background: p.bg, borderColor: p.line }}>
                          <i style={{ background: p.side }} />
                          <b style={{ background: p.accent }} />
                          <s style={{ background: p.ink }} />
                          <u style={{ background: q.bg }}>
                            <b style={{ background: q.accent }} />
                          </u>
                        </span>
                        <span className="theme-name">{t.name}</span>
                        <small>{t.hint}</small>
                      </button>
                    );
                  })}
                </div>

                <label>Режим</label>
                <div>
                  <div className="seg" style={{ justifySelf: "start", display: "inline-flex" }}>
                    {(["light", "dark", "system"] as const).map((t) => (
                      <button key={t} className={st.theme === t ? "on" : ""} disabled={oneMode} onClick={() => setSettings({ theme: t })}>
                        {st.theme === t && <motion.span layoutId="theme-thumb" className="thumb" />}
                        {{ light: "Светлая", dark: "Тёмная", system: "Как в системе" }[t]}
                      </button>
                    ))}
                  </div>
                  {oneMode && <small>У этого оформления только {modesOf(themeById(st.themeId))[0] === "dark" ? "тёмный" : "светлый"} режим.</small>}
                </div>

                <label>Быстрый ввод</label>
                <div>
                  <input className="inp" value={hotkey} onChange={(e) => setHotkey(e.target.value)} onBlur={applyHotkey} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} placeholder="Ctrl+Shift+Space" />
                  <small>{isTauri ? "Работает поверх любых программ. Формат: Ctrl+Shift+Space, Alt+N." : "Глобальное сочетание работает в установленном приложении."}</small>
                </div>

                <label>Рабочий день</label>
                <div className="row">
                  <span style={{ color: "var(--ink-3)" }}>с</span>
                  <input className="inp" type="number" min={0} max={23} style={{ width: 62 }} value={st.dayStart} onChange={(e) => setSettings({ dayStart: Math.min(23, Math.max(0, Number(e.target.value))) })} />
                  <span style={{ color: "var(--ink-3)" }}>до</span>
                  <input className="inp" type="number" min={1} max={24} style={{ width: 62 }} value={st.dayEnd} onChange={(e) => setSettings({ dayEnd: Math.min(24, Math.max(1, Number(e.target.value))) })} />
                  <span style={{ color: "var(--ink-3)" }}>часов</span>
                </div>

                <label>Фокус по умолчанию</label>
                <div className="row">
                  <input className="inp" type="number" min={5} max={180} style={{ width: 70 }} value={st.focusMinutes} onChange={(e) => setSettings({ focusMinutes: Math.max(5, Number(e.target.value) || 25) })} />
                  <span style={{ color: "var(--ink-3)" }}>минут, если у задачи нет длительности</span>
                </div>

                <label>Напоминать</label>
                <select className="inp" style={{ justifySelf: "start" }} value={st.defaultRemind ?? ""} onChange={(e) => setSettings({ defaultRemind: e.target.value === "" ? null : Number(e.target.value) })}>
                  <option value="">Только когда попрошу</option>
                  <option value={0}>В момент начала</option>
                  <option value={5}>За 5 минут</option>
                  <option value={10}>За 10 минут</option>
                  <option value={30}>За 30 минут</option>
                </select>

                <label>Резервная копия</label>
                <div className="row">
                  <button
                    className="btn ghost small"
                    onClick={() => {
                      const a = document.createElement("a");
                      a.href = URL.createObjectURL(new Blob([exportData()], { type: "application/json" }));
                      a.download = `btasks-${new Date().toISOString().slice(0, 10)}.json`;
                      a.click();
                      toast("Копия сохранена в «Загрузки»");
                    }}
                  >
                    Сохранить в файл
                  </button>
                  <button className="btn ghost small" onClick={() => file.current?.click()}>
                    Восстановить из файла
                  </button>
                  <input
                    ref={file}
                    type="file"
                    accept="application/json"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const ok = await importData(await f.text());
                      toast(ok ? "Данные восстановлены" : "Не получилось: это не файл копии BTasks");
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>
              )}
            </div>
            <div className="dialog-foot">
              <span style={{ color: "var(--ink-3)", fontSize: 12.5 }}>
                <kbd>N</kbd> новая задача, <kbd>T</kbd> сегодня, <kbd>R</kbd> напоминания, <kbd>X</kbd> черновики, <kbd>D</kbd> <kbd>W</kbd> <kbd>M</kbd> календарь, <kbd>Ctrl K</kbd> поиск
              </span>
            </div>
          </div>
        </Scrim>
      )}
    </AnimatePresence>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div className="toasts">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} layout className={`toast ${t.action ? "" : "noact"}`} initial={{ opacity: 0, y: 24, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.95 }} transition={{ type: "spring", stiffness: 480, damping: 30 }}>
            {t.text}
            {t.action && (
              <button
                onClick={() => {
                  t.action!.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/** Конфетти в цветах текущей темы. */
export function Confetti() {
  const party = useStore((s) => s.party);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!party || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const cv = ref.current!;
    const ctx = cv.getContext("2d")!;
    const dpr = devicePixelRatio || 1;
    cv.width = innerWidth * dpr;
    cv.height = innerHeight * dpr;
    ctx.scale(dpr, dpr);
    // Цвета берём у текущей темы: акцент, его оттенки и пара дополнительных.
    const colors = ["accent", "accent-strong", "accent-soft", "ink", "accent", "pri-2", "ok"].map(cssVar);
    const parts = Array.from({ length: 150 }, (_, i) => {
      const left = i % 2 === 0;
      const ang = (left ? -Math.PI / 3 : (-2 * Math.PI) / 3) + (Math.random() - 0.5) * 0.9;
      const v = 11 + Math.random() * 13;
      return { x: left ? -10 : innerWidth + 10, y: innerHeight * 0.72, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v, r: 4 + Math.random() * 6, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, c: colors[i % colors.length], round: i % 3 === 0 };
    });
    let raf = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      const life = (now - t0) / 3200;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of parts) {
        p.vy += 0.32;
        p.vx *= 0.99;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - Math.max(0, life - 0.6) / 0.4);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.c;
        if (p.round) {
          ctx.beginPath();
          ctx.arc(0, 0, p.r / 2, 0, Math.PI * 2);
          ctx.fill();
        } else ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2 + Math.abs(Math.sin(p.rot * 2)) * p.r * 0.4);
        ctx.restore();
      }
      if (life < 1) raf = requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, innerWidth, innerHeight);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [party]);
  return <canvas ref={ref} className="confetti" />;
}
