// The Board: the user's own tasks as cards in columns (by status, or by priority).
// Tasks live in localStorage like projects, so every window follows them through the
// `storage` event. A task can be worked on in a session: Sush starts one (Cowork in the
// task's folder, else a chat) prefilled with the task, and remembers it on the task.

import { useSyncExternalStore } from "react";

import { createStore } from "@/lib/store";

export type Priority = "low" | "medium" | "high";
export type TaskStatus = "todo" | "in-progress" | "blocked" | "review" | "done";

export interface Task {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  status: TaskStatus;
  /** A Cowork folder the task's sessions work in. */
  workspaceId?: string;
  /** Sessions started from this task, oldest first. */
  sessionIds: string[];
  /** Position within its column; lower comes first. */
  order: number;
  createdAt: number;
  updatedAt: number;
}

export type GroupBy = "priority" | "status";
export type BoardFilter = "all" | "open" | "done";
export type BoardSort = "manual" | "updated" | "created" | "title";

export interface BoardView {
  groupBy: GroupBy;
  layout: "board" | "list";
  filter: BoardFilter;
  sort: BoardSort;
  /** Superseded by `clauses` (a `folder` clause); read once to move older views over. */
  folder?: string;
  /** The filter bar's conditions, all of which a task must meet. */
  clauses?: FilterClause[];
  /** Fields added from "More filters" that show as chips even before a value is picked. */
  extraFields?: FilterField[];
  /** Whether the filter bar is open. */
  showFilters?: boolean;
  /** The saved filter last applied, so the bar can offer to update it. */
  savedId?: string;
}

// --- filters ---------------------------------------------------------------------
// Modelled on Jira's basic filters: one chip per field, each "is" or "is not" any of
// several values; a task must meet every chip. Named filters are kept for reuse.

export type FilterField = "status" | "priority" | "folder" | "created" | "updated" | "sessions";

export interface FilterClause {
  field: FilterField;
  /** "is not": the task matches none of `values`. */
  not?: boolean;
  /** Status or priority ids, folder ids (`""` for no folder), date buckets, or `with`/`without` for sessions. */
  values: string[];
}

export interface SavedFilter {
  id: string;
  name: string;
  filter: BoardFilter;
  clauses: FilterClause[];
}

export const FILTER_FIELDS: { id: FilterField; label: string; basic?: boolean; hint: string }[] = [
  { id: "status", label: "Status", basic: true, hint: "Where the task is" },
  { id: "priority", label: "Priority", basic: true, hint: "Low, medium or high" },
  { id: "folder", label: "Folder", basic: true, hint: "The Cowork folder it works in" },
  { id: "created", label: "Created", hint: "When the task was added" },
  { id: "updated", label: "Updated", hint: "When it last changed" },
  { id: "sessions", label: "Sessions", hint: "Whether a session was started on it" },
];

export const DATE_BUCKETS: { id: string; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
  { id: "older", label: "More than 90 days ago" },
];

export const SESSION_OPTIONS: { id: string; label: string }[] = [
  { id: "with", label: "Has sessions" },
  { id: "without", label: "No sessions" },
];

const DAY = 24 * 60 * 60 * 1000;

function inBucket(time: number, bucket: string, now: number): boolean {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (bucket === "today") return time >= today.getTime();
  if (bucket === "older") return time < now - 90 * DAY;
  const days = Number.parseInt(bucket, 10);
  return Number.isFinite(days) && time >= now - days * DAY;
}

/** Whether a task has the value `value` of `field`. `sessions` counts the task's sessions that still exist. */
export function taskHas(task: Task, field: FilterField, value: string, sessions: number, now = Date.now()): boolean {
  switch (field) {
    case "status":
      return task.status === value;
    case "priority":
      return task.priority === value;
    case "folder":
      return (task.workspaceId ?? "") === value;
    case "created":
      return inBucket(task.createdAt, value, now);
    case "updated":
      return inBucket(task.updatedAt, value, now);
    case "sessions":
      return value === "with" ? sessions > 0 : sessions === 0;
  }
}

