import type {
  PanelComputerResources,
  PanelProps,
  PanelTaskBoard,
  PanelTaskRow,
  SqlAnswer,
} from "@infinitary/contracts";
import { Button, Empty, MicroLabel, useMinute } from "@infinitary/ui";
import { type DragEvent, type KeyboardEvent, useEffect, useState } from "react";
import styles from "../load.css";
import {
  ACCOUNT_QUERY,
  GROUPS,
  LOOSE,
  type Computer,
  type Orders,
  accountsOf,
  computerOf,
  computersOf,
  groupOf,
  homeName,
  liveTasks,
  modelName,
  orderLine,
  pendingOrders,
  queuedWords,
  ranked,
  shortAccount,
} from "../model";

/** The drag a queued row starts: its own type, so no field takes it as text. */
const DRAG = "application/x-computer-load-task";

/** Account colors by the order each account was first seen; the words always say it too. */
const TONES = 5;

type Choices = { showQueued: boolean; showParked: boolean };

/** One column per computer: its readings and its tasks, and the queue no computer has yet. */
export default function Board({ reads, store, point }: PanelProps) {
  const [resources, setResources] = useState<PanelComputerResources | null>(null);
  const [board, setBoard] = useState<PanelTaskBoard | null>(null);
  const [answer, setAnswer] = useState<SqlAnswer | null>(null);
  const [choices, setChoices] = useState<Choices>({ showQueued: true, showParked: false });
  const [seen, setSeen] = useState<string[] | null>(null);
  const [orders, setOrders] = useState<Orders>({});
  const [drag, setDrag] = useState<{ list: string; key: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [drafted, setDrafted] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const now = useMinute() as number;

  useEffect(() => reads.subscribe("computers.resources", setResources), [reads]);
  useEffect(() => reads.subscribe("tasks.board", setBoard), [reads]);
  useEffect(() => reads.subscribe("sql", { sql: ACCOUNT_QUERY, params: [] }, setAnswer), [reads]);

  useEffect(() => {
    void store.get("view").then((v) => v && setChoices(v as Choices));
    void store.get("accounts").then((v) => setSeen(Array.isArray(v) ? (v as string[]) : []));
    void store.get("orders").then((v) => v && setOrders(v as Orders));
  }, [store]);

  useEffect(() => {
    if (answer !== null && "refused" in answer) console.error(`account query refused: ${answer.message}`);
  }, [answer]);

  const accounts = accountsOf(answer);

  // A newly seen account takes the next color and keeps it.
  const fresh = seen === null ? [] : [...new Set(accounts.values())].filter((a) => !seen.includes(a)).sort();
  const freshKey = fresh.join("\n");
  useEffect(() => {
    if (seen === null || fresh.length === 0) return;
    const next = [...seen, ...fresh];
    setSeen(next);
    void store.set("accounts", next);
  }, [seen, freshKey, store]);

  const home = homeName(resources);
  const tasks = liveTasks(board);
  const started = tasks.filter((t) => t.status === "active");

  // A computer a task names that the readings do not list still gets its column.
  const columns: Computer[] = computersOf(resources);
  for (const task of resources === null ? [] : tasks) {
    const name = computerOf(task, home);
    if (name !== null && !columns.some((c) => c.name === name)) {
      columns.push({ name, cpu: null, cores: null, ram: null, note: "No reading", full: false });
    }
  }

  const lists = new Map<string, PanelTaskRow[]>();
  for (const task of tasks) {
    if (task.status !== "open") continue;
    const id = computerOf(task, home) ?? LOOSE;
    lists.set(id, [...(lists.get(id) ?? []), task]);
  }
  const pending = board === null ? {} : pendingOrders(orders, lists);
  const line = orderLine(pending, lists);

  const choose = (next: Choices) => {
    setChoices(next);
    void store.set("view", next);
  };
  const keepOrders = (next: Orders) => {
    setOrders(next);
    setRefused(false);
    void store.set("orders", next);
  };

  const move = (list: string, key: string, onto: string) => {
    const keys = ranked(lists.get(list) ?? [], pending[list]).map((t) => t.key);
    const from = keys.indexOf(key);
    const to = keys.indexOf(onto);
    if (from < 0 || to < 0 || from === to) return;
    keys.splice(from, 1);
    keys.splice(to, 0, key);
    keepOrders({ ...pending, [list]: { keys, upTo: Math.max(pending[list]?.upTo ?? 0, from, to) } });
  };

  const draft = () => {
    void point.draft(line).then((ok) => {
      setRefused(!ok);
      setDrafted(ok ? line : null);
    });
  };

  const toneOf = (account: string | undefined) => {
    const at = account === undefined ? -1 : (seen ?? []).indexOf(account);
    return at < 0 ? "cl-tone-x" : `cl-tone-${at % TONES}`;
  };

  const startedRow = (task: PanelTaskRow) => {
    const account = accounts.get(task.key);
    return (
      <li key={task.id}>
        <button
          type="button"
          className={`cl-task cl-who ${toneOf(account)}`}
          title={`${task.key} ${task.title}`}
          onClick={() => void point.openRecord(task.id)}
        >
          <span className="cl-key">{task.key}</span>
          <span className="cl-title">{task.title}</span>
          <span className="cl-sub">
            <i className="cl-swatch" aria-hidden="true" />
            {shortAccount(account)} · {modelName(task.model)}
          </span>
        </button>
      </li>
    );
  };

  const queue = (id: string) => {
    const list = ranked(lists.get(id) ?? [], pending[id]);
    return (
      <ul className="cl-queue">
        {list.map((task, i) => (
          <li key={task.id}>
            <button
              type="button"
              id={`cl-q-${task.id}`}
              className={over === task.id ? "cl-task cl-drag cl-over" : "cl-task cl-drag"}
              draggable
              title={`${task.key} ${task.title}`}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              onClick={() => void point.openRecord(task.id)}
              onDragStart={(e: DragEvent) => {
                e.dataTransfer.setData(DRAG, task.key);
                e.dataTransfer.effectAllowed = "move";
                setDrag({ list: id, key: task.key });
              }}
              onDragEnd={() => {
                setDrag(null);
                setOver(null);
              }}
              onDragOver={(e: DragEvent) => {
                if (drag?.list !== id) return;
                e.preventDefault();
                setOver(task.id);
              }}
              onDrop={(e: DragEvent) => {
                e.preventDefault();
                if (drag?.list === id) move(id, drag.key, task.key);
                setDrag(null);
                setOver(null);
              }}
              onKeyDown={(e: KeyboardEvent) => {
                if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault();
                const other = list[e.key === "ArrowUp" ? i - 1 : i + 1];
                if (!other) return;
                move(id, task.key, other.key);
                requestAnimationFrame(() => document.getElementById(`cl-q-${task.id}`)?.focus());
              }}
            >
              <span className="cl-key">{task.key}</span>
              <span className="cl-title">{task.title}</span>
              <span className="cl-sub">{queuedWords(task, now)}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  };

  const unreported = started.filter((t) => !accounts.has(t.key)).length;
  const loose = lists.get(LOOSE)?.length ?? 0;

  return (
    <div className="cl-board">
      <style>{styles}</style>
      <div className="cl-tools">
        <label>
          <input
            type="checkbox"
            checked={choices.showQueued}
            onChange={(e) => choose({ ...choices, showQueued: e.target.checked })}
          />
          Show queued
        </label>
        <label>
          <input
            type="checkbox"
            checked={choices.showParked}
            onChange={(e) => choose({ ...choices, showParked: e.target.checked })}
          />
          List parked
        </label>
        {choices.showQueued && <span>Drag a queued task, or use Alt and the arrow keys.</span>}
      </div>
      <div className="cl-legend">
        {(seen ?? []).map((account) => (
          <span key={account} className={toneOf(account)} title={account}>
            <i className="cl-swatch" aria-hidden="true" />
            {shortAccount(account)} <b>{started.filter((t) => accounts.get(t.key) === account).length}</b>
          </span>
        ))}
        {unreported > 0 && (
          <span className="cl-tone-x">
            <i className="cl-swatch" aria-hidden="true" />
            account not reported <b>{unreported}</b>
          </span>
        )}
      </div>
      {line && (
        <div className="cl-send" role="status">
          <span>
            {refused
              ? "The message box is busy. Try again."
              : drafted === line
                ? "In your message box. Send it to apply."
                : line}
          </span>
          {drafted !== line && <Button onClick={draft}>Put in message box</Button>}
          <Button onClick={() => keepOrders({})}>Undo</Button>
        </div>
      )}
      {columns.length === 0 ? (
        <Empty>No reading yet</Empty>
      ) : (
        <div className="cl-cols">
          {columns.map((computer) => (
            <section
              key={computer.name}
              className={computer.cpu === null ? "cl-col cl-off" : "cl-col"}
              aria-label={computer.name}
            >
              <div className="cl-name">{computer.name}</div>
              <div className={computer.full ? "cl-big cl-full" : "cl-big"}>
                {computer.cpu === null ? "–" : `${computer.cpu}%`}
                <small>{computer.full ? "processor, full" : "processor"}</small>
              </div>
              <span className="cl-bar">
                <i className={computer.full ? "cl-full" : undefined} style={{ width: `${computer.cpu ?? 0}%` }} />
              </span>
              <div className="cl-meta">
                {computer.cpu === null
                  ? computer.note
                  : `${computer.cores} processors · memory ${computer.ram === null ? "unavailable" : `${computer.ram}%`} · ${computer.note}`}
              </div>
              {GROUPS.map((group) => {
                if (group.id === "queued" && !choices.showQueued) return null;
                const mine = tasks.filter((t) => computerOf(t, home) === computer.name && groupOf(t) === group.id);
                if (mine.length === 0) return null;
                return (
                  <div key={group.id} className="cl-group">
                    <MicroLabel count={mine.length}>{group.label}</MicroLabel>
                    {group.id === "queued" ? (
                      queue(computer.name)
                    ) : group.id === "parked" && !choices.showParked ? null : (
                      <ul>{mine.map(startedRow)}</ul>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      )}
      {choices.showQueued && loose > 0 && (
        <section className="cl-col cl-loose" aria-label="Queued, no computer yet">
          <MicroLabel count={loose}>Queued, no computer yet</MicroLabel>
          {queue(LOOSE)}
        </section>
      )}
    </div>
  );
}
