import { ArrowsClockwise, Bell, ListChecks, Play, Flag } from "@phosphor-icons/react";
import type { Task } from "../lib/types";
import { humanDate, humanDuration, today } from "../lib/date";
import { useStore } from "../store";
import { Check, Mark } from "./bits";

export function TaskRow({ task, when, showDate = true, hidePlace }: { task: Task; when?: boolean; showDate?: boolean; hidePlace?: boolean }) {
  const area = useStore((s) => s.areas.find((a) => a.id === task.areaId));
  const project = useStore((s) => s.projects.find((p) => p.id === task.projectId));
  const tags = useStore((s) => s.tags);
  const open = useStore((s) => s.openTaskId === task.id);
  const { toggleTask, openTask, startFocus } = useStore.getState();
  const late = !task.done && task.date && task.date < today();
  const subDone = task.subtasks.filter((x) => x.done).length;
  const myTags = task.tags.map((id) => tags.find((t) => t.id === id)).filter(Boolean);

  return (
    <div
      className={`task ${task.done ? "done" : ""} ${open ? "open" : ""}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/task", task.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => openTask(open ? null : task.id)}
    >
      {when && <div className="when">{task.time ?? ""}</div>}
      <Check on={task.done} priority={task.priority} onToggle={() => toggleTask(task.id)} />
      <div className="body">
        <span className="title">{task.title}</span>
        <div className="meta">
          {!hidePlace && (area || project) && (
            <span>
              <Mark area={area} size={9} />
              {project?.name ?? area?.name}
            </span>
          )}
          {showDate && task.date && (
            <span className={late ? "late" : ""}>
              {humanDate(task.date)}
              {!when && task.time ? `, ${task.time}` : ""}
            </span>
          )}
          {!showDate && !when && task.time && <span>{task.time}</span>}
          {task.duration ? <span>{humanDuration(task.duration)}</span> : null}
          {task.subtasks.length > 0 && (
            <span>
              <ListChecks size={14} weight="bold" />
              {subDone}/{task.subtasks.length}
            </span>
          )}
          {task.recurrence && (
            <span title="Повторяется">
              <ArrowsClockwise size={13} weight="bold" />
            </span>
          )}
          {task.remind !== null && task.time && !task.done && (
            <span title="Напомнит">
              <Bell size={13} weight="bold" />
            </span>
          )}
          {task.priority > 0 && !task.done && (
            <span className={`flag-${task.priority}`}>
              <Flag size={13} weight="fill" />
            </span>
          )}
          {myTags.map((t) => (
            <span key={t!.id}>#{t!.name}</span>
          ))}
        </div>
      </div>
      {!task.done && (
        <div className="acts">
          <button
            className="icon-btn"
            title="Начать фокус"
            onClick={(e) => {
              e.stopPropagation();
              startFocus(task.id);
            }}
          >
            <Play size={15} weight="fill" />
          </button>
        </div>
      )}
    </div>
  );
}
