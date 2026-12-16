/**
 * Что видит ИИ через MCP-сервер. Настройки лежат в таблице settings под ключом "mcp"
 * и читаются сервером на каждый запрос, так что изменения действуют сразу.
 * Без импортов: файл используют и приложение, и mcp/server.ts.
 */

/**
 * full   — ИИ видит задачи сферы целиком и (если разрешено) может их менять;
 * busy   — видит только занятое время: «14:00–15:00 занято: Личное», без названий;
 * hidden — сферы для ИИ нет вовсе.
 */
export type Access = "full" | "busy" | "hidden";

export interface McpSettings {
  enabled: boolean;
  areas: Record<string, Access>; // id сферы → доступ
  defaultAccess: Access; // для сфер, которых нет в areas (в том числе новых)
  inbox: Access; // задачи и напоминания без сферы
  ideas: "full" | "hidden"; // черновики без сферы (черновики со сферой — по правилу сферы)
  write: boolean; // можно создавать и менять задачи и напоминания в сферах с полным доступом
  notes: boolean; // видит заметки и подзадачи
  busyLabel: "area" | "plain"; // занятый слот подписан сферой («Личное») или просто «Занято»
}

export const DEFAULT_MCP: McpSettings = {
  enabled: false,
  areas: {},
  defaultAccess: "busy",
  inbox: "hidden",
  ideas: "full",
  write: true,
  notes: true,
  busyLabel: "area",
};

export const accessOf = (m: McpSettings, areaId: string | null | undefined): Access => (areaId ? m.areas[areaId] ?? m.defaultAccess : m.inbox);

/** Черновик виден ИИ, только если доступ полный: у черновика нет времени, «занятость» тут ни о чём. */
export const ideaVisible = (m: McpSettings, areaId: string | null | undefined) => (areaId ? accessOf(m, areaId) === "full" : m.ideas === "full");

export const ACCESS_LABEL: Record<Access, string> = {
  full: "Полный",
  busy: "Только занятость",
  hidden: "Скрыто",
};
