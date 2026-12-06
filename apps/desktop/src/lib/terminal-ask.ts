// Asking the model from Cowork's terminal: `# question` at the prompt, or ⌘I. One call to the
// chat's current model (`complete`), not a session: nothing runs, the answer is text plus
// commands the user can put on the line (Enter) or run (⌘Enter). Only what's listed in
// `TerminalContext` is sent, and only when the user asks.

import { complete, type CompleteOptions } from "@/lib/complete";
import { friendlyName } from "@/lib/model-names";
import { capsFor, reasoningRequest } from "@/lib/reasoning";
import { providerFormat } from "@/lib/sessions";
import { getTarget } from "@/lib/store";

export interface TerminalContext {
  question: string;
  shell: string;
  /** The folder the shell is in. */
  cwd: string;
  /** Recent commands with what they printed, oldest first. */
  recent: { command: string; output: string }[];
  /** Text the user selected in the terminal, if any. */
  selection?: string;
}

export type AnswerPart = { type: "text"; text: string } | { type: "command"; command: string };

/** How many recent commands go with a question, and how much of their output in all. */
export const RECENT_COMMANDS = 5;
const OUTPUT_CHARS = 8_000;
const SELECTION_CHARS = 4_000;

const SYSTEM = `You help someone at a terminal in their project folder. Answer their question briefly, from the context given: the folder, recent commands with their output, and any text they selected.

When a command would help, put each one in its own fenced block marked sh (or powershell for PowerShell), one command per block, ready to run in the folder they're in. They see each block as a button and run it themselves; you can't run anything. Prefer commands that only look before ones that change or delete things, and say what a command changes before suggesting it. Don't suggest sudo unless they ask.

Keep the prose to a few sentences. No headings.`;

/** The name of the model a question goes to, or null when none is picked. */
export function askModelName(): string | null {
  const target = getTarget();
  return target ? friendlyName(target.model) : null;
}

/** Ask the chat's current model; the reply split into prose and commands. `options` streams and cancels. */
export async function askTerminal(ctx: TerminalContext, options: CompleteOptions = {}): Promise<AnswerPart[]> {
  const target = getTarget();
  if (!target) throw new Error("Pick a model in a chat first.");
  // A quick question wants a quick answer: thinking off where it can be, else the lowest level the
  // model takes. Left to itself a model like Grok 4.7 thinks at "high" for a minute first.
  const caps = capsFor(target.providerId, providerFormat(target.providerId), target.model);
  const reasoning = reasoningRequest(caps, { thinking: false, effort: "low" });
  return parseAnswer(await complete(target, SYSTEM, userMessage(ctx), { ...options, reasoning }));
}

function userMessage({ question, shell, cwd, recent, selection }: TerminalContext) {
  // The newest output matters most: trim from the oldest.
  let budget = OUTPUT_CHARS;
  const shown = [...recent].reverse().map(({ command, output }) => {
    const text = output.length > budget ? `…${output.slice(output.length - Math.max(budget, 0))}` : output;
    budget -= text.length;
    return `$ ${command}\n${text.trimEnd()}`;
  });
  const parts = [`Shell: ${shell}`, `Folder: ${cwd}`];
  if (shown.length) parts.push(`<recent>\n${shown.reverse().join("\n\n")}\n</recent>`);
  if (selection) parts.push(`<selection>\n${selection.slice(0, SELECTION_CHARS)}\n</selection>`);
  parts.push(`Question: ${question}`);
  return parts.join("\n\n");
}

/** Prose and fenced commands, in order. A block of several lines stays one command. */
export function parseAnswer(reply: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  const fence = /```[\w-]*[^\S\n]*\n([\s\S]*?)```/g;
  let at = 0;
  for (let m = fence.exec(reply); m; m = fence.exec(reply)) {
    const text = reply.slice(at, m.index).trim();
    if (text) parts.push({ type: "text", text });
    // Strip prompt symbols the model may copy in.
    const command = m[1]
      .split("\n")
      .map((l) => l.replace(/^\s*(?:\$|PS>)\s+/, ""))
      .join("\n")
      .trim();
    if (command) parts.push({ type: "command", command });
    at = m.index + m[0].length;
  }
  const rest = reply.slice(at).trim();
  if (rest) parts.push({ type: "text", text: rest });
  return parts;
}
