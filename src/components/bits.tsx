import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Plus } from "@phosphor-icons/react";
import { motion } from "motion/react";
import type { Area, Task } from "../lib/types";
import { AREA_COLORS } from "../lib/types";
import { parse } from "../lib/parse";
import { useStore } from "../store";

/** Цвет сферы. Без сферы — нейтральный цвет темы (CSS-переменная, поэтому рисуем через style). */
export const areaHex = (a?: Area | null) => (a ? AREA_COLORS[a.color]?.hex ?? "var(--accent)" : "var(--ink-3)");

export function useAreaOf(task: Pick<Task, "areaId">) {
  return useStore((s) => s.areas.find((a) => a.id === task.areaId) ?? null);
}

/** Сферы различаются не только цветом, но и фигурой: видно даже краем глаза. */
export function Mark({ area, size = 10 }: { area?: Area | null; size?: number }) {
  const c = areaHex(area);
  const shape = area?.shape ?? "circle";
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 10 10" aria-hidden style={{ fill: c, stroke: c }}>
      {shape === "circle" && <circle cx="5" cy="5" r="4.5" strokeWidth="0" />}
      {shape === "square" && <rect x="0.8" y="0.8" width="8.4" height="8.4" rx="2.2" strokeWidth="0" />}
      {shape === "triangle" && <path d="M5 .9 9.6 9H.4Z" strokeWidth="1" strokeLinejoin="round" />}
      {shape === "diamond" && <rect x="1.6" y="1.6" width="6.8" height="6.8" rx="1.4" strokeWidth="0" transform="rotate(45 5 5)" />}
    </svg>
  );
}

const BURST = [0, 60, 120, 180, 240, 300];
export function Check({ on, onToggle, priority = 0, small }: { on: boolean; onToggle: () => void; priority?: number; small?: boolean }) {
  const [burst, setBurst] = useState(0);
  return (
    <button
      className={`check ${on ? "on" : ""} ${!on && priority ? `p${priority}` : ""} ${small ? "sm" : ""}`}
      role="checkbox"
      aria-checked={on}
      aria-label={on ? "Вернуть в работу" : "Отметить сделанной"}
      onClick={(e) => {
        e.stopPropagation();
        if (!on) setBurst((b) => b + 1);
        onToggle();
      }}
    >
      <svg width={small ? 10 : 12} height={small ? 10 : 12} viewBox="0 0 12 12" fill="none" stroke="var(--on-accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 6.4 5 8.8l4.6-5.4" />
      </svg>
      {burst > 0 && on && (
        <span className="burst" key={burst}>
          {BURST.map((a) => (
            <i key={a} style={{ ["--a" as string]: `${a}deg` }} />
          ))}
        </span>
      )}
    </button>
  );
}

/** Поле ввода, которое на лету подсвечивает понятые куски: дату, время, #тег, @проект. */
export function SmartInput({
  onSubmit,
  placeholder = "Новая задача",
  autoFocus,
  onEscape,
  value: controlled,
  onChange,
}: {
  onSubmit: (text: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  onEscape?: () => void;
  value?: string;
  onChange?: (v: string) => void;
}) {
  const [inner, setInner] = useState("");
  const value = controlled ?? inner;
  const setValue = onChange ?? setInner;
  const input = useRef<HTMLInputElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const { tokens } = useMemo(() => parse(value), [value]);

  const parts = useMemo(() => {
    const out: { text: string; hit: boolean }[] = [];
    let pos = 0;
    for (const t of tokens) {
      if (t.start > pos) out.push({ text: value.slice(pos, t.start), hit: false });
      out.push({ text: value.slice(t.start, t.end), hit: true });
      pos = t.end;
    }
    if (pos < value.length) out.push({ text: value.slice(pos), hit: false });
    return out;
  }, [value, tokens]);

  const sync = () => {
    if (ghost.current && input.current) ghost.current.scrollLeft = input.current.scrollLeft;
  };
  useLayoutEffect(sync);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);

  return (
    <div>
      <div className="smart" onClick={() => input.current?.focus()}>
        <Plus size={18} weight="bold" />
        <div className="smart-field">
          <div className="ghost" ref={ghost} aria-hidden>
            {parts.map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
          </div>
          <input
            ref={input}
            value={value}
            placeholder={placeholder}
            spellCheck={false}
            onChange={(e) => setValue(e.target.value)}
            onScroll={sync}
            onKeyDown={(e) => {
              if (e.key === "Enter" && value.trim()) {
                onSubmit(value);
                setValue("");
              }
              if (e.key === "Escape") {
                if (value) setValue("");
                else {
                  input.current?.blur();
                  onEscape?.();
                }
              }
              e.stopPropagation();
            }}
          />
        </div>
      </div>
      {tokens.length > 0 && (
        <div className="smart-hint">
          {tokens.map((t, i) => (
            <motion.span key={t.kind + t.label + i} className="chip" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 520, damping: 24 }}>
              {t.kind === "place" ? `в «${t.label}»` : t.label}
            </motion.span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Рисунки для пустых экранов: свои, в две краски. */
export function Art({ kind }: { kind: "clear" | "inbox" | "plan" | "done" }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 3.2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg className="art" viewBox="0 0 84 84" aria-hidden>
      {kind === "clear" && (
        <>
          <circle cx="42" cy="46" r="20" fill="currentColor" opacity=".12" />
          <circle cx="42" cy="46" r="20" {...p} />
          <path d="M33 47l6.5 6.5L52 40" {...p} />
          <path d="M42 10v8M14 30l6 5M70 30l-6 5" {...p} />
        </>
      )}
      {kind === "inbox" && (
        <>
          <path d="M14 46 24 20h36l10 26v16a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4Z" fill="currentColor" opacity=".12" />
          <path d="M14 46 24 20h36l10 26v16a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4Z" {...p} />
          <path d="M14 46h16a12 12 0 0 0 24 0h16" {...p} />
        </>
      )}
      {kind === "plan" && (
        <>
          <rect x="14" y="18" width="56" height="52" rx="10" fill="currentColor" opacity=".12" />
          <rect x="14" y="18" width="56" height="52" rx="10" {...p} />
          <path d="M14 34h56M28 10v14M56 10v14M28 48h14M28 58h26" {...p} />
        </>
      )}
      {kind === "done" && (
        <>
          <path d="M22 70V16" {...p} />
          <path d="M22 18h40l-9 13 9 13H22Z" fill="currentColor" opacity=".12" />
          <path d="M22 18h40l-9 13 9 13H22" {...p} />
        </>
      )}
    </svg>
  );
}