/** Whether a task meets every clause (a clause without values places no condition). */
export function matchesClauses(task: Task, clauses: FilterClause[], sessions: number, now = Date.now()): boolean {
  return clauses.every((c) => {
    if (c.values.length === 0) return true;
    const hit = c.values.some((v) => taskHas(task, c.field, v, sessions, now));
    return c.not ? !hit : hit;
  });
}

/** The clauses that place a condition, in field order. */
export const activeClauses = (view: BoardView) => (view.clauses ?? []).filter((c) => c.values.length > 0);

/** Sets one field's clause (removing it when it has no values), leaving the others. */
export function setClause(field: FilterField, patch: Partial<Omit<FilterClause, "field">>) {
  view.set((v) => {
    const clauses = v.clauses ?? [];
    const current = clauses.find((c) => c.field === field) ?? { field, values: [] };
    const next = { ...current, ...patch };
    const rest = clauses.filter((c) => c.field !== field);
    return { ...v, clauses: next.values.length || next.not ? [...rest, next] : rest };
  });
}

/** Removes every clause and added field; the quick filter (All / Open / Completed) stays. */
export const clearClauses = () => view.set((v) => ({ ...v, clauses: [], extraFields: [], savedId: undefined }));

const saved = createStore<SavedFilter[]>("sush.board.filters", []);
export const useSavedFilters = () => useSyncExternalStore(saved.subscribe, saved.get);

const sameClauses = (a: FilterClause[], b: FilterClause[]) => {
  const key = (cs: FilterClause[]) =>
    JSON.stringify(
      cs
        .filter((c) => c.values.length)
        .map((c) => [c.field, !!c.not, [...c.values].sort()])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    );
  return key(a) === key(b);
};

/** Whether the board shows exactly what `filter` saved. */
export const viewMatches = (v: BoardView, filter: SavedFilter) => v.filter === filter.filter && sameClauses(v.clauses ?? [], filter.clauses);

/** Saves what the board shows under `name`, or over the saved filter `id`. */
export function saveFilter(name: string, id?: string): SavedFilter {
  const v = view.get();
  const filter: SavedFilter = {
    id: id ?? crypto.randomUUID(),
    name: name.trim() || "Untitled filter",
    filter: v.filter,
    clauses: activeClauses(v),
  };
  saved.set((all) => (id && all.some((f) => f.id === id) ? all.map((f) => (f.id === id ? filter : f)) : [...all, filter]));
  view.set((cur) => ({ ...cur, savedId: filter.id }));
  return filter;
}

export function applySavedFilter(filter: SavedFilter) {
  view.set((v) => ({
    ...v,
    filter: filter.filter,
    clauses: filter.clauses,
    extraFields: filter.clauses.map((c) => c.field).filter((f) => !FILTER_FIELDS.find((x) => x.id === f)?.basic),
    savedId: filter.id,
    showFilters: true,
  }));
}

export function deleteSavedFilter(id: string) {
  saved.set((all) => all.filter((f) => f.id !== id));
  view.set((v) => (v.savedId === id ? { ...v, savedId: undefined } : v));
}

export const PRIORITIES: { id: Priority; label: string }[] = [
  { id: "low", label: "Low priority" },
  { id: "medium", label: "Medium priority" },
  { id: "high", label: "High priority" },
];

export const STATUSES: { id: TaskStatus; label: string }[] = [
  { id: "todo", label: "To do" },
  { id: "in-progress", label: "In progress" },
  { id: "blocked", label: "Needs attention" },
  { id: "review", label: "Ready for review" },
  { id: "done", label: "Done" },
];

/** A column on the board: a priority (open tasks only, plus "Completed") or a status. */
export type ColumnId = Priority | TaskStatus;

export function columnsFor(groupBy: GroupBy): { id: ColumnId; label: string }[] {
  return groupBy === "status" ? STATUSES : [...PRIORITIES, { id: "done", label: "Completed" }];
}

export const columnOf = (task: Task, groupBy: GroupBy): ColumnId =>
  groupBy === "status" || task.status === "done" ? task.status : task.priority;

const tasks = createStore<Task[]>("sush.board.tasks", []);
const view = createStore<BoardView>("sush.board.view", { groupBy: "status", layout: "board", filter: "all", sort: "manual" });

