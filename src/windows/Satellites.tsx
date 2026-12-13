import { useEffect, useState } from "react";
import { ArrowsOutSimple, Check, Pause, Play } from "@phosphor-icons/react";
import { clock } from "../lib/date";
import { emit, listen, win } from "../lib/platform";
import { SmartInput } from "../components/bits";
import { applyTheme } from "../themes";

interface ThemeCtx {
  themeId: string;
  dark: boolean;
}
const setTheme = (p: ThemeCtx) => applyTheme(p.themeId, p.dark);

/** Окно быстрого ввода: появляется по глобальному сочетанию поверх любой программы. */
export function QuickWindow() {
  const [round, setRound] = useState(0);
  useEffect(() => {
    document.body.classList.add("bare");
    const un = listen<ThemeCtx>("quick-context", (p) => {
      setTheme(p);
      setRound((r) => r + 1);
    });
    const unBlur = win.onBlur(() => win.hide());
    return () => (un(), unBlur());
  }, []);
  return (
    <div className="qw">
      <div className="sheet">
        <SmartInput
          key={round}
          autoFocus
          placeholder="Что нужно сделать?"
          onEscape={() => win.hide()}
          onSubmit={(text) => {
            emit("quick-add", text);
            void win.hide();
          }}
        />
        <div className="sheet-foot">
          <span>
            <b>завтра 15:00</b>, <b>в пятницу</b>, <b>30м</b>, <b>#тег</b>, <b>@проект</b>, <b>!1</b>
          </span>
          <span className="spacer" />
          <kbd>Enter</kbd> сохранить <kbd>Esc</kbd> закрыть
        </div>
      </div>
    </div>
  );
}

interface FocusPayload extends ThemeCtx {
  active: boolean;
  title?: string;
  startedAt?: number | null;
  acc?: number;
  target?: number;
}

/** Мини-таймер поверх окон: виден, пока работаешь в другой программе. */
export function FocusWidget() {
  const [f, setF] = useState<FocusPayload>({ active: false, dark: false, themeId: "" });
  const [, tick] = useState(0);
  useEffect(() => {
    document.body.classList.add("bare");
    const un = listen<FocusPayload>("focus-state", (p) => {
      setTheme(p);
      setF(p);
    });
    emit("focus-hello");
    const i = setInterval(() => tick((x) => x + 1), 500);
    return () => (un(), clearInterval(i));
  }, []);
  if (!f.active) return null;
  const el = (f.acc ?? 0) + (f.startedAt ? (Date.now() - f.startedAt) / 1000 : 0);
  const left = (f.target ?? 0) - el;
  return (
    <div className="fw">
      <div className={`fw-in ${f.startedAt ? "" : "paused"}`} data-tauri-drag-region>
        <div className="t">
          <b>{left >= 0 ? clock(left) : `+${clock(-left)}`}</b>
          <span>{f.title}</span>
        </div>
        <button title={f.startedAt ? "Пауза" : "Продолжить"} onClick={() => emit("focus-cmd", "toggle")}>
          {f.startedAt ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
        </button>
        <button className="w" title="Задача сделана" onClick={() => emit("focus-cmd", "done")}>
          <Check size={16} weight="bold" />
        </button>
        <button title="Открыть BTasks" onClick={() => emit("focus-cmd", "open")}>
          <ArrowsOutSimple size={16} weight="bold" />
        </button>
      </div>
    </div>
  );
}
