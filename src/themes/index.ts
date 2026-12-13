/**
 * Темы оформления.
 *
 * Тема — это набор значений CSS-переменных для светлого и/или тёмного режима
 * плюс по желанию свой CSS (свечение, шрифты, особые эффекты). Компоненты
 * про темы ничего не знают: они используют только переменные из app.css.
 *
 * Новая тема: скопируй любую ниже, поменяй id, name и значения, добавь в THEMES.
 * Если теме нужен только один режим (например, всегда тёмная) — укажи только его.
 * Свой CSS пиши через [data-skin="<id>"], чтобы он не задевал другие темы.
 */

export type Mode = "light" | "dark";

/** Все переменные, которые тема обязана задать. Описание — в начале app.css. */
export interface Palette {
  accent: string;
  "accent-strong": string;
  "accent-soft": string;
  "accent-ink": string;
  "on-accent": string;
  hero: string;
  bg: string;
  side: string;
  raised: string;
  sunken: string;
  line: string;
  "line-strong": string;
  ink: string;
  "ink-2": string;
  "ink-3": string;
  hover: string;
  "hover-ink": string;
  danger: string;
  "danger-soft": string;
  ok: string;
  "pri-1": string;
  "pri-2": string;
  "pri-3": string;
  "shadow-rgb": string; // «r g b» без запятых: используется как rgb(var(--shadow-rgb) / 0.3)
  "focus-bg": string;
  "focus-ink": string;
  "focus-ring": string;
}

export interface Look {
  "font-display": string;
  "font-text": string;
  round: string; // множитель скруглений: 1 — как задумано, 0 — острые углы
}

export interface Theme {
  id: string;
  name: string;
  hint: string;
  look: Look;
  light?: Palette;
  dark?: Palette;
  css?: string;
}

const ONEST = '"Onest Variable", "Onest", "Segoe UI", system-ui, sans-serif';
const UNBOUNDED = '"Unbounded Variable", "Unbounded", system-ui, sans-serif';
const MONO = '"Cascadia Mono", "Cascadia Code", Consolas, ui-monospace, monospace';

/** Спокойная базовая тема: нейтральные поверхности, один акцент, красный только для ошибок и просрочки. */
const clear: Theme = {
  id: "clear",
  name: "Ясная",
  hint: "Нейтральная, один спокойный акцент",
  look: { "font-display": ONEST, "font-text": ONEST, round: "0.8" },
  light: {
    accent: "#4f55da",
    "accent-strong": "#3f45c4",
    "accent-soft": "#eceefe",
    "accent-ink": "#3a40b8",
    "on-accent": "#ffffff",
    hero: "#16181d",
    bg: "#ffffff",
    side: "#f6f7f9",
    raised: "#ffffff",
    sunken: "#f2f3f6",
    line: "#e6e8ec",
    "line-strong": "#d3d6dd",
    ink: "#16181d",
    "ink-2": "#4f5560",
    "ink-3": "#868c97",
    hover: "#eceef2",
    "hover-ink": "#16181d",
    danger: "#d6343a",
    "danger-soft": "#fdeced",
    ok: "#1e8a52",
    "pri-1": "#d6343a",
    "pri-2": "#d08300",
    "pri-3": "#2f7fc1",
    "shadow-rgb": "20 24 33",
    "focus-bg": "#15171c",
    "focus-ink": "#f4f5f7",
    "focus-ring": "#8b90f5",
  },
  dark: {
    accent: "#6d73f0",
    "accent-strong": "#8288f4",
    "accent-soft": "#262a4d",
    "accent-ink": "#b3b7ff",
    "on-accent": "#ffffff",
    hero: "#ececf0",
    bg: "#131417",
    side: "#0e0f11",
    raised: "#1b1c20",
    sunken: "#18191c",
    line: "#25272c",
    "line-strong": "#33363d",
    ink: "#ececf0",
    "ink-2": "#a6aab3",
    "ink-3": "#727782",
    hover: "#212328",
    "hover-ink": "#ececf0",
    danger: "#f0585e",
    "danger-soft": "#3b1c1f",
    ok: "#45bf7f",
    "pri-1": "#f0585e",
    "pri-2": "#e8a23a",
    "pri-3": "#5aa7e6",
    "shadow-rgb": "0 0 0",
    "focus-bg": "#0b0c0e",
    "focus-ink": "#ececf0",
    "focus-ring": "#8b90f5",
  },
};

