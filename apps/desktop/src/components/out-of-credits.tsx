// The card for a provider account that ran out of credits: Sushi checking an
// empty wallet (`BrokeSushi`), then Add credits (the provider's billing page),
// Use another model and Try again, with the provider's own error under Details.
// Shown in a chat when a reply fails, and in a shared session's room when
// `@Sush` can't answer (`share-activity.tsx`). Recognising the error and the
// billing page: `lib/billing.ts`.

import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLinkIcon, RefreshCcwIcon } from "lucide-react";
import type { ReactNode } from "react";

import { BrokeSushi } from "@/components/broke-sushi";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { Billing } from "@/lib/billing";
import { cn } from "@/lib/utils";

export function OutOfCreditsCard({
  billing,
  error,
  children,
  onPickModel,
  onRetry,
  compact,
  className,
}: {
  billing?: Billing;
  /** The provider's error, under Details. */
  error: string;
  /** What couldn't happen, after the shared opening line. */
  children: ReactNode;
  onPickModel: () => void;
  onRetry: () => void;
  /** Narrow places (the room): a smaller Sushi above the text. */
  compact?: boolean;
  className?: string;
}) {
  const name = billing?.name ?? "provider";
  return (
    <Alert variant="destructive" className={cn("flex items-start gap-3 px-3 py-3", compact && "flex-col gap-1.5", className)}>
      {/* Wrapped: the alert sizes a direct svg child as an icon. */}
      <div className={cn("shrink-0", compact ? "-mb-1" : "mt-1 max-sm:hidden")}>
        <BrokeSushi size={compact ? 56 : 84} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <AlertTitle>Out of {name} credits</AlertTitle>
        <AlertDescription className="break-words">
          <p>
            Sushi checked the wallet and only flies came out. Your {name} account has no credits left, {children}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {billing?.url && (
              <Button size="sm" variant="outline" className="h-7 rounded-full text-xs" onClick={() => void openUrl(billing.url!)}>
                Add credits <ExternalLinkIcon className="size-3" />
              </Button>
            )}
            <Button size="sm" variant="outline" className="h-7 rounded-full text-xs" onClick={onPickModel}>
              Use another model
            </Button>
            <Button size="sm" variant="ghost" className="h-7 rounded-full text-xs" onClick={onRetry}>
              <RefreshCcwIcon className="size-3" /> Try again
            </Button>
          </div>
          <details className="mt-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none">Details</summary>
            {error}
          </details>
        </AlertDescription>
      </div>
    </Alert>
  );
}
