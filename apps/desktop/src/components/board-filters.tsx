// The Board's filter bar, after Jira's basic filters: a chip per field (Status, Priority and
// Folder always; Created, Updated and Sessions from "More filters"), each "is" or "is not"
// any of several values picked from a searchable list that counts the tasks each would show.
// Filters can be cleared at once, and saved under a name to apply again later.

import { BookmarkIcon, CheckIcon, ChevronDownIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  applySavedFilter,
  clearClauses,
  DATE_BUCKETS,
  deleteSavedFilter,
  FILTER_FIELDS,
  matchesClauses,
  PRIORITIES,
  saveFilter,
  SESSION_OPTIONS,
  setBoardView,
  setClause,
  STATUSES,
  taskHas,
  useSavedFilters,
  viewMatches,
  type BoardView,
  type FilterClause,
  type FilterField,
  type Task,
} from "@/lib/board";
import { cn, isMobile } from "@/lib/utils";
import type { Workspace } from "@/lib/tauri";

type Option = { id: string; label: string };

export function BoardFilterBar({
  view,
  tasks,
  shown,
  workspaces,
  sessionCount,
}: {
  view: BoardView;
  /** Every task, before any filter. */
  tasks: Task[];
  /** How many tasks the board shows now. */
  shown: number;
  workspaces: Workspace[];
  sessionCount: (t: Task) => number;
}) {
  const clauses = view.clauses ?? [];
  const clauseOf = (field: FilterField) => clauses.find((c) => c.field === field);
  const extra = new Set<FilterField>([
    ...(view.extraFields ?? []),
    ...clauses.filter((c) => c.values.length).map((c) => c.field),
  ]);
  // Android has no folders.
  const fields = FILTER_FIELDS.filter((f) => (f.basic || extra.has(f.id)) && !(f.id === "folder" && isMobile));
  const active = clauses.filter((c) => c.values.length).length;

  const optionsFor = (field: FilterField): Option[] => {
    if (field === "status") return STATUSES;
    if (field === "priority") return PRIORITIES.map((p) => ({ id: p.id, label: p.label.replace(" priority", "") }));
    if (field === "sessions") return SESSION_OPTIONS;
    if (field === "created" || field === "updated") return DATE_BUCKETS;
    // Folders: those tasks use, plus any picked earlier that's since been removed.
    const picked = clauseOf("folder")?.values ?? [];
    const ids = new Set([...tasks.map((t) => t.workspaceId).filter((id): id is string => !!id), ...picked.filter(Boolean)]);
    return [
      { id: "", label: "No folder" },
      ...[...ids].map((id) => ({ id, label: workspaces.find((w) => w.id === id)?.name ?? "Removed folder" })),
    ];
  };

  // Faceted counts: how many tasks each value would show, given every other chip.
  const countsFor = (field: FilterField, options: Option[]) => {
    const others = clauses.filter((c) => c.field !== field);
    const now = Date.now();
    const pool = tasks.filter((t) => matchesClauses(t, others, sessionCount(t), now));
    return new Map(options.map((o) => [o.id, pool.filter((t) => taskHas(t, field, o.id, sessionCount(t), now)).length]));
  };

  const removeField = (field: FilterField) => {
    setClause(field, { values: [], not: false });
    setBoardView({ extraFields: (view.extraFields ?? []).filter((f) => f !== field) });
  };

  return (
    <div className="flex flex-wrap items-center gap-2 px-6 pb-3" role="toolbar" aria-label="Filters">
      {fields.map((f) => (
        <FieldChip
          key={f.id}
          label={f.label}
          clause={clauseOf(f.id)}
          options={optionsFor(f.id)}
          counts={(opts) => countsFor(f.id, opts)}
          onChange={(patch) => setClause(f.id, patch)}
          onRemove={f.basic ? undefined : () => removeField(f.id)}
        />
      ))}
      <MoreFilters
        added={extra}
        onToggle={(field, on) =>
          on
            ? setBoardView({ extraFields: [...(view.extraFields ?? []).filter((x) => x !== field), field] })
            : removeField(field)
        }
      />
      {active > 0 && (
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={clearClauses}>
          Clear filters
        </Button>
      )}
      <SavedFilters view={view} canSave={active > 0} />
      <span className="flex-1" />
      <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
        {shown === tasks.length ? `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}` : `${shown} of ${tasks.length} tasks`}
      </span>
    </div>
  );
}