/** Первая версия оформления: красный и белый, винная тёмная. */
const scarlet: Theme = {
  id: "scarlet",
  name: "Алая",
  hint: "Красный и белый, как было",
  look: { "font-display": UNBOUNDED, "font-text": ONEST, round: "1" },
  light: {
    accent: "#eb1c2d",
    "accent-strong": "#c70f20",
    "accent-soft": "#ffe4e3",
    "accent-ink": "#eb1c2d",
    "on-accent": "#ffffff",
    hero: "#eb1c2d",
    bg: "#ffffff",
    side: "#fff4f2",
    raised: "#ffffff",
    sunken: "#fbeeec",
    line: "#f3dedc",
    "line-strong": "#e6c5c3",
    ink: "#26090f",
    "ink-2": "#6f555a",
    "ink-3": "#ab9499",
    hover: "#ffe4e3",
    "hover-ink": "#eb1c2d",
    danger: "#eb1c2d",
    "danger-soft": "#ffe4e3",
    ok: "#2f8f5b",
    "pri-1": "#eb1c2d",
    "pri-2": "#e89005",
    "pri-3": "#14808f",
    "shadow-rgb": "120 10 25",
    "focus-bg": "#eb1c2d",
    "focus-ink": "#ffffff",
    "focus-ring": "#ffffff",
  },
  dark: {
    accent: "#ff4254",
    "accent-strong": "#ff2b3f",
    "accent-soft": "#4d1520",
    "accent-ink": "#ff8a95",
    "on-accent": "#ffffff",
    hero: "#ff4254",
    bg: "#1d0b10",
    side: "#16070a",
    raised: "#2a121a",
    sunken: "#240e15",
    line: "#3a1a23",
    "line-strong": "#56283a",
    ink: "#fff2f0",
    "ink-2": "#d2b1b5",
    "ink-3": "#94727a",
    hover: "#4d1520",
    "hover-ink": "#ff8a95",
    danger: "#ff4254",
    "danger-soft": "#4d1520",
    ok: "#58c48a",
    "pri-1": "#ff4254",
    "pri-2": "#f0a030",
    "pri-3": "#3bb0bf",
    "shadow-rgb": "0 0 0",
    "focus-bg": "#a80f1f",
    "focus-ink": "#ffffff",
    "focus-ring": "#ffffff",
  },
};

/** Пример «характерной» темы: только тёмная, моноширинные заголовки, острые углы и свечение. */
const neon: Theme = {
  id: "neon",
  name: "Неон",
  hint: "Только тёмная: свечение и острые углы",
  look: { "font-display": MONO, "font-text": ONEST, round: "0.15" },
  dark: {
    accent: "#22e4ff",
    "accent-strong": "#7af0ff",
    "accent-soft": "#0d2a35",
    "accent-ink": "#5eeaff",
    "on-accent": "#04161c",
    hero: "#22e4ff",
    bg: "#0a0b10",
    side: "#07080c",
    raised: "#11131b",
    sunken: "#0e1017",
    line: "#1d2130",
    "line-strong": "#2b3146",
    ink: "#e6f6ff",
    "ink-2": "#8fb3c6",
    "ink-3": "#5a7584",
    hover: "#102633",
    "hover-ink": "#5eeaff",
    danger: "#ff2e88",
    "danger-soft": "#3a0f24",
    ok: "#39ff9e",
    "pri-1": "#ff2e88",
    "pri-2": "#ffd23f",
    "pri-3": "#22e4ff",
    "shadow-rgb": "0 0 0",
    "focus-bg": "#05060a",
    "focus-ink": "#e6f6ff",
    "focus-ring": "#22e4ff",
  },
  css: `
[data-skin="neon"] .btn.primary { box-shadow: 0 0 0 1px var(--accent), 0 0 18px -2px color-mix(in srgb, var(--accent) 70%, transparent); }
[data-skin="neon"] .today-num, [data-skin="neon"] .bignum { text-shadow: 0 0 28px color-mix(in srgb, var(--accent) 55%, transparent); letter-spacing: -0.08em; }
[data-skin="neon"] .page h1, [data-skin="neon"] .dialog-head h2, [data-skin="neon"] .cal-head h1 { text-transform: uppercase; letter-spacing: 0.02em; }
[data-skin="neon"] .main { box-shadow: 0 0 0 1px var(--line-strong); }
[data-skin="neon"] .now-line, [data-skin="neon"] .bead.on { box-shadow: 0 0 10px var(--accent); }
[data-skin="neon"] .focus .ring .prog { filter: drop-shadow(0 0 6px var(--focus-ring)); }
`,
};

export const THEMES: Theme[] = [clear, scarlet, neon];
export const DEFAULT_THEME = clear.id;

export const themeById = (id: string | undefined) => THEMES.find((t) => t.id === id) ?? clear;
export const modesOf = (t: Theme): Mode[] => [...(t.light ? ["light" as const] : []), ...(t.dark ? ["dark" as const] : [])];

/** Какой режим реально получится: если тема умеет только один, берём его. */
export function resolveMode(t: Theme, wantDark: boolean): Mode {
  const modes = modesOf(t);
  const want: Mode = wantDark ? "dark" : "light";
  return modes.includes(want) ? want : modes[0];
}

const CACHE = "btasks.theme";

/** Применяет тему к документу. Возвращает итоговый режим. */
export function applyTheme(id: string, wantDark: boolean): Mode {
  const t = themeById(id);
  const mode = resolveMode(t, wantDark);
  const root = document.documentElement;
  const vars = { ...t.look, ...(mode === "dark" ? t.dark : t.light) } as Record<string, string>;
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(`--${k}`, v);
  root.dataset.theme = mode;
  root.dataset.skin = t.id;
  let style = document.getElementById("skin-css") as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement("style");
    style.id = "skin-css";
    document.head.appendChild(style);
  }
  style.textContent = t.css ?? "";
  try {
    localStorage.setItem(CACHE, JSON.stringify({ id: t.id, dark: mode === "dark" }));
  } catch {
    /* без кэша просто будет короткая вспышка при запуске */
  }
  return mode;
}

/** При запуске: последняя тема из кэша, чтобы окно не мигало до загрузки базы. */
export function applyCachedTheme() {
  let cached = { id: DEFAULT_THEME, dark: matchMedia("(prefers-color-scheme: dark)").matches };
  try {
    cached = { ...cached, ...JSON.parse(localStorage.getItem(CACHE) ?? "{}") };
  } catch {
    /* пусто */
  }
  applyTheme(cached.id, cached.dark);
}

/** Текущие цвета темы — для canvas и всего, что не умеет CSS-переменные. */
export const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
