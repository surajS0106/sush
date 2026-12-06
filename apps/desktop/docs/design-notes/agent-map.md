# Agent Map — Design Notes

Last updated: 2026-12-07

## What changed

### 2026-12-07
- New `AgentsChip` in the composer footer, first in the right-hand controls before the permission mode: a pill styled like the model picker's (border, faint fill, muted text until an agent works) with a dot and "N agents" (just the number in a narrow composer), N being the sub-agents still working (starting, working or waiting for input). It is always there, a new conversation included, reading "0 agents" when none are working; with no agents yet, the map says so (`src/components/agent-map.tsx`, `src/components/composer.tsx`). Only Cowork sessions (a `workspaceId`) show it; plain chats and notebooks don't.
- The chip opens an "Agent map" dialog: the lead (session title, its model, the tokens in context from the last reply's `contextTokens`) on the left, joined by a bracket to one node per sub-agent on the right. Each node shows its running time, its total tokens (input billed plus output, summed over the child thread's replies) and, once finished, its state (`src/components/agent-map.tsx`).
- Clicking a node opens a details section: state, model, running time, tokens in and out, steps, files changed, the full task prompt, and "Show in chat" ("Answer in chat" when it needs input), which closes the dialog and scrolls to that agent's graph in the transcript.
- The tray's helpers (`spawnCalls`, `elapsed`, `formatDuration`, `filesChanged`, `StateIcon`, `STATE_LABEL`, `STATE_TEXT`, `plural`) are now exported from `src/components/agents-tray.tsx` and shared with the map, not copied.
- Changelog entry in `UNRELEASED` (`src/lib/changelog.ts`).

## Why

The tray above the composer lists the sub-agents started since the user's last message. It answers "what's happening now" but not "what has this session cost, and which agent did what", and once a reply finishes and the user writes again, older agents drop out of it. The map covers every agent in the thread, with usage per agent, so a long Cowork session that fanned out several times can be read at a glance. The chip keeps that one click away. It shows in every conversation, a new one included, even at "0 agents", so the map is always in the same place to find rather than appearing only after a fan-out.

The chip counts working agents, not all agents, because the number the user acts on is "is anything still running". The dialog's description gives the total.

Details stay inside the dialog, not in the child thread's own view, because the transcript graph already shows an agent's work and approvals. "Show in chat" sends the user there instead of duplicating it.

## What makes it stand out

- One source of truth for agent state: `agentState` from `subagents.tsx` and the run statuses from `useThreadStatuses`, the same inputs as the tray and the transcript graph, so the three never disagree.
- Usage is read from the child threads' own reply metadata (`inputTokens`, `outputTokens`, `steps`, `model`), so a sub-agent on a different model or provider reports its own figures.
- Running times tick once a second only while some agent is active; the interval is torn down when none is.
- The bracket connectors are pure CSS (`before`/`after` on each list item, trimmed on the first and last), so they follow any number of agents and scroll with the list. Below the `sm` breakpoint the layout stacks and the connectors are hidden.
- The chip and nodes have text labels plus the dot, so state isn't carried by colour alone; the node toggles use `aria-pressed`, and the details section is a labelled region.
