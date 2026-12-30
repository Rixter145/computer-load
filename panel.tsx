import type { PanelComputerResources, PanelProps, PanelTaskBoard } from "@infinitary/contracts";
import { Empty } from "@infinitary/ui";
import { useEffect, useState } from "react";
import styles from "./load.css";
import { BOARD, computerOf, computersOf, homeName, isWorking, liveTasks } from "./model";

/** Each computer's processor use and started tasks; a press opens the board. */
export default function Panel({ reads, cards, asks, rail }: PanelProps) {
  const [resources, setResources] = useState<PanelComputerResources | null>(null);
  const [board, setBoard] = useState<PanelTaskBoard | null>(null);
  useEffect(() => reads.subscribe("computers.resources", setResources), [reads]);
  useEffect(() => reads.subscribe("tasks.board", setBoard), [reads]);

  const computers = computersOf(resources);
  const home = homeName(resources);
  const started = liveTasks(board).filter((t) => t.status === "active");

  const openBoard = () => void cards.emit({ ...BOARD, data: {} });

  useEffect(
    () =>
      asks.subscribe((button) => {
        if (button !== "toggle-board") return;
        void cards.open().then((open) => {
          if (open.some((card) => card.id === BOARD.id && card.shown)) void cards.close(BOARD.id);
          else openBoard();
        });
      }),
    [asks, cards],
  );

  const percents = computers.map((c) => (c.cpu === null ? "–" : `${c.cpu}%`)).join(" · ");
  const working = started.filter(isWorking).length;
  const anyFull = computers.some((c) => c.full);
  useEffect(() => {
    if (!rail) return;
    rail.summarize(
      percents ? [{ text: percents.slice(0, 32), strong: anyFull }, { text: `${working} working` }] : null,
    );
  }, [rail, percents, working, anyFull]);

  return (
    <div className="cl-rail">
      <style>{styles}</style>
      {computers.length === 0 && <Empty>No reading yet</Empty>}
      {computers.map((computer) => {
        const mine = started.filter((t) => computerOf(t, home) === computer.name);
        const run = mine.filter(isWorking).length;
        const counts = `${run} working · ${mine.length - run} waiting`;
        const value = computer.cpu === null ? "–" : `${computer.cpu}%`;
        return (
          <button
            key={computer.name}
            type="button"
            className="cl-row"
            onClick={openBoard}
            aria-label={`${computer.name}: processor ${value}${computer.full ? ", full" : ""}, ${counts}. Open the computer load board`}
          >
            <span className="cl-row-name">{computer.name}</span>
            <span className={computer.full ? "cl-row-cpu cl-full" : "cl-row-cpu"}>{value}</span>
            <span className="cl-bar">
              <i className={computer.full ? "cl-full" : undefined} style={{ width: `${computer.cpu ?? 0}%` }} />
            </span>
            <span className="cl-row-note">
              {computer.cpu === null ? `${computer.note.toLowerCase()} · ${mine.length} tasks` : counts}
            </span>
          </button>
        );
      })}
    </div>
  );
}
