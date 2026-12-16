"use client";

import * as React from "react";
import { CircleDot, Download, Shuffle, Type, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  GrainGradient,
  GrainGradientEngine,
  grainGradientCss,
  type GrainGradientProps,
} from "@/registry/shaders/backgrounds/grain-gradient";
import { formatPoints, parsePoints, type ControlValues } from "@/registry/types";

/**
 * The gradient generator: the Grain gradient preview with tools to compose one.
 * Drag the colours on the canvas, start from a preset or shuffle, then
 * download an image or copy the prompt. It's part of the library site only;
 * what ships to a project is `GrainGradient`.
 */

type SetValue = (name: string, value: string | number | boolean) => void;

const COLOR_NAMES = ["color1", "color2", "color3", "color4", "color5", "color6"];

/** Everything that defines a look. Motion and quality settings stay as they are. */
const LOOK_NAMES = [
  "count", "colorBase", ...COLOR_NAMES, "points", "size", "stretch", "angle", "warp", "warpScale", "seed", "grain", "grainSize",
];

/** Control values as component props: the points are stored as a string. */
function toProps(values: ControlValues): GrainGradientProps {
  return { ...values, points: parsePoints(values.points as string) } as GrainGradientProps;
}

type Look = {
  name: string;
  base: string;
  /** Colour, x and y of each spot. */
  spots: [string, number, number][];
  size: number;
  stretch: number;
  angle: number;
  warp: number;
  seed: number;
  warpScale?: number;
  grain?: number;
};

const presets: Look[] = [
  {
    name: "Sunrise", base: "#050304", size: 0.3, stretch: 1.6, angle: -20, warp: 0.5, seed: 8,
    spots: [["#3B3FE0", 0.02, 0.02], ["#E8475A", 0.08, 0.34], ["#F0705C", 0.5, 0.04], ["#FFC970", 0.98, 0.08]],
  },
  {
    name: "Ember", base: "#030101", size: 0.34, stretch: 1.9, angle: 14, warp: 0.5, seed: 21,
    spots: [["#F29BF5", 0.85, 0], ["#F3A0E8", 0.2, 0], ["#F5333F", 0.15, 0.26], ["#FF5A66", 0.8, 0.22]],
  },
  {
    name: "Ultraviolet", base: "#02020A", size: 0.36, stretch: 1.5, angle: -12, warp: 0.55, seed: 33,
    spots: [["#E08BFA", 0.22, 0.02], ["#7B6BFF", 0.02, 0.2], ["#2440F5", 0.75, 0.08], ["#1A2BD0", 0.95, 0.32]],
  },
  {
    name: "Lagoon", base: "#031014", size: 0.38, stretch: 1.8, angle: 24, warp: 0.6, seed: 47,
    spots: [["#B9F5D0", 0.95, 0.95], ["#2CC9B5", 0.65, 0.9], ["#1478C8", 0.25, 0.95], ["#0B3C8C", 0.98, 0.5]],
  },
  {
    name: "Peach", base: "#FFF6EF", size: 0.4, stretch: 1.4, angle: -18, warp: 0.6, seed: 12, grain: 0.7,
    spots: [["#FFB48A", 0.1, 0.1], ["#FF8FA8", 0.45, 0.02], ["#C9B5FF", 0.95, 0.2], ["#FFE0A3", 0.02, 0.6]],
  },
  {
    name: "Mist", base: "#F4F7FB", size: 0.42, stretch: 1.7, angle: 16, warp: 0.5, seed: 59, grain: 0.6,
    spots: [["#6FA8FF", 0.9, 0.95], ["#9ADCF0", 0.4, 1], ["#ABA3FF", 0.98, 0.4]],
  },
  {
    name: "Graphite", base: "#08090B", size: 0.4, stretch: 2.2, angle: -28, warp: 0.7, seed: 71, grain: 1.2,
    spots: [["#C9CED8", 0.9, 0], ["#5F6775", 0.6, 0.2], ["#2A2F3A", 0.2, 0.1]],
  },
];

/** A look as control values. Colours past the ones it uses are left alone. */
function lookValues(look: Look, current: ControlValues): ControlValues {
  const points = parsePoints(current.points as string);
  look.spots.forEach(([, x, y], i) => (points[i] = [x, y]));
  return {
    ...Object.fromEntries(look.spots.map(([color], i) => [COLOR_NAMES[i], color])),
    count: look.spots.length,
    colorBase: look.base,
    points: formatPoints(points),
    size: look.size,
    stretch: look.stretch,
    angle: look.angle,
    warp: look.warp,
    warpScale: look.warpScale ?? 1,
    seed: look.seed,
    grain: look.grain ?? 1,
    grainSize: 1,
  };
}

const between = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
const round = (n: number, step: number) => Number((Math.round(n / step) * step).toFixed(3));

