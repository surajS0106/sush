// Finished tool calls, and the thinking between them, collapse into one line
// ("Worked for 5s · Read 3 files and ran 2 commands") that expands to the
// individual steps on a rail. Calls still running or waiting for the user stay
// visible on their own.

import type { DynamicToolUIPart } from "ai";
import { CheckIcon, ChevronRightIcon, ListTreeIcon } from "lucide-react";
import { Children, useState } from "react";

import { TOOLS_LOAD, toolKind } from "@/lib/agent";
import { ARTIFACT_WRITE } from "@/lib/artifacts";
import { CRM_VIEW } from "@/lib/crm-tools";
import { SLIDES_WRITE } from "@/lib/slides";
import { DOC_EDIT, DOC_READ, DOC_WRITE } from "@/lib/docs";
import { DOCX_EDIT } from "@/lib/files";
import { TODO_WRITE } from "@/lib/todos";
import { isInstamartCartTool } from "@/lib/instamart-cart";
import { hasSwiggyCard } from "@/lib/swiggy";
import type { SushUIMessage } from "@/lib/transport";
import { cn } from "@/lib/utils";

type Part = SushUIMessage["parts"][number];

/** Settled calls whose results are a line, not a card the user acts on. */
function groupableTool(p: Part, supersededCart: boolean): p is DynamicToolUIPart {
  if (p.type !== "dynamic-tool" || p.toolName === ARTIFACT_WRITE || p.toolName === SLIDES_WRITE) return false;
  // A written doc keeps its card in view; a failed one can collapse.
  if ((p.toolName === DOC_WRITE || p.toolName === DOC_EDIT) && p.state === "output-available") return false;
  // So does a new version of a Word file.
  if (p.toolName === DOCX_EDIT && p.state === "output-available") return false;
  // A proposed CRM view keeps its "Open view" button in sight.
  if (p.toolName === CRM_VIEW && p.state === "output-available") return false;
  // Restaurants, a cart or an order stay in view; a failed call can collapse, and so can a cart a later call replaced.
  if (hasSwiggyCard(p.toolName) && p.state === "output-available" && !supersededCart) return false;
  const kind = toolKind(p.toolName);
  // A generated image, a map, a flight, weather or topic card stays in view; a failed one can collapse.
  if ((kind === "image" || kind === "map" || kind === "flights" || kind === "weather" || kind === "topic") && p.state === "output-available") return false;
  return kind !== "ask-user" && kind !== "agent" && kind !== "skill-save" && kind !== "automation-save" && (p.state === "output-available" || p.state === "output-error");
}

function groupable(p: Part, supersededCart: boolean) {
  return p.type === "step-start" || (p.type === "reasoning" && p.state !== "streaming") || groupableTool(p, supersededCart);
}

/**
 * Part indices to render, with runs of finished activity as arrays. A run
 * becomes a group when it holds a tool call and at least two visible steps.
 * The call `keep` names (the live branch card) stays out of every group, and
 * so does the latest to-do list: the plan as it stands stays in view.
 */
