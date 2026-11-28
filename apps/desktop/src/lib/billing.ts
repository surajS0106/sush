// A provider account that has run out of credits: recognising the error, and
// where to top it up. Used by the chat's out-of-credits card and the room's
// `@Sush` answers (`components/out-of-credits.tsx`).

/**
 * Matches the errors providers return when the account has no credits or hit its spending limit:
 * OpenAI ("insufficient_quota", "no credits remaining"), Anthropic ("credit balance is too low"),
 * xAI, OpenRouter ("requires more credits", 402), Ollama Cloud ("Add usage credits", 402) and the
 * like. Rate limits (429 "slow down") don't match.
 */
export function isOutOfCredits(message: string) {
  return /insufficient[_ ](quota|credits?|balance|funds)|no credits|(credits?|balance) (is )?(too low|exhausted|remaining: 0)|out of credits|exceeded your (current )?quota|requires more credits|add (more |usage )?credits|purchase credits|payment required|HTTP 402\b|billing (hard )?limit|spending limit/i.test(
    message,
  );
}

// Billing pages of the providers we know, by API host, with the name to show.
const BILLING: Record<string, { name: string; url: string }> = {
  "api.openai.com": { name: "OpenAI", url: "https://platform.openai.com/settings/organization/billing/overview" },
  "api.anthropic.com": { name: "Anthropic", url: "https://console.anthropic.com/settings/billing" },
  "api.x.ai": { name: "xAI", url: "https://console.x.ai" },
  "openrouter.ai": { name: "OpenRouter", url: "https://openrouter.ai/settings/credits" },
  "api.groq.com": { name: "Groq", url: "https://console.groq.com/settings/billing" },
  "api.deepseek.com": { name: "DeepSeek", url: "https://platform.deepseek.com/top_up" },
  "api.mistral.ai": { name: "Mistral", url: "https://console.mistral.ai/billing" },
  "ollama.com": { name: "Ollama", url: "https://ollama.com/settings" },
};

export interface Billing {
  url?: string;
  name?: string;
}

/**
 * Where to add credits, and whose. The error's own https link wins, since it names the account that
 * actually ran dry (which may not be the picked model's: a local Ollama forwards cloud models to
 * ollama.com); then the provider's known billing page.
 */
export function billingTarget(baseUrl: string | undefined, providerName: string | undefined, message: string): Billing {
  const host = (url: string | undefined) => {
    try {
      return url ? new URL(url).hostname.toLowerCase() : "";
    } catch {
      return "";
    }
  };
  const link = message.match(/https:\/\/[^\s"')<>]+/)?.[0]?.replace(/[.,;:]+$/, "");
  if (link) {
    const linkHost = host(link);
    const named = Object.entries(BILLING).find(([api]) => {
      const domain = api.split(".").slice(-2).join(".");
      return linkHost === domain || linkHost.endsWith(`.${domain}`);
    })?.[1];
    // The link's owner, when we know it, over the picked provider's name ("Ollama", not "Ollama (local)").
    return { url: link, name: named?.name ?? providerName };
  }
  const known = BILLING[host(baseUrl)];
  return { url: known?.url, name: providerName ?? known?.name };
}
