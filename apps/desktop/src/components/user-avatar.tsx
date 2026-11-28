// The account's picture: an uploaded photo, a built-in sushi avatar, or the
// name's initial on the accent color.

import { builtinAvatar, spriteRects, type AvatarDef } from "@/lib/avatars";
import { cn } from "@/lib/utils";

interface UserAvatarProps {
  image?: string | null;
  name?: string | null;
  email?: string | null;
  className?: string;
  /** Someone else's id: their initial sits on a color of their own instead of the accent. */
  colorSeed?: string | null;
}

// Mid-tone hues that hold white text in light and dark themes.
const SEED_COLORS = ["#2563eb", "#0d9488", "#16a34a", "#ca8a04", "#ea580c", "#dc2626", "#9333ea", "#4f46e5", "#0891b2", "#65a30d", "#c026d3", "#475569"];

function seedColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return SEED_COLORS[Math.abs(h) % SEED_COLORS.length];
}

export function UserAvatar({ image, name, email, className, colorSeed }: UserAvatarProps) {
  const avatar = builtinAvatar(image);
  const base = cn("relative flex shrink-0 items-center justify-center overflow-hidden rounded-full", className);
  if (avatar) return <AvatarSprite avatar={avatar} className={base} />;
  if (image) return <img src={image} alt="" draggable={false} className={cn(base, "object-cover")} />;
  if (colorSeed)
    return (
      <span className={cn(base, "font-medium text-white")} style={{ background: seedColor(colorSeed) }} aria-hidden>
        {(name?.trim() || email || "?").charAt(0).toUpperCase()}
      </span>
    );
  return (
    <span className={cn(base, "bg-brand font-medium text-brand-foreground")} aria-hidden>
      {(name?.trim() || email || "?").charAt(0).toUpperCase()}
    </span>
  );
}

export function AvatarSprite({ avatar, className }: { avatar: AvatarDef; className?: string }) {
  // Two pixels of padding around the 12×12 sprite.
  return (
    <svg viewBox="-2 -2 16 16" shapeRendering="crispEdges" className={className} style={{ background: avatar.background }} aria-hidden>
      {spriteRects(avatar).map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={r.fill} />
      ))}
    </svg>
  );
}