export function groupParts(parts: Part[], keep?: string): (number | number[])[] {
  const out: (number | number[])[] = [];
  let run: number[] = [];
  const shown = (p: Part) => p.type === "dynamic-tool" && p.toolName !== TOOLS_LOAD;
  const flush = () => {
    const tools = run.filter((i) => shown(parts[i])).length;
    const visible = run.filter((i) => {
      const p = parts[i];
      return shown(p) || (p.type === "reasoning" && !!p.text);
    }).length;
    if (tools > 0 && visible >= 2) out.push(run);
    else out.push(...run);
    run = [];
  };
  const lastCart = parts.findLastIndex((p) => p.type === "dynamic-tool" && isInstamartCartTool(p.toolName));
  const lastTodo = parts.findLastIndex((p) => p.type === "dynamic-tool" && p.toolName === TODO_WRITE && p.state === "output-available");
  parts.forEach((p, i) => {
    const supersededCart = i !== lastCart && p.type === "dynamic-tool" && isInstamartCartTool(p.toolName);
    const kept = (keep && p.type === "dynamic-tool" && p.toolCallId === keep) || i === lastTodo;
    if (groupable(p, supersededCart) && !kept) run.push(i);
    else {
      flush();
      out.push(i);
    }
  });
  flush();
  return out;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/** "Read 3 files, searched twice and ran a command". */
export function activitySummary(parts: Part[]): { text: string; failed: number } {
  const count = { read: 0, search: 0, edit: 0, command: 0, commit: 0, merge: 0, branch: 0, doc: 0, memory: 0, chats: 0, skill: 0, plan: 0, browser: 0, sources: 0, board: 0, app: 0, crm: 0, other: 0 };
  let failed = 0;
  for (const p of parts) {
    if (p.type !== "dynamic-tool" || p.toolName === TOOLS_LOAD) continue;
    if (p.state === "output-error") failed++;
    const name = p.toolName;
    if (name === "fs_read") count.read++;
    else if (name === "fs_list" || name === "fs_glob" || name === "fs_search") count.search++;
    else if (name === "fs_write" || name === "fs_edit" || name === "fs_move" || name === "fs_delete") count.edit++;
    else if (name === "shell_run") count.command++;
    else if (name === "git_commit") count.commit++;
    else if (name === "git_merge") count.merge++;
    else if (name === "branch_status") count.branch++;
    else if (name === DOC_READ) count.doc++;
    else {
      const kind = toolKind(name);
      if (kind === "memory") count.memory++;
      else if (kind === "chats") count.chats++;
      else if (kind === "skill") count.skill++;
      else if (kind === "browser") count.browser++;
      else if (kind === "notebook") count.sources++;
      else if (kind === "todos") count.plan++;
      else if (kind === "board") count.board++;
      else if (kind === "app") count.app++;
      else if (kind === "crm") count.crm++;
      else count.other++;
    }
  }
  const phrases = [
    count.read && `read ${plural(count.read, "a file", "files")}`,
    count.search && `searched ${count.search === 1 ? "the folder" : `${count.search} times`}`,
    count.edit && `edited ${plural(count.edit, "a file", "files")}`,
    count.command && `ran ${plural(count.command, "a command", "commands")}`,
    count.commit && `committed ${count.commit === 1 ? "once" : `${count.commit} times`}`,
    count.merge && "merged",
    count.branch && "checked the branch",
    count.doc && `read the doc${count.doc > 1 ? ` ${count.doc} times` : ""}`,
    count.plan && "updated the plan",
    count.memory && "updated memory",
    count.chats && "looked through past chats",
    count.skill && `used ${plural(count.skill, "a skill", "skills")}`,
    count.browser && "used the browser",
    count.sources && `searched the sources${count.sources > 1 ? ` ${count.sources} times` : ""}`,
    count.board && "worked on the Board",
    count.app && `used ${plural(count.app, "an app tool", "app tools")}`,
    count.crm && "worked in the CRM",
    count.other && `used ${plural(count.other, "a tool", "tools")}`,
  ].filter((s): s is string => !!s);
  const joined = phrases.length > 1 ? `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)}` : (phrases[0] ?? "worked");
  return { text: joined[0].toUpperCase() + joined.slice(1), failed };
}

/**
 * How long the stretch of work took: from its first step's start (`at` on a
 * step-start) to its last call's end (`callProviderMetadata.sush.endedAt`),
 * both set by the run. Unknown on replies saved before they were recorded.
 */
export function workedFor(parts: Part[]): number | null {
  let start: number | undefined;
  let end: number | undefined;
  for (const p of parts) {
    if (p.type === "step-start" && start === undefined) {
      const at = (p as { at?: unknown }).at;
      if (typeof at === "number") start = at;
    } else if (p.type === "dynamic-tool") {
      const ended = (p.callProviderMetadata?.sush as { endedAt?: unknown } | undefined)?.endedAt;
      if (typeof ended === "number") end = Math.max(end ?? 0, ended);
    }
  }
  return start !== undefined && end !== undefined && end >= start ? end - start : null;
}

/** `5s`, `1m 12s`. */
function seconds(ms: number) {
  const total = Math.max(1, Math.round(ms / 1000));
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${total % 60}s`;
}

export function ActivityGroup({ parts, children }: { parts: Part[]; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { text, failed } = activitySummary(parts);
  const took = workedFor(parts);
  const steps = Children.toArray(children);
  return (
    <div className="text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground"
      >
        <ListTreeIcon className="size-4 shrink-0" />
        <span className="text-left">
          {took !== null && <span className="text-foreground/80">Worked for {seconds(took)} · </span>}
          {took !== null ? text[0].toLowerCase() + text.slice(1) : text}
        </span>
        {failed > 0 && <span className="text-destructive">· {failed} failed</span>}
        <ChevronRightIcon className={cn("size-3.5 transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        // Each step a dot on a rail; the last one, a check once it all went through.
        <ol className="mt-2 ml-2 flex flex-col gap-3 border-l border-dashed pl-4">
          {steps.map((step, i) => {
            const last = i === steps.length - 1;
            return (
              <li key={i} className="relative animate-[fade-up_200ms_ease-out_both]" style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}>
                {last && failed === 0 ? (
                  <span className="absolute top-1 -left-[23.5px] flex size-3.5 items-center justify-center rounded-full bg-brand text-brand-foreground">
                    <CheckIcon className="size-2.5" strokeWidth={3} />
                  </span>
                ) : (
                  <span className="absolute top-2 -left-[19.5px] size-1.5 rounded-full bg-muted-foreground/40" />
                )}
                {step}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
