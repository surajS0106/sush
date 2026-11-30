import { PlugIcon } from "lucide-react";

import { brandLogo, catalogEntry, connectorColorIcon, connectorIcon, type ColorIcon } from "@/lib/connector-catalog";
import { cn } from "@/lib/utils";

/** A connector's full-colour mark as it is, swapped for the brand's dark variant in dark mode when it has one. */
export function ColorMark({ icon, className }: { icon: ColorIcon; className?: string }) {
  const base = "shrink-0 object-contain";
  if (!icon.dark) return <img src={icon.light} alt="" draggable={false} className={cn(base, className)} />;
  return (
    <>
      <img src={icon.light} alt="" draggable={false} className={cn(base, className, "dark:hidden")} />
      <img src={icon.dark} alt="" draggable={false} className={cn(base, className, "hidden dark:block")} />
    </>
  );
}

/** A connector's own logo: full colour where it ships one, else its mark in the brand colour, else a plug.
 *  Every small connector logo (composer menu, @-mentions, tool calls) goes through here. */
export function ConnectorMark({
  connector,
  className = "size-4",
}: {
  connector: Parameters<typeof connectorIcon>[0];
  className?: string;
}) {
  const brand = brandLogo(connector);
  if (brand) return <img src={brand} alt="" className={cn("shrink-0 rounded-[20%] object-cover", className)} />;
  const full = connectorColorIcon(connector);
  if (full) return <ColorMark icon={full} className={className} />;
  const src = connectorIcon(connector);
  if (!src) return <PlugIcon className={className} />;
  return (
    <span
      aria-hidden
      className={cn("shrink-0 bg-current", className)}
      style={{
        backgroundColor: catalogEntry(connector.catalogId ?? connector.id)?.color,
        mask: `url("${src}") center / contain no-repeat`,
        WebkitMask: `url("${src}") center / contain no-repeat`,
      }}
    />
  );
}
