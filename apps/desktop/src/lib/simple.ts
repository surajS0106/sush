// Simple mode: Sush as a plain chat app, for people who want to type a question and get
// an answer, like ChatGPT, without Cowork, pages, pickers or the model thinking out loud.
//
// What changes when it's on:
//   requests   a short prompt (SIMPLE_STYLE), only web search, images and memory as tools,
//              the least thinking the model allows, no sub-agents (`RunConfig.simple`)
//   composer   no permission, thinking or context controls, no keyboard hints, the
//              model picker only until a model is picked
//   replies    thinking stays folded, no token counts
//   sidebar    no Chat/Cowork switch, no pages, no feature cards
// Cowork sessions made before it was turned on keep their full setup.

import { setPrefs, usePrefs } from "@/lib/library";
import type { ReasoningPrefs } from "@/lib/reasoning";

export const useSimpleMode = () => usePrefs().simple;

export const setSimpleMode = (simple: boolean) => setPrefs({ simple });

/** How to answer in simple mode, first in its prompt. Short replies are most of what makes it feel quick. */
export const SIMPLE_STYLE =
  "Answer like a friendly, patient helper. Use plain, everyday words and explain any technical term you can't avoid. " +
  "Get to the answer in your first sentence, then add only what's useful: usually a few sentences, or a short list " +
  "for steps or options. A greeting gets a short, warm reply. Don't ask questions back unless you can't help without " +
  "an answer, and then ask just one. Search the web only when the answer depends on recent, local or changing facts " +
  "(news, prices, opening hours, weather); answer everything else straight away.";

/** The least thinking the model allows: off where it can be, else the lowest level (`effectiveReasoning`). */
export const SIMPLE_REASONING: ReasoningPrefs = { thinking: false, effort: "low" };
