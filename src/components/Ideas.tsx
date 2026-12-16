import { useMemo, useState } from "react";
import { ArrowRight, CalendarPlus, Lightbulb, SunHorizon, Trash } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import type { Idea } from "../lib/types";
import { addDays, today } from "../lib/date";
import { useStore } from "../store";
import { Art, Mark, SmartInput } from "./bits";

/** «сегодня», «3 дня назад», «2 мес. назад» — сколько мысль уже лежит. */
const age = (iso: string) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days < 1) return "сегодня";
  if (days === 1) return "вчера";
  if (days < 30) return `${days} ${days % 10 === 1 && days % 100 !== 11 ? "день" : [2, 3, 4].includes(days % 10) && ![12, 13, 14].includes(days % 100) ? "дня" : "дней"} назад`;
  return `${Math.floor(days / 30)} мес. назад`;
};

export function IdeasView() {
  const ideas = useStore((s) => s.ideas);
  const areas = useStore((s) => s.areas);
  const { addIdea } = useStore.getState();
  const [open, setOpen] = useState<string | null>(null);

  // Сначала без сферы, потом по порядку сфер; внутри — новые сверху.
  const groups = useMemo(() => {
    const sorted = [...ideas].sort((a, b) => b.sort - a.sort);
    const out: { key: string; label: string; area: (typeof areas)[number] | null; items: Idea[] }[] = [];
    const loose = sorted.filter((x) => !x.areaId || !areas.some((a) => a.id === x.areaId));
    if (loose.length) out.push({ key: "none", label: "Без сферы", area: null, items: loose });
    for (const a of areas) {
      const items = sorted.filter((x) => x.areaId === a.id);
      if (items.length) out.push({ key: a.id, label: a.name, area: a, items });
    }
    return out;
  }, [ideas, areas]);

  return (
    <div className="page">
      <div className="page-in">
        <div className="page-head">
          <div>
            <h1>Черновики</h1>
            <div className="sub">Дела без срока — сделать, когда будет время. Не мешают в «Сегодня» и календаре</div>
          </div>
        </div>
        <SmartInput placeholder="«разобрать гардероб @быт», «собрать плейлисты»" onSubmit={(text) => addIdea(text)} />
        <div className="hint">
          <b>@сфера</b> — сразу в нужную сферу. Когда дойдут руки — <b>На сегодня</b> или <b>В задачи</b>. Задачу можно убрать обратно сюда из её карточки или перетащив на «Черновики» слева.
        </div>

        {groups.map((g) => (
          <section key={g.key}>
            <div className="group-h">
              {g.area && <Mark area={g.area} size={10} />}
              {g.label} <span className="n">{g.items.length}</span>
            </div>
            <AnimatePresence initial={false}>
              {g.items.map((x) => (
                <motion.div key={x.id} layout="position" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 24, transition: { duration: 0.16 } }}>
                  <IdeaRow idea={x} open={open === x.id} onOpen={() => setOpen(open === x.id ? null : x.id)} />
                </motion.div>
              ))}
            </AnimatePresence>
          </section>
        ))}
        {!ideas.length && (
          <div className="empty">
            <Art kind="plan" />
            <b>Черновиков нет</b>
            Записывай сюда то, что хочется сделать когда-нибудь: без даты, без спешки.
          </div>
        )}
      </div>
    </div>
  );
}

function IdeaRow({ idea, open, onOpen }: { idea: Idea; open: boolean; onOpen: () => void }) {
  const { ideaToTask } = useStore.getState();
  const [pick, setPick] = useState<string | null>(null); // null — выбор даты закрыт
  return (
    <div className={`rem idea ${open ? "open" : ""}`}>
      <div className="rem-row" onClick={onOpen}>
        <span className="rem-bell">
          <Lightbulb size={15} weight="fill" />
        </span>
        <div className="body">
          <span className="title">{idea.title}</span>
          <div className="meta">
            <span>{age(idea.createdAt)}</span>
            {idea.notes && <span className="note">{idea.notes.split("\n")[0]}</span>}
          </div>
        </div>
        <div className="idea-acts" onClick={(e) => e.stopPropagation()}>
          <button className="chip plain btnlike" title="Сделать задачей на сегодня" onClick={() => ideaToTask(idea.id, { date: today() })}>
            <SunHorizon size={13} weight="fill" /> На сегодня
          </button>
          {pick !== null ? (
            <span className="idea-date">
              <input
                className="inp small"
                type="date"
                autoFocus
                min={today()}
                value={pick}
                onChange={(e) => setPick(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setPick(null);
                  if (e.key === "Enter" && pick) ideaToTask(idea.id, { date: pick });
                }}
              />
              <button className="btn primary small" disabled={!pick} onClick={() => ideaToTask(idea.id, { date: pick })}>
                Ок
              </button>
            </span>
          ) : (
            <button className="chip plain btnlike" title="Назначить дату" onClick={() => setPick(addDays(today(), 1))}>
              <CalendarPlus size={13} weight="bold" /> На дату
            </button>
          )}
          <button className="chip plain btnlike" title="Сделать задачей без даты" onClick={() => ideaToTask(idea.id)}>
            В задачи <ArrowRight size={12} weight="bold" />
          </button>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: "hidden" }}>
            <IdeaEditor idea={idea} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function IdeaEditor({ idea }: { idea: Idea }) {
  const areas = useStore((s) => s.areas);
  const { updateIdea, deleteIdea } = useStore.getState();
  const up = (patch: Partial<Idea>) => updateIdea(idea.id, patch);
  return (
    <div className="rem-edit">
      <div className="field" style={{ marginTop: 4 }}>
        <label>Что сделать</label>
        <input className="inp" style={{ width: "100%" }} value={idea.title} onChange={(e) => up({ title: e.target.value })} />
      </div>
      <div className="field">
        <label>Мысли, ссылки, шаги</label>
        <textarea className="inp" rows={3} style={{ width: "100%", resize: "vertical" }} value={idea.notes} placeholder="Необязательно" onChange={(e) => up({ notes: e.target.value })} />
      </div>
      <div className="field row" style={{ justifyContent: "space-between" }}>
        <select className="inp" value={idea.areaId ?? ""} onChange={(e) => up({ areaId: e.target.value || null })}>
          <option value="">Без сферы</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <button className="btn danger small" onClick={() => deleteIdea(idea.id)}>
          <Trash size={14} weight="bold" /> Удалить
        </button>
      </div>
    </div>
  );
}
