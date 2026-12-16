import { useEffect, useMemo, useState } from "react";
import { Copy, Eye, EyeSlash, LockSimple } from "@phosphor-icons/react";
import { ACCESS_LABEL, accessOf, type Access } from "../lib/mcp";
import { fromMin, toMin, today } from "../lib/date";
import { copyText, mcpPaths } from "../lib/platform";
import { useStore } from "../store";
import { Mark } from "./bits";

const LEVELS: Access[] = ["full", "busy", "hidden"];
const ICON = { full: <Eye size={13} weight="bold" />, busy: <LockSimple size={13} weight="bold" />, hidden: <EyeSlash size={13} weight="bold" /> };

function AccessPick({ value, onChange }: { value: Access; onChange: (a: Access) => void }) {
  return (
    <div className="acc" role="radiogroup">
      {LEVELS.map((l) => (
        <button key={l} role="radio" aria-checked={value === l} className={`acc-${l} ${value === l ? "on" : ""}`} onClick={() => onChange(l)}>
          {ICON[l]}
          {ACCESS_LABEL[l]}
        </button>
      ))}
    </div>
  );
}

function Toggle({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="tgl">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <i />
      <span>{children}</span>
    </label>
  );
}

/** Настройки MCP: какие сферы ИИ видит целиком, какие — только как занятое время. */
export function AiAccess() {
  const mcp = useStore((s) => s.mcp);
  const areas = useStore((s) => s.areas);
  const tasks = useStore((s) => s.tasks);
  const { setMcp, toast } = useStore.getState();
  const [paths, setPaths] = useState<{ server: string; db: string } | null>(null);
  useEffect(() => void mcpPaths().then(setPaths), []);

  const setArea = (id: string, a: Access) => setMcp({ areas: { ...mcp.areas, [id]: a } });

  // Предпросмотр: ровно то, что сервер отдаст в get_schedule на сегодня.
  const preview = useMemo(() => {
    const t0 = today();
    return tasks
      .filter((t) => t.date === t0 && t.time && !t.done)
      .map((t) => ({ t, acc: accessOf(mcp, t.areaId) }))
      .filter((x) => x.acc !== "hidden")
      .sort((a, b) => a.t.time!.localeCompare(b.t.time!))
      .map(({ t, acc }) => {
        const span = `${t.time}–${fromMin(toMin(t.time!) + (t.duration ?? 30))}`;
        const label = acc === "full" ? t.title : `занято: ${mcp.busyLabel === "area" ? areas.find((a) => a.id === t.areaId)?.name ?? "без сферы" : "без подробностей"}`;
        return { id: t.id, span, label, full: acc === "full" };
      });
  }, [tasks, areas, mcp]);

  const server = paths?.server ?? "C:\\путь\\к\\btasks-mcp.mjs";
  const desktopCfg = JSON.stringify({ mcpServers: { btasks: { command: "node", args: [server] } } }, null, 2);
  const codeCmd = `claude mcp add btasks -- node "${server}"`;
  const copy = async (text: string) => toast((await copyText(text)) ? "Скопировано" : "Не получилось скопировать");

  return (
    <div className="ai">
      <Toggle on={mcp.enabled} onChange={(enabled) => setMcp({ enabled })}>
        <b>Разрешить ИИ работать с BTasks</b>
        <small>Через MCP: Claude Desktop, Claude Code и другие ассистенты. Выключишь — сервер перестанет отдавать что-либо сразу.</small>
      </Toggle>

      <div className={`ai-body ${mcp.enabled ? "" : "dim"}`}>
        <h3>Что видно по сферам</h3>
        <p className="ai-legend">
          <b>Полный</b> — задачи с названиями, ИИ может их планировать. <b>Только занятость</b> — в календаре видно «занято», но не что именно: ИИ не поставит поверх.{" "}
          <b>Скрыто</b> — сферы для ИИ нет совсем, даже занятого времени.
        </p>
        <div className="ai-rows">
          {areas.map((a) => (
            <div key={a.id} className="ai-row">
              <span className="ai-name">
                <Mark area={a} size={11} />
                {a.name}
              </span>
              <AccessPick value={accessOf(mcp, a.id)} onChange={(v) => setArea(a.id, v)} />
            </div>
          ))}
          <div className="ai-row">
            <span className="ai-name">
              <Mark area={null} size={11} />
              Входящие и без сферы
            </span>
            <AccessPick value={mcp.inbox} onChange={(inbox) => setMcp({ inbox })} />
          </div>
          <div className="ai-row sub">
            <span className="ai-name">Новые сферы по умолчанию</span>
            <AccessPick value={mcp.defaultAccess} onChange={(defaultAccess) => setMcp({ defaultAccess })} />
          </div>
        </div>

        <h3>Права</h3>
        <div className="ai-opts">
          <Toggle on={mcp.ideas === "full"} onChange={(v) => setMcp({ ideas: v ? "full" : "hidden" })}>
            Видит черновики без сферы и может их дописывать <small>Черновики со сферой — по правилу сферы: только при полном доступе.</small>
          </Toggle>
          <Toggle on={mcp.write} onChange={(write) => setMcp({ write })}>
            Может создавать, переносить и закрывать задачи и напоминания <small>Только в сферах с полным доступом. Удалять не может.</small>
          </Toggle>
          <Toggle on={mcp.notes} onChange={(notes) => setMcp({ notes })}>
            Видит заметки и подзадачи <small>Иначе — только названия, даты и время.</small>
          </Toggle>
          <Toggle on={mcp.busyLabel === "area"} onChange={(v) => setMcp({ busyLabel: v ? "area" : "plain" })}>
            Подписывать занятое время сферой <small>«Занято: Личное» вместо просто «Занято».</small>
          </Toggle>
        </div>

        <h3>Так ИИ видит сегодняшний день</h3>
        <div className="ai-preview">
          {preview.length ? (
            preview.map((p) => (
              <div key={p.id} className={p.full ? "" : "busy"}>
                <b>{p.span}</b> {p.label}
              </div>
            ))
          ) : (
            <span style={{ color: "var(--ink-3)" }}>На сегодня ничего со временем не видно.</span>
          )}
        </div>

        <h3>Подключение</h3>
        <p className="ai-legend">
          Нужен <b>Node.js 22.5+</b>. Claude Desktop: Настройки → Developer → Edit Config, вставь блок и перезапусти Claude.
        </p>
        <div className="code">
          <pre>{desktopCfg}</pre>
          <button className="icon-btn" title="Скопировать" onClick={() => copy(desktopCfg)}>
            <Copy size={15} weight="bold" />
          </button>
        </div>
        <p className="ai-legend">Claude Code — одна команда в терминале:</p>
        <div className="code">
          <pre>{codeCmd}</pre>
          <button className="icon-btn" title="Скопировать" onClick={() => copy(codeCmd)}>
            <Copy size={15} weight="bold" />
          </button>
        </div>
        {paths ? <p className="ai-legend">База: {paths.db}</p> : <p className="ai-legend">Точный путь к серверу появится здесь в установленном приложении.</p>}
      </div>
    </div>
  );
}