function FieldChip({
  label,
  clause,
  options,
  counts,
  onChange,
  onRemove,
}: {
  label: string;
  clause?: FilterClause;
  options: Option[];
  counts: (options: Option[]) => Map<string, number>;
  onChange: (patch: Partial<Omit<FilterClause, "field">>) => void;
  /** Fields added from "More filters" can be taken off the bar. */
  onRemove?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const values = clause?.values ?? [];
  const not = !!clause?.not;
  const on = values.length > 0;
  const first = options.find((o) => o.id === values[0])?.label ?? "Removed folder";
  const toggle = (id: string) => onChange({ values: values.includes(id) ? values.filter((v) => v !== id) : [...values, id] });
  const tally = open ? counts(options) : undefined;

  return (
    <div
      className={cn(
        "flex h-8 items-center rounded-md border text-xs font-medium transition-colors",
        on ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn("flex h-full min-w-0 items-center gap-1.5 rounded-md pr-2 pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50", onRemove && "pr-1")}
            aria-label={on ? `${label} ${not ? "is not" : "is"} ${values.length} selected` : `Filter by ${label}`}
          >
            <span>{label}</span>
            {on && (
              <>
                <span className="font-normal opacity-70">{not ? "is not" : "is"}</span>
                <span className="max-w-36 truncate">{first}</span>
                {values.length > 1 && (
                  <span className="rounded bg-primary/15 px-1 tabular-nums">+{values.length - 1}</span>
                )}
              </>
            )}
            <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="start">
          <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
            <span className="text-xs font-medium text-muted-foreground">{label}</span>
            <div className="flex rounded-md bg-muted p-0.5" role="radiogroup" aria-label={`${label} condition`}>
              {[false, true].map((n) => (
                <button
                  key={String(n)}
                  type="button"
                  role="radio"
                  aria-checked={not === n}
                  onClick={() => onChange({ not: n })}
                  className={cn(
                    "rounded px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors",
                    not === n && "bg-background text-foreground shadow-sm",
                  )}
                >
                  {n ? "is not" : "is"}
                </button>
              ))}
            </div>
          </div>
          <Command className="rounded-none! bg-transparent">
            {options.length > 5 && <CommandInput placeholder={`Search ${label.toLowerCase()}`} />}
            <CommandList>
              <CommandEmpty>No matches</CommandEmpty>
              <CommandGroup>
                {options.map((o) => {
                  const checked = values.includes(o.id);
                  return (
                    <CommandItem key={o.id || "none"} value={`${o.label} ${o.id}`} onSelect={() => toggle(o.id)} aria-checked={checked} role="option">
                      <span
                        aria-hidden
                        className={cn(
                          "flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input",
                          checked && "border-primary bg-primary text-primary-foreground",
                        )}
                      >
                        {checked && <CheckIcon className="size-3" />}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{o.label}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{tally?.get(o.id) ?? ""}</span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
          <div className="flex items-center justify-between border-t px-3 py-1.5">
            <button
              type="button"
              disabled={!on && !not}
              onClick={() => onChange({ values: [], not: false })}
              className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              Clear selection
            </button>
            <span className="text-xs text-muted-foreground tabular-nums">
              {values.length} of {options.length}
            </span>
          </div>
        </PopoverContent>
      </Popover>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${label} filter`}
          onClick={onRemove}
          className="mr-1 flex size-5 items-center justify-center rounded opacity-70 hover:bg-foreground/10 hover:opacity-100"
        >
          <XIcon className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function MoreFilters({ added, onToggle }: { added: Set<FilterField>; onToggle: (field: FilterField, on: boolean) => void }) {
  const more = FILTER_FIELDS.filter((f) => !f.basic);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="text-muted-foreground">
          <PlusIcon />
          More filters
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command className="rounded-none! bg-transparent">
          <CommandInput placeholder="Search filters" />
          <CommandList>
            <CommandEmpty>No matches</CommandEmpty>
            <CommandGroup>
              {more.map((f) => {
                const checked = added.has(f.id);
                return (
                  <CommandItem key={f.id} value={`${f.label} ${f.hint}`} onSelect={() => onToggle(f.id, !checked)} aria-checked={checked} role="option">
                    <span
                      aria-hidden
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center self-start rounded-[4px] border border-input mt-0.5",
                        checked && "border-primary bg-primary text-primary-foreground",
                      )}
                    >
                      {checked && <CheckIcon className="size-3" />}
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span>{f.label}</span>
                      <span className="text-xs text-muted-foreground">{f.hint}</span>
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function SavedFilters({ view, canSave }: { view: BoardView; canSave: boolean }) {
  const saved = useSavedFilters();
  const current = saved.find((f) => f.id === view.savedId);
  const changed = !!current && !viewMatches(view, current);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");

  const save = () => {
    saveFilter(name);
    setNaming(false);
    setName("");
  };

  return (
    <>
      {canSave && (!current || changed) && (
        <Popover open={naming} onOpenChange={setNaming}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="text-primary hover:text-primary">
              {current ? "Save as new" : "Save filter"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64" align="start">
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <label htmlFor="board-filter-name" className="text-xs font-medium text-muted-foreground">
                Filter name
              </label>
              <Input id="board-filter-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. My urgent work" className="h-8" />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setNaming(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={!name.trim()}>
                  Save
                </Button>
              </div>
            </form>
          </PopoverContent>
        </Popover>
      )}
      {current && changed && (
        <Button variant="ghost" size="sm" className="text-primary hover:text-primary" onClick={() => saveFilter(current.name, current.id)}>
          Update “{current.name}”
        </Button>
      )}
      {saved.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className={cn("text-muted-foreground", current && !changed && "text-foreground")}>
              <BookmarkIcon />
              <span className="max-w-40 truncate">{current && !changed ? current.name : "Saved filters"}</span>
              <ChevronDownIcon className="opacity-70" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuLabel className="text-xs text-muted-foreground">Saved filters</DropdownMenuLabel>
            {saved.map((f) => (
              <DropdownMenuItem key={f.id} onSelect={() => applySavedFilter(f)} className="group">
                <span className="w-4 shrink-0">{f.id === view.savedId && !changed && <CheckIcon className="size-4" />}</span>
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <button
                  type="button"
                  aria-label={`Delete ${f.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    deleteSavedFilter(f.id);
                  }}
                  className="rounded p-0.5 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus:opacity-100 hover:text-destructive"
                >
                  <Trash2Icon className="size-3.5" />
                </button>
              </DropdownMenuItem>
            ))}
            {active(view) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={clearClauses}>Clear filters</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}

const active = (view: BoardView) => (view.clauses ?? []).some((c) => c.values.length > 0);
