// The composer's "N agents" chip and the Agent map it opens: the lead on the
// left, a node per sub-agent the thread started on the right, each with how
// long it ran and the tokens it used. Clicking an agent shows its details
// (task, state, model, usage, files changed) and can jump to its graph in the
// transcript. The tray above the composer (`agents-tray.tsx`) lists the same
// agents; this is the whole thread's picture at a glance.

import type { DynamicToolUIPart } from "ai";
import { useEffect, useMemo, useState } from "react";

import {
  elapsed,
  filesChanged,
  formatDuration,
  plural,
  spawnCalls,
  STATE_LABEL,
  STATE_TEXT,
  StateIcon,
} from "@/components/agents-tray";
import { agentState, childThreadId, describe, isActive, type AgentState, type ChildStatus } from "@/components/subagents";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useRunningToolCalls } from "@/lib/agent";
import { friendlyName } from "@/lib/model-names";
import { threadMessages, useThreadStatuses } from "@/lib/sessions";
import { getConversations } from "@/lib/store";
import type { SushUIMessage } from "@/lib/transport";
import { cn } from "@/lib/utils";

interface Agent {
  part: DynamicToolUIPart;
  state: AgentState;
  child: string;
}

/** The dot on the chip and each node: green while working, amber when it needs you, grey otherwise. */
function Dot({ state }: { state?: AgentState }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        state === "needs-input" ? "bg-amber-500" : state && isActive(state) ? "bg-emerald-500" : state === "failed" ? "bg-destructive" : "bg-muted-foreground/50",
      )}
    />
  );
}

/** Tokens a thread's replies used (input billed plus output), and the model of its latest reply. */
function usage(messages: SushUIMessage[]) {
  let input = 0;
  let output = 0;
  let steps = 0;
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    input += m.metadata?.inputTokens ?? 0;
    output += m.metadata?.outputTokens ?? 0;
    steps += m.metadata?.steps ?? 0;
  }
  const last = messages.findLast((m) => m.role === "assistant" && m.metadata?.model);
  return {
    input,
    output,
    steps,
    model: last?.metadata?.model ? friendlyName(last.metadata.model) : undefined,
    context: messages.findLast((m) => m.role === "assistant" && m.metadata?.contextTokens)?.metadata?.contextTokens,
  };
}

function formatTokens(n: number) {
  if (n < 1000) return `${n}`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
}

/** The thread's sub-agents with their states, and a clock that ticks while any of them works. */
function useAgents(threadId: string, messages: SushUIMessage[]) {
  const calls = useMemo(() => spawnCalls(messages), [messages]);
  const running = useRunningToolCalls();
  const children = calls.map((c) => childThreadId(threadId, c.part.toolCallId));
  const statuses = useThreadStatuses(children).split(",") as ChildStatus[];
  const agents: Agent[] = calls.map((c, i) => ({
    part: c.part,
    child: children[i],
    state: agentState(c.part, statuses[i] ?? "", running.has(c.part.toolCallId)),
  }));
  const active = agents.filter((a) => isActive(a.state)).length;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (active === 0) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return { agents, active, now };
}

/** The composer's chip: how many sub-agents are working; opens the Agent map. Always shown, "0 agents" in a new conversation. */
export function AgentsChip({ threadId, messages }: { threadId: string; messages: SushUIMessage[] }) {
  const { agents, active, now } = useAgents(threadId, messages);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`${plural(active, "agent")} working. Open the agent map`}
        className={cn(
          // The model picker's pill, so the two read as a set.
          "flex h-8 items-center gap-1.5 rounded-full border border-foreground/10 bg-foreground/[0.03] px-3 text-[13px] whitespace-nowrap shadow-xs transition-colors hover:bg-foreground/[0.06] hover:text-foreground dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10",
          active ? "text-foreground" : "text-muted-foreground",
        )}
      >
        <Dot state={active ? "working" : undefined} />
        {/* A narrow composer shows the dot and the number only. */}
        <span className="tabular-nums">
          {active}
          <span className="hidden @sm:inline"> {active === 1 ? "agent" : "agents"}</span>
        </span>
      </button>
      <AgentMapDialog open={open} onOpenChange={setOpen} threadId={threadId} messages={messages} agents={agents} now={now} />
    </>
  );
}