function hslToHex(h: number, s: number, l: number) {
  const hue = ((h % 360) + 360) % 360;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`.toUpperCase();
}

/** Rough brightness of a hex colour, 0-1. */
function luminance(hex: string) {
  const v = parseInt(hex.replace("#", "").slice(0, 6), 16) || 0;
  return (0.3 * (v >> 16) + 0.59 * ((v >> 8) & 255) + 0.11 * (v & 255)) / 255;
}

/** Hue steps that look good melted together: neighbours, plus one accent further round. */
const SCHEMES = [
  [0, 28, 55, -35],
  [0, -30, -70, 40],
  [0, 25, 170, 195],
  [0, 40, 80, 110],
  [0, -25, 130, 20],
];

/**
 * A random look that stays usable as a background: related hues, gathered
 * along one edge, leaving the rest to the base so text has somewhere to sit.
 */
function randomLook(): Look {
  const dark = Math.random() < 0.72;
  const hue = between(0, 360);
  const scheme = pick(SCHEMES);
  const count = pick([3, 4, 4, 5]);
  const edge = pick(["top", "bottom", "left", "right"] as const);
  const spots = Array.from({ length: count }, (_, i): Look["spots"][number] => {
    const along = (i + between(0.2, 0.8)) / count;
    const away = between(0, 0.36);
    const [x, y] =
      edge === "top" ? [along, away] : edge === "bottom" ? [along, 1 - away] : edge === "left" ? [away, along] : [1 - away, along];
    const color = hslToHex(
      hue + scheme[i % scheme.length] + between(-8, 8),
      between(0.75, 0.98),
      dark ? between(0.5, 0.74) : between(0.7, 0.84)
    );
    return [color, round(x, 0.01), round(y, 0.01)];
  });
  return {
    name: "Shuffle",
    base: dark ? hslToHex(hue, between(0.2, 0.6), between(0.01, 0.05)) : hslToHex(hue, between(0.3, 0.8), between(0.95, 0.98)),
    spots,
    size: round(between(0.3, 0.44), 0.01),
    stretch: round(between(1, 2.4), 0.1),
    angle: Math.round(between(-40, 40)),
    warp: round(between(0.3, 0.9), 0.05),
    warpScale: round(between(0.7, 1.4), 0.1),
    seed: Math.round(between(0, 100)),
    grain: dark ? 1 : 0.7,
  };
}

const sizes = [
  { id: "desktop", label: "Desktop, 2560 × 1440", width: 2560, height: 1440 },
  { id: "4k", label: "4K, 3840 × 2160", width: 3840, height: 2160 },
  { id: "card", label: "Card, 1200 × 1400", width: 1200, height: 1400 },
  { id: "square", label: "Square, 2000 × 2000", width: 2000, height: 2000 },
  { id: "phone", label: "Phone, 1290 × 2796", width: 1290, height: 2796 },
  { id: "social", label: "Social, 1200 × 630", width: 1200, height: 630 },
];

/**
 * Renders one frame at an exact size and returns it as a PNG. `grainRatio`
 * keeps the grain as coarse, next to the picture, as it looks on screen.
 */
async function renderPng(props: GrainGradientProps, width: number, height: number, time: number, grainRatio: number) {
  const canvas = document.createElement("canvas");
  const engine = new GrainGradientEngine(canvas, { ...props, onFrame: undefined });
  try {
    engine.setSize(width, height, grainRatio);
    engine.renderFrame(time);
    // Same task as the draw: the browser may clear a WebGL canvas after it.
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No image data"))), "image/png")
    );
  } finally {
    engine.dispose();
    canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

export function GradientGenerator({ values, setValue }: { values: ControlValues; setValue?: SetValue }) {
  const stage = React.useRef<HTMLElement>(null);
  const time = React.useRef(0);
  const [showPoints, setShowPoints] = React.useState(true);
  const [showText, setShowText] = React.useState(false);
  const [history, setHistory] = React.useState<ControlValues[]>([]);
  const [size, setSize] = React.useState(sizes[0].id);
  const [saving, setSaving] = React.useState(false);
  const props = toProps(values);
  const count = values.count as number;

  const write = (next: ControlValues) => Object.entries(next).forEach(([name, value]) => setValue?.(name, value));

  function apply(look: Look) {
    const before = Object.fromEntries(LOOK_NAMES.map((name) => [name, values[name]]));
    setHistory((list) => [...list.slice(-19), before]);
    write(lookValues(look, values));
  }

  function undo() {
    const last = history.at(-1);
    if (!last) return;
    write(last);
    setHistory((list) => list.slice(0, -1));
  }

  async function download() {
    const { width, height } = sizes.find((s) => s.id === size)!;
    const box = stage.current!.getBoundingClientRect();
    setSaving(true);
    try {
      const blob = await renderPng(props, width, height, time.current, Math.sqrt((width * height) / (box.width * box.height)));
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `gradient-${width}x${height}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success(`Saved ${link.download}`);
    } catch {
      toast.error("Couldn't create the image. This needs a browser with WebGL2.");
    } finally {
      setSaving(false);
    }
  }

  // Light bases get dark sample text and the other way round.
  const lightBase = luminance(String(values.colorBase)) > 0.5;

  return (
    <div className="flex min-w-0 flex-col self-stretch">
      <section ref={stage} className="relative isolate flex h-[560px] min-w-0 items-center overflow-hidden px-6 md:px-16">
        <GrainGradient
          {...props}
          className="absolute inset-0 -z-10"
          onFrame={(t) => {
            time.current = t;
          }}
        />
        {showText && (
          <div className={cn("max-w-[560px]", lightBase ? "text-neutral-950" : "text-white")}>
            <h2 className="text-4xl leading-[1.1] font-medium tracking-tight md:text-6xl">Text on your gradient</h2>
            <p className="mt-4 text-lg opacity-80">Check that a headline and a paragraph stay readable where they&apos;ll sit.</p>
          </div>
        )}
        {setValue && showPoints && (
          <ColorPoints
            points={parsePoints(values.points as string)}
            colors={COLOR_NAMES.slice(0, count).map((name) => values[name] as string)}
            onMove={(points) => setValue("points", formatPoints(points))}
            onColor={(i, color) => setValue(COLOR_NAMES[i], color)}
          />
        )}
      </section>

      {/* On desktop the Customize panel covers the right 300px, so the tools stay clear of it. */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t bg-card p-4 md:pr-[316px]">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Presets">
          {presets.map((look) => (
            <button
              key={look.name}
              type="button"
              title={look.name}
              aria-label={`${look.name} preset`}
              onClick={() => apply(look)}
              className="size-9 rounded-lg ring-1 ring-white/15 transition-[scale,box-shadow] duration-150 ease-out outline-none hover:ring-white/50 focus-visible:ring-2 focus-visible:ring-white active:scale-95"
              style={{ background: grainGradientCss(toProps({ ...values, ...lookValues(look, values) })) }}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => apply(randomLook())}>
            <Shuffle /> Shuffle
          </Button>
          <Button variant="outline" size="icon-sm" aria-label="Undo preset or shuffle" title="Undo" disabled={!history.length} onClick={undo}>
            <Undo2 />
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-pressed={showPoints}
            className={cn(showPoints && "bg-white/10")}
            onClick={() => setShowPoints((v) => !v)}
          >
            <CircleDot /> Points
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-pressed={showText}
            className={cn(showText && "bg-white/10")}
            onClick={() => setShowText((v) => !v)}
          >
            <Type /> Sample text
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={size} onValueChange={setSize}>
            <SelectTrigger size="sm" aria-label="Image size">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sizes.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" disabled={saving} onClick={download}>
            <Download /> Download PNG
          </Button>
        </div>
      </div>
    </div>
  );
}

type Point = [number, number];

/** One handle per colour: drag or use the arrow keys to move it, click or press Enter to recolour it. */
function ColorPoints({
  points,
  colors,
  onMove,
  onColor,
}: {
  points: Point[];
  colors: string[];
  onMove: (points: Point[]) => void;
  onColor: (index: number, color: string) => void;
}) {
  const drag = React.useRef<{ index: number; x: number; y: number; moved: boolean } | null>(null);
  const clamp = (n: number) => Math.min(Math.max(n, 0), 1);
  const move = (index: number, x: number, y: number) =>
    onMove(points.map((p, i) => (i === index ? [clamp(x), clamp(y)] : p)));

  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      {colors.map((color, i) => {
        const [x, y] = points[i] ?? [0.5, 0.5];
        return (
          <div
            key={i}
            className="absolute -translate-x-1/2 -translate-y-1/2"
            // Kept fully inside the frame at the edges, so a corner colour can still be grabbed.
            style={{ left: `clamp(20px, ${x * 100}%, calc(100% - 20px))`, top: `clamp(20px, ${y * 100}%, calc(100% - 20px))` }}
          >
            <input
              type="color"
              tabIndex={-1}
              aria-hidden
              value={color}
              onChange={(e) => onColor(i, e.target.value)}
              className="absolute inset-0 size-full opacity-0"
            />
            <button
              type="button"
              aria-label={`Colour ${i + 1}, ${color}, at ${Math.round(x * 100)}% across and ${Math.round(y * 100)}% down. Arrow keys move it, Enter changes the colour.`}
              className="group/point pointer-events-auto relative grid size-10 cursor-grab touch-none place-items-center rounded-full outline-none active:cursor-grabbing"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { index: i, x: e.clientX, y: e.clientY, moved: false };
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (d?.index !== i) return;
                // A few px of slack, so a click that wobbles is still a click.
                if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
                d.moved = true;
                const box = e.currentTarget.parentElement!.parentElement!.getBoundingClientRect();
                move(i, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
              }}
              onPointerCancel={() => {
                drag.current = null;
              }}
              onClick={(e) => {
                const moved = drag.current?.moved;
                drag.current = null;
                if (!moved) (e.currentTarget.previousElementSibling as HTMLInputElement).click();
              }}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 0.1 : 0.01;
                const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
                if (!d) return;
                e.preventDefault();
                move(i, x + d[0], y + d[1]);
              }}
            >
              <span
                className="block size-6 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.4),0_2px_8px_rgba(0,0,0,0.45)] transition-[scale] duration-150 ease-out group-hover/point:scale-115 group-focus-visible/point:scale-115 group-focus-visible/point:ring-3 group-focus-visible/point:ring-blue-500"
                style={{ background: color }}
              />
            </button>
          </div>
        );
      })}
    </div>
  );
}
