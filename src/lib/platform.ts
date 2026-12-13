/**
 * Всё, что зависит от Tauri, собрано здесь. В обычном браузере (npm run dev)
 * приложение тоже работает: данные лежат в localStorage, окна-спутники не открываются.
 */
import { getCurrentWindow, currentMonitor, PhysicalPosition } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { emit as tEmit, listen as tListen } from "@tauri-apps/api/event";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const windowLabel: string = isTauri
  ? getCurrentWindow().label
  : new URLSearchParams(location.search).get("window") ?? "main";

const safe = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
  } catch (e) {
    console.warn("[platform]", e);
  }
};

export const win = {
  minimize: () => isTauri && safe(() => getCurrentWindow().minimize()),
  toggleMaximize: () => isTauri && safe(() => getCurrentWindow().toggleMaximize()),
  hide: () => isTauri && safe(() => getCurrentWindow().hide()),
  show: () =>
    isTauri &&
    safe(async () => {
      const w = getCurrentWindow();
      await w.unminimize();
      await w.show();
      await w.setFocus();
    }),
  onBlur: (cb: () => void) => {
    if (!isTauri) return () => {};
    const un = getCurrentWindow().onFocusChanged(({ payload }) => !payload && cb());
    return () => void un.then((f) => f());
  },
};

export function emit(event: string, payload?: unknown) {
  if (isTauri) void safe(() => tEmit(event, payload));
}

export function listen<T>(event: string, cb: (payload: T) => void): () => void {
  if (!isTauri) return () => {};
  const un = tListen<T>(event, (e) => cb(e.payload));
  return () => void un.then((f) => f()).catch(() => {});
}

export async function showQuickWindow() {
  if (!isTauri) return false;
  try {
    const w = await WebviewWindow.getByLabel("quick");
    if (!w) return false;
    await w.center();
    await w.show();
    await w.setFocus();
    return true;
  } catch (e) {
    console.warn("[quick]", e);
    return false;
  }
}

let widgetPlaced = false;
export async function showFocusWidget(show: boolean) {
  if (!isTauri) return;
  await safe(async () => {
    const w = await WebviewWindow.getByLabel("focus");
    if (!w) return;
    if (!show) return void (await w.hide());
    if (!widgetPlaced) {
      // Первый показ — правый нижний угол над панелью задач; дальше окно стоит там, куда его перетащили.
      const m = await currentMonitor();
      if (m) {
        const k = m.scaleFactor;
        const x = m.position.x + m.size.width - Math.round((340 + 24) * k);
        const y = m.position.y + m.size.height - Math.round((92 + 72) * k);
        await w.setPosition(new PhysicalPosition(x, y));
      }
      widgetPlaced = true;
    }
    await w.show();
  });
}

export async function notify(title: string, body: string) {
  try {
    if (isTauri) {
      const n = await import("@tauri-apps/plugin-notification");
      let ok = await n.isPermissionGranted();
      if (!ok) ok = (await n.requestPermission()) === "granted";
      if (ok) n.sendNotification({ title, body });
    } else if ("Notification" in window) {
      if (Notification.permission === "default") await Notification.requestPermission();
      if (Notification.permission === "granted") new Notification(title, { body });
    }
  } catch (e) {
    console.warn("[notify]", e);
  }
}

/** Где лежат MCP-сервер (ресурс установщика) и база — для инструкции по подключению ИИ. */
export async function mcpPaths(): Promise<{ server: string; db: string } | null> {
  if (!isTauri) return null;
  try {
    const p = await import("@tauri-apps/api/path");
    const [server, dir] = await Promise.all([p.resolveResource("btasks-mcp.mjs"), p.appConfigDir()]);
    return { server, db: await p.join(dir, "btasks.db") };
  } catch (e) {
    console.warn("[mcp]", e);
    return null;
  }
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

let currentHotkey: string | null = null;
/** Возвращает false, если сочетание занято другой программой или записано с ошибкой. */
export async function setGlobalHotkey(accel: string, cb: () => void): Promise<boolean> {
  if (!isTauri) return true;
  try {
    const gs = await import("@tauri-apps/plugin-global-shortcut");
    if (currentHotkey) await gs.unregister(currentHotkey).catch(() => {});
    currentHotkey = null;
    if (!accel.trim()) return true;
    await gs.register(accel, (e) => {
      if (e.state === "Pressed") cb();
    });
    currentHotkey = accel;
    return true;
  } catch (e) {
    console.warn("[hotkey]", e);
    return false;
  }
}