function AgentMapDialog({
  open,
  onOpenChange,
  threadId,
  messages,
  agents,
  now,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  threadId: string;
  messages: SushUIMessage[];
  agents: Agent[];
  now: number;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (!open) setPicked(null);
  }, [open]);

  const lead = usage(messages);
  const title = getConversations().find((c) => c.id === threadId)?.title || "This session";
  const selected = agents.find((a) => a.part.toolCallId === picked);

  const showInChat = (callId: string) => {
    onOpenChange(false);
    // After the dialog lets go of focus and scroll.
    requestAnimationFrame(() =>
      document.querySelector(`[data-agent-calls~="${CSS.escape(callId)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }),
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Agent map</DialogTitle>
          <DialogDescription>{agents.length ? `${plural(agents.length, "agent")} · click an agent for details` : "This session’s sub-agents"}</DialogDescription>
        </DialogHeader>

        {agents.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
            No agents yet. When Sush hands part of a task to a sub-agent, it shows up here with its running time and tokens.
          </p>
        ) : (
        <div className="flex items-center max-sm:flex-col max-sm:items-stretch max-sm:gap-2">
          {/* The lead: this session's own model. */}
          <div className="min-w-0 flex-1 rounded-lg border bg-card px-3 py-2">
            <div className="flex items-center gap-2">
              <Dot state={agents.some((a) => isActive(a.state)) ? "working" : undefined} />
              <span className="truncate text-sm font-medium">{title}</span>
            </div>
            <p className="truncate pl-3.5 text-xs text-muted-foreground">
              {[lead.model, lead.context !== undefined && `${formatTokens(lead.context)} tokens in context`].filter(Boolean).join(" · ") || "Lead"}
            </p>
          </div>
          <span aria-hidden className="w-4 shrink-0 border-t max-sm:hidden" />
          {/* Its agents, joined to it by a bracket. */}
          <ul className="min-w-0 flex-1 overflow-y-auto max-h-[45vh] sm:pl-4">
            {agents.map((a) => {
              const u = usage(threadMessages(a.child));
              const took = elapsed(a.child, isActive(a.state), now);
              const tokens = u.input + u.output;
              const on = picked === a.part.toolCallId;
              return (
                <li
                  key={a.part.toolCallId}
                  className={cn(
                    "relative py-1",
                    "sm:before:absolute sm:before:top-1/2 sm:before:-left-4 sm:before:w-4 sm:before:border-t",
                    "sm:after:absolute sm:after:inset-y-0 sm:after:-left-4 sm:after:border-l sm:first:after:top-1/2 sm:last:after:bottom-1/2",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setPicked(on ? null : a.part.toolCallId)}
                    aria-pressed={on}
                    className={cn(
                      "w-full rounded-lg border bg-card px-3 py-2 text-left transition-colors hover:bg-accent",
                      on && "border-foreground/30 bg-accent",
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <Dot state={a.state} />
                      <span className="truncate text-sm font-medium">{describe(a.part)}</span>
                    </div>
                    <p className="truncate pl-3.5 text-xs text-muted-foreground tabular-nums">
                      {[took !== undefined && formatDuration(took), tokens > 0 && `${formatTokens(tokens)} tokens`, !isActive(a.state) && STATE_LABEL[a.state]]
                        .filter(Boolean)
                        .join(" · ") || STATE_LABEL[a.state]}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        )}

        {selected && <AgentDetails agent={selected} now={now} onShow={() => showInChat(selected.part.toolCallId)} />}
      </DialogContent>
    </Dialog>
  );
}

function AgentDetails({ agent, now, onShow }: { agent: Agent; now: number; onShow: () => void }) {
  const u = usage(threadMessages(agent.child));
  const took = elapsed(agent.child, isActive(agent.state), now);
  const files = filesChanged(agent.child);
  const prompt = ((agent.part.input ?? {}) as { prompt?: string }).prompt?.trim();
  const rows: [string, string][] = [
    ["Model", u.model ?? "—"],
    ["Running time", took !== undefined ? formatDuration(took) : "—"],
    ["Tokens", u.input + u.output > 0 ? `${formatTokens(u.input)} in · ${formatTokens(u.output)} out` : "—"],
    ["Steps", u.steps ? `${u.steps}` : "—"],
    ["Files changed", `${files}`],
  ];
  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3" aria-label={`${describe(agent.part)} details`}>
      <div className="flex items-center gap-2">
        <StateIcon state={agent.state} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{describe(agent.part)}</span>
        <span className={cn("shrink-0 text-xs", STATE_TEXT[agent.state])}>{STATE_LABEL[agent.state]}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      {prompt && (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Task</span>
          <p className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-md bg-background p-2 text-xs">{prompt}</p>
        </div>
      )}
      <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={onShow}>
          {agent.state === "needs-input" ? "Answer in chat" : "Show in chat"}
        </Button>
      </div>
    </section>
  );
}
