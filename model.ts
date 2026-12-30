import type { PanelComputerResources, PanelTaskBoard, PanelTaskRow, SqlAnswer } from "@infinitary/contracts";

/** The board's card: its id, and how it asks the stack for room. */
export const BOARD = { id: "board", view: "board", title: "Computer load", width: "full", height: "fill" } as const;

/** Processor use from which a computer reads as full. */
const FULL = 85;

/** The list id of queued tasks no computer is named for. */
export const LOOSE = "none";

export type Group = "working" | "run" | "you" | "parked" | "queued";

export const GROUPS: { id: Group; label: string }[] = [
  { id: "working", label: "Working now" },
  { id: "run", label: "Waiting on a run or job" },
  { id: "you", label: "Waiting on you" },
  { id: "parked", label: "Parked" },
  { id: "queued", label: "Queued, not started" },
];

export type Computer = {
  name: string;
  /** Percent of the whole computer's processors in use; null is unknown. */
  cpu: number | null;
  cores: number | null;
  ram: number | null;
  /** The reading's age, or why there is none. */
  note: string;
  full: boolean;
};

export function computersOf(resources: PanelComputerResources | null): Computer[] {
  return (resources?.computers ?? []).map(({ label, reading }) => {
    if (reading.status !== "fresh") {
      const note =
        reading.reason === "out-of-reach" ? "Out of reach" : reading.reason === "stale" ? "Reading is stale" : "No reading";
      return { name: label, cpu: null, cores: null, ram: null, note, full: false };
    }
    const { cpu, memory } = reading.observation;
    const used = Math.round(100 * (1 - cpu.idleFraction));
    const seconds = Math.round(reading.ageMs / 1000);
    return {
      name: label,
      cpu: used,
      cores: cpu.logicalCpus,
      ram: reading.memoryUsedBytes === undefined ? null : Math.round((100 * reading.memoryUsedBytes) / memory.totalBytes),
      note: seconds < 60 ? "read now" : `read ${Math.round(seconds / 60)}m ago`,
      full: used >= FULL,
    };
  });
}

export function homeName(resources: PanelComputerResources | null): string | null {
  return resources?.computers.find((c) => c.computerId === null)?.label ?? null;
}

/** The computer a task sits on: the one the app names, else home for started work, else none yet. */
export function computerOf(task: PanelTaskRow, home: string | null): string | null {
  return task.place?.name ?? (task.status === "active" ? home : null);
}

/** Open and underway tasks; an open question or decision is not queued work. */
export function liveTasks(board: PanelTaskBoard | null): PanelTaskRow[] {
  return (board?.tasks ?? []).filter(
    (t) => t.status === "active" || (t.status === "open" && (t.kind === "work" || t.kind === "operation")),
  );
}

export function isWorking(task: PanelTaskRow): boolean {
  return task.status === "active" && (task.activity === "running" || task.activity === "starting");
}

export function groupOf(task: PanelTaskRow): Group {
  if (task.status === "open") return "queued";
  if (isWorking(task)) return "working";
  const kinds = (task.waits ?? []).map((w) => w.kind);
  if (kinds.includes("decision") || task.flags.needsYou) return "you";
  if (kinds.includes("job") || kinds.includes("run") || kinds.includes("checks")) return "run";
  return "parked";
}

function ageWords(since: number | undefined, now: number): string {
  if (since === undefined) return "";
  const minutes = Math.max(0, Math.round((now - since) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}

function reasonOf(task: PanelTaskRow): string {
  const line = task.queueWait?.line ?? "";
  if (/Could not start/.test(line)) return "could not start";
  if (/your Start/.test(line) || task.startPolicy === "on-request") return "your Start";
  if (/first mate/.test(line)) return "first mate";
  const after = line.match(/Waiting for ([A-Z]+-\d+)/);
  if (after) return `after ${after[1]}`;
  if (/its parts/.test(line)) return "its parts";
  return "";
}

/** Why a queued task has not started, and for how long. */
export function queuedWords(task: PanelTaskRow, now: number): string {
  return [task.priority === 0 ? "urgent" : "", reasonOf(task), ageWords(task.queueWait?.since, now)]
    .filter(Boolean)
    .join(" · ");
}

/** The app's own order: priority, then how long it has waited. */
function appOrder(list: PanelTaskRow[]): PanelTaskRow[] {
  const since = (t: PanelTaskRow) => t.queueWait?.since ?? t.createdAt;
  return list.slice().sort((a, b) => a.priority - b.priority || since(a) - since(b));
}

/** An order the captain dragged: the list's keys, and how far down it they changed. */
export type Moved = { keys: string[]; upTo: number };
export type Orders = Record<string, Moved>;

export function ranked(list: PanelTaskRow[], moved: Moved | undefined): PanelTaskRow[] {
  const base = appOrder(list);
  if (!moved) return base;
  const at = (t: PanelTaskRow) => {
    const i = moved.keys.indexOf(t.key);
    return i < 0 ? moved.keys.length : i;
  };
  return base.sort((a, b) => at(a) - at(b));
}

/** The dragged orders that still differ from the app's own; one the app has since taken up is dropped. */
export function pendingOrders(orders: Orders, lists: Map<string, PanelTaskRow[]>): Orders {
  const out: Orders = {};
  for (const [id, moved] of Object.entries(orders)) {
    const list = lists.get(id) ?? [];
    const app = appOrder(list);
    if (ranked(list, moved).some((task, i) => task.key !== app[i]?.key)) out[id] = moved;
  }
  return out;
}

/** The one line the captain sends to have the first mate apply the new order. */
export function orderLine(orders: Orders, lists: Map<string, PanelTaskRow[]>): string {
  return Object.entries(orders)
    .map(([id, moved]) => {
      const keys = ranked(lists.get(id) ?? [], moved)
        .slice(0, moved.upTo + 1)
        .map((t) => t.key);
      const where = id === LOOSE ? "with no computer yet" : `on ${id}`;
      return `Reorder the queue ${where}: ${keys.join(", ")} first, in that order.`;
    })
    .join(" ");
}

export function modelName(model: string | null): string {
  if (!model) return "model not reported";
  const parts = model.split("/").pop()!.replace(/^claude-/, "").split("-");
  const [family, ...version] = parts;
  return `${family!.charAt(0).toUpperCase()}${family!.slice(1)}${version.length ? ` ${version.join(".")}` : ""}`;
}

/** Each underway task's account, from its latest model request. */
export const ACCOUNT_QUERY = `
  SELECT u.key AS key, u.provider AS provider, u.account_label AS account, MAX(u.at) AS at
  FROM v_usage_v1 u
  JOIN v_tasks_v1 t ON t.task_id = u.task_id
  WHERE t.status = 'active'
  GROUP BY u.task_id`;

/** Task key to account name; a task whose account the app cannot name is left out. */
export function accountsOf(answer: SqlAnswer | null): Map<string, string> {
  const out = new Map<string, string>();
  if (answer === null || "refused" in answer) return out;
  for (const row of answer.rows) {
    const { key, account, provider } = row;
    if (typeof key !== "string" || typeof account !== "string" || !account) continue;
    const via = typeof provider === "string" && /codex|openai/.test(provider) ? "Codex" : "Claude";
    out.set(key, account.includes("@") ? account : `${via} ${account}`);
  }
  return out;
}

export function shortAccount(account: string | undefined): string {
  return account === undefined ? "account not reported" : account.split("@")[0]!;
}
