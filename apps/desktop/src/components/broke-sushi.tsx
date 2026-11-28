// Shown on the "out of credits" card in a chat: Sushi (or whichever mascot is
// picked in Settings) stares down at its
// wallet, gives it a shake, the flap drops open on an empty inside, three
// flies buzz out and away, and a sweat drop rolls down its head. Then the flap
// closes and it checks again. Pixel art on Sushi's own grid; the motion is the
// `broke-*` keyframes in index.css, and with reduced motion it rests with the
// wallet open and the flies just out.

import { characterFor, Pixels, PixelRows } from "@/components/mascot";
import { useMascot } from "@/lib/mascot";
import { cn } from "@/lib/utils";

// The character's spot: Sushi's own size (16×11), standing on the line at y = 22.
const SPOT = { x: 2, w: 16, h: 11, ground: 22 };

const LEATHER = {
  U: "#55565c", // black leather's highlight (keeps it visible on a dark card)
  u: "#2a2a2e", // black leather
  w: "#141416", // leather shade
  t: "#6b6b72", // stitching
  c: "#000000", // the empty inside
  y: "#f6c945", // clasp
  q: "#8fd0ff", // sweat drop
  f: "#d6dde6", // fly wings
  F: "#2b2b2b", // fly body
};

// The wallet held out beside Sushi (clear of its face), its opening dark and empty.
const WALLET = [
  "UccccccU",
  "uUUUUUUu",
  "uututtuu",
  "wwwwwwww",
];
// The flap shut over the opening, with its clasp.
const FLAP_SHUT = ["UUUUUUUU", "wwwyywww"];
// The flap fallen open, hanging under the wallet.
const FLAP_OPEN = ["wwwyywww", ".uuuuuu."];

const FLY_WINGS = ["f.f"];
const FLY_BODY = [".F."];
const DROP = [".q", "qq", "qq"];

function Fly({ id, x, y }: { id: string; x: number; y: number }) {
  return (
    <g data-broke={id}>
      <g transform={`translate(${x} ${y})`}>
        <g data-broke="wings">
          <PixelRows rows={FLY_WINGS} colors={LEATHER} />
        </g>
        <PixelRows rows={FLY_BODY} colors={LEATHER} y={1} />
      </g>
    </g>
  );
}

export function BrokeSushi({ size = 64, className }: { size?: number; className?: string }) {
  // Whichever mascot is picked in Settings → Sushi, fitted into Sushi's spot (avatars are
  // drawn at double resolution, so most come out at half scale).
  const c = characterFor(useMascot());
  const scale = Math.min(SPOT.w / c.width, SPOT.h / c.height, 1);
  const left = SPOT.x + (SPOT.w - c.width * scale) / 2;
  const top = SPOT.ground - c.height * scale;
  return (
    <svg
      viewBox="0 0 32 24"
      width={size}
      height={(size * 24) / 32}
      shapeRendering="crispEdges"
      aria-hidden
      className={cn("sushi-broke shrink-0 overflow-hidden", className)}
    >
      {/* CSS transforms replace the attribute, so placement goes on an inner group. */}
      <g data-broke="sushi">
        <g transform={`translate(${left} ${top}) scale(${scale})`}>
          <Pixels runs={c.body} />
          {/* Eyes down and to the side, on the wallet. */}
          {c.eyes.map((e) => (
            <rect key={`${e.x},${e.y}`} x={e.x + 1} y={e.y + 1} width={2} height={2} fill={c.eyeColor} />
          ))}
          <Pixels runs={c.legs[0]} />
        </g>
      </g>
      <g data-broke="drop">
        <g transform={`translate(${Math.max(0, Math.round(left) - 1)} ${Math.round(top)})`}>
          <PixelRows rows={DROP} colors={LEATHER} />
        </g>
      </g>
      <Fly id="fly-a" x={20} y={15} />
      <Fly id="fly-b" x={23} y={15} />
      <Fly id="fly-c" x={21} y={15} />
      <g data-broke="wallet">
        <g transform="translate(19 17)">
          <PixelRows rows={WALLET} colors={LEATHER} />
        </g>
        <g data-broke="flap-open">
          <g transform="translate(19 21)">
            <PixelRows rows={FLAP_OPEN} colors={LEATHER} />
          </g>
        </g>
        <g data-broke="flap-shut">
          <g transform="translate(19 17)">
            <PixelRows rows={FLAP_SHUT} colors={LEATHER} />
          </g>
        </g>
      </g>
    </svg>
  );
}