// The board used to open grouped by priority; move views saved then onto status
// once, so a later switch back to priority sticks.
try {
  if (!localStorage.getItem("sush.board.status-default")) {
    localStorage.setItem("sush.board.status-default", "1");
    if (view.get().groupBy === "priority") view.set((v) => ({ ...v, groupBy: "status" }));
  }
} catch {
  // Storage unavailable: the default above still applies.
}

// The board's one folder filter became a clause of the filter bar.
if (view.get().folder !== undefined) {
  view.set(({ folder, ...v }) => ({ ...v, clauses: [...(v.clauses ?? []), { field: "folder", values: [folder ?? ""] }], showFilters: true }));
}

export const useTasks = () => useSyncExternalStore(tasks.subscribe, tasks.get);
export const getTasks = () => tasks.get();
export const getTask = (id: string) => tasks.get().find((t) => t.id === id);
export const useBoardView = () => useSyncExternalStore(view.subscribe, view.get);
export const setBoardView = (patch: Partial<BoardView>) => view.set((v) => ({ ...v, ...patch }));

/** A task the Board page should open once it shows, e.g. from a chat's "Updated your Board" row. Taken once. */
const focus = createStore<string | null>("sush.board.focus", null, false);
export const useBoardFocus = () => useSyncExternalStore(focus.subscribe, focus.get);
export const focusTask = (id: string | null) => focus.set(id);

export type TaskDraft = Pick<Task, "title" | "description" | "priority" | "status" | "workspaceId">;

/** Adds a task at the end of its column. */
export function createTask(draft: TaskDraft): Task {
  const now = Date.now();
  const all = tasks.get();
  const task: Task = {
    ...draft,
    title: draft.title.trim() || "Untitled task",
    id: crypto.randomUUID(),
    sessionIds: [],
    order: Math.max(0, ...all.map((t) => t.order)) + 1,
    createdAt: now,
    updatedAt: now,
  };
  tasks.set([...all, task]);
  return task;
}

export function updateTask(id: string, patch: Partial<Omit<Task, "id" | "createdAt">>) {
  tasks.set((all) =>
    all.map((t) =>
      t.id === id ? { ...t, ...patch, title: patch.title !== undefined ? patch.title.trim() || t.title : t.title, updatedAt: Date.now() } : t,
    ),
  );
}

export const deleteTask = (id: string) => tasks.set((all) => all.filter((t) => t.id !== id));

/**
 * Moves a task into `column` before `beforeId` (or to the end). In the priority view,
 * "Completed" marks it done and a priority column reopens a done task.
 */
export function moveTask(id: string, column: ColumnId, groupBy: GroupBy, beforeId?: string) {
  const all = tasks.get();
  const task = all.find((t) => t.id === id);
  if (!task) return;
  const patch: Partial<Task> = {};
  if (groupBy === "status") patch.status = column as TaskStatus;
  else if (column === "done") patch.status = "done";
  else {
    patch.priority = column as Priority;
    if (task.status === "done") patch.status = "todo";
  }
  const moved = { ...task, ...patch };
  const siblings = all
    .filter((t) => t.id !== id && columnOf(t, groupBy) === columnOf(moved, groupBy))
    .sort((a, b) => a.order - b.order);
  const at = beforeId ? siblings.findIndex((t) => t.id === beforeId) : -1;
  const prev = at === -1 ? siblings.at(-1) : siblings[at - 1];
  const next = at === -1 ? undefined : siblings[at];
  patch.order =
    prev && next ? (prev.order + next.order) / 2 : next ? next.order - 1 : prev ? prev.order + 1 : task.order;
  updateTask(id, patch);
}

/** Records a session started from the task, and moves a to-do task along. */
export function linkSession(id: string, sessionId: string) {
  const task = getTask(id);
  if (!task) return;
  updateTask(id, {
    sessionIds: task.sessionIds.includes(sessionId) ? task.sessionIds : [...task.sessionIds, sessionId],
    status: task.status === "todo" ? "in-progress" : task.status,
  });
}

/** What a session started from a task opens with in its composer. */
export function taskPrompt(task: Task): string {
  const body = task.description.trim();
  return body ? `${task.title}\n\n${body}` : task.title;
}
