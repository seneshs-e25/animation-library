"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type StarBorderButtonProps = Omit<React.ComponentProps<"a">, "color"> & {
  /** Button background. */
  color?: string;
  /** Label colour. */
  textColor?: string;
  /** The resting border the star travels on. */
  borderColor?: string;
  /** Colour of the star and its glow. */
  starColor?: string;
  /** Colour the tail fades into. */
  trailColor?: string;
  /**
   * On hover and keyboard focus: "lap" sends the star once around, fast;
   * "brighten" makes the light stronger; "reveal" hides the star until then.
   */
  hover?: "lap" | "brighten" | "reveal" | "none";
  /** Time for one trip around the border, in milliseconds. */
  orbit?: number;
  /** Length of the fast lap on hover, in milliseconds. */
  lap?: number;
  direction?: "clockwise" | "counterclockwise";
  /** Stars, evenly spaced. */
  stars?: number;
  /** Length of the tail, as a share of the border (0-0.6). It stretches when the star speeds up. */
  trail?: number;
  /** Border thickness, in px. */
  thickness?: number;
  /** Corner radius, in px. Anything past half the height gives a pill. */
  radius?: number;
  /** Strength and size of the glow, 0-1. */
  glow?: number;
  /** Add a twinkling glint to the star and let it shed fine dust. */
  sparkle?: boolean;
  /** Send light around the border from where the button is pressed. */
  pressPulse?: boolean;
  /** Scale while pressed; 1 turns press feedback off. */
  pressScale?: number;
  /** Press dip duration in milliseconds, both ways. */
  pressDuration?: number;
  /** Press dip easing (any CSS timing function). */
  pressEase?: string;
};

type Rgb = [number, number, number];
type Speck = { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number };

/** Room around the button for the glow, in px. */
const BLEED = 48;
/** Length of the light sent out by a press, in seconds. */
const PULSE = 0.65;

/**
 * Star border: a point of light travels around the edge of the button with a
 * tail behind it and a soft glow that spills onto the surface and the page.
 * Modelled on the behaviour of React Bits' Star Border; the code is our own.
 *
 * How it works:
 * - The outline is an SVG path that is never shown. The browser measures it,
 *   and one point per pixel is kept in a list. Moving along that list gives an
 *   even pace on any shape, corners included.
 * - A canvas behind the label, a little larger than the button, draws the tail
 *   as short strokes along the list, and the glow as a radial gradient.
 * - Hovering adds one eased lap to the normal movement, so the star speeds up
 *   and slows down without jumping. Its tail grows with its speed.
 * - Drawing stops while the button is off screen, or while the star is hidden.
 *
 * It renders a link when it has an `href`, and a button when it doesn't.
 *
 * Reduced motion: the star stays in one place, and hover brightens it.
 */
export function StarBorderButton({
  color = "#18181B",
  textColor = "#FAFAFA",
  borderColor = "#36363B",
  starColor = "#FFFFFF",
  trailColor = "#FFFFFF",
  hover = "lap",
  orbit = 4000,
  lap = 900,
  direction = "clockwise",
  stars = 1,
  trail = 0.3,
  thickness = 1,
  radius = 12,
  glow = 0.6,
  sparkle = false,
  pressPulse = true,
  pressScale = 0.97,
  pressDuration = 160,
  pressEase = "cubic-bezier(0.23, 1, 0.32, 1)",
  className,
  style,
  children,
  ...props
}: StarBorderButtonProps) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  // Where the star is, as a share of the border. Kept when a prop changes.
  const place = React.useRef(0.02);
  // Typed as a link either way, so the props stay simple.
  const Tag = (props.href === undefined ? "button" : "a") as "a";

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const button = canvas?.parentElement;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !button || !ctx) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const way = direction === "clockwise" ? 1 : -1;
    const count = Math.max(1, Math.round(stars));
    const plate = readColor(canvas, color);
    // On a dark button light glows and turns white at its centre; on a pale one it's more like ink.
    const dark = plate[0] * 0.3 + plate[1] * 0.59 + plate[2] * 0.11 < 140;
    const star = readColor(canvas, starColor);
    const tail = readColor(canvas, trailColor);
    const white: Rgb = [255, 255, 255];

    let width = 0;
    let height = 0;
    let density = 1;
    let points: { x: number; y: number }[] = [];

    const measure = () => {
      width = button.offsetWidth;
      height = button.offsetHeight;
      density = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round((width + BLEED * 2) * density);
      canvas.height = Math.round((height + BLEED * 2) * density);
      // The middle of the border, clockwise from the top-left corner.
      const o = thickness / 2;
      const w = Math.max(1, width - thickness);
      const h = Math.max(1, height - thickness);
      const r = Math.max(0.01, Math.min(radius - o, w / 2, h / 2));
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      const arc = `a${r} ${r} 0 0 1`;
      path.setAttribute("d", `M${o + r} ${o}h${w - 2 * r}${arc} ${r} ${r}v${h - 2 * r}${arc} ${-r} ${r}h${2 * r - w}${arc} ${-r} ${-r}v${2 * r - h}${arc} ${r} ${-r}z`);
      const length = path.getTotalLength();
      const n = Math.max(8, Math.round(length));
      points = Array.from({ length: n }, (_, i) => {
        const p = path.getPointAtLength((i / n) * length);
        return { x: p.x, y: p.y };
      });
    };

    /** The point this far along, between two neighbours. */
    const at = (distance: number) => {
      const n = points.length;
      const d = ((distance % n) + n) % n;
      const a = points[Math.floor(d) % n];
      const b = points[(Math.floor(d) + 1) % n];
      const t = d % 1;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    };

    /** How far along the border the closest point to the pointer is. */
    const closest = (e: MouseEvent) => {
      const box = button.getBoundingClientRect();
      const x = ((e.clientX - box.left) / box.width) * width;
      const y = ((e.clientY - box.top) / box.height) * height;
      let best = 0;
      let least = Infinity;
      points.forEach((p, i) => {
        const d = (p.x - x) ** 2 + (p.y - y) ** 2;
        if (d < least) [least, best] = [d, i];
      });
      return best;
    };

    // --- Drawing -------------------------------------------------------------
    const drawTail = (head: number, length: number, behind: number, power: number, shine: number) => {
      if (length < 1 || power <= 0) return;
      const steps = Math.min(90, Math.ceil(length / 2));
      let from = at(head - behind * length);
      for (let i = 1; i <= steps; i++) {
        const u = i / steps; // 0 at the end of the tail, 1 at the star
        const to = at(head - behind * length * (1 - u));
        const tone = mix(mix(tail, star, u), white, dark ? u ** 6 * 0.6 : 0);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.lineWidth = thickness + 1 + 6 * shine;
        ctx.strokeStyle = rgba(tone, u * u * power * shine * (dark ? 0.18 : 0.1));
        ctx.stroke();
        ctx.lineWidth = thickness;
        ctx.strokeStyle = rgba(tone, u * u * power);
        ctx.stroke();
        from = to;
      }
    };

    const drawGlow = ({ x, y }: { x: number; y: number }, power: number, shine: number) => {
      const reach = Math.min(BLEED, (12 + 36 * shine) * (dark ? 1 : 0.6));
      const bloom = ctx.createRadialGradient(x, y, 0, x, y, reach);
      const a = (dark ? 0.42 : 0.1) * shine * power;
      [1, 0.38, 0.1, 0].forEach((k, i) => bloom.addColorStop([0, 0.2, 0.5, 1][i], rgba(star, a * k)));
      ctx.fillStyle = bloom;
      ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
    };

    /** A small four-pointed star. */
    const drawGlint = ({ x, y }: { x: number; y: number }, size: number, power: number) => {
      const waist = size * 0.13;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const r = i % 2 ? waist : size;
        ctx.lineTo(x + Math.cos((i * Math.PI) / 4) * r, y + Math.sin((i * Math.PI) / 4) * r);
      }
      ctx.closePath();
      ctx.fillStyle = rgba(dark ? mix(star, white, 0.7) : star, power);
      ctx.fill();
    };

    // --- Movement ------------------------------------------------------------
    let shown = hover === "reveal" ? 0 : 1;
    let bright = 0;
    let flash = 0;
    let pace = still ? 0 : 1; // speed, as a multiple of the normal orbit
    let lapped = 1; // progress of the hover lap, 1 when there is none
    let emit = 0;
    let hovered = false;
    let focused = false;
    let visible = false;
    let frame = 0;
    let last = 0;
    let pulses: { from: number; age: number }[] = [];
    let dust: Speck[] = [];
    const inOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      const n = points.length;
      const active = hovered || focused;
      const toward = (value: number, goal: number, up: number, down: number) =>
        value + (goal - value) * (1 - Math.exp(-dt / (goal > value ? up : down)));

      const show = hover === "reveal" && !active ? 0 : 1;
      const lift = active && (hover === "brighten" || (still && hover === "lap")) ? 1 : 0;
      shown = toward(shown, show, 0.16, 0.4);
      bright = toward(bright, lift, 0.18, 0.4);
      flash = toward(flash, 0, 1, 0.22);

      let step = still ? 0 : (dt * 1000) / orbit;
      if (lapped < 1) {
        const before = inOut(lapped);
        lapped = Math.min(1, lapped + (dt * 1000) / Math.max(1, lap));
        step += inOut(lapped) - before;
      }
      place.current = (place.current + way * step + 1) % 1;
      pace = still ? 0 : step / ((dt * 1000) / orbit);

      const shine = Math.min(1.3, glow + 0.4 * bright);
      const power = Math.min(1, shown * (1 + 0.4 * bright + 0.6 * flash));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(density, 0, 0, density, BLEED * density, BLEED * density);

      // The whole border lights up a little on press and while brightened.
      const ring = flash * (dark ? 0.32 : 0.18) + bright * shown * (dark ? 0.12 : 0.07);
      if (ring > 0.005) {
        ctx.beginPath();
        points.forEach((p) => ctx.lineTo(p.x, p.y));
        ctx.closePath();
        ctx.lineWidth = thickness + 2 * glow;
        ctx.strokeStyle = rgba(star, ring);
        ctx.stroke();
      }

      const length = Math.min(n * trail * pace, (n / count) * 0.92, n * 0.6);
      for (let i = 0; i < count; i++) {
        const head = (place.current + i / count) * n;
        if (still) [1, -1].forEach((side) => drawTail(head, 14 + 16 * glow, side, power, shine));
        else drawTail(head, length, way, power, shine);
        const p = at(head);
        drawGlow(p, power, shine);
        if (sparkle) {
          const t = now / 1000;
          const twinkle = still ? 1 : 0.8 + 0.2 * Math.sin(t * 6.1 + i * 2.3) * Math.sin(t * 2.7 + i);
          drawGlint(p, (4 + 5 * glow + thickness * 1.5) * twinkle, power);
          emit += still ? 0 : dt * shown * (2 + 6 * Math.min(2, pace));
          if (emit > 1 && dust.length < 48) {
            emit = 0;
            const angle = Math.random() * Math.PI * 2;
            const push = 4 + Math.random() * 9;
            dust.push({ ...p, vx: Math.cos(angle) * push, vy: Math.sin(angle) * push, age: 0, life: 0.35 + Math.random() * 0.5, size: 0.5 + Math.random() * 0.6 });
          }
        }
      }

      // A press sends light both ways, meeting on the far side.
      pulses = pulses.filter((p) => (p.age += dt) < PULSE);
      for (const { from, age } of pulses) {
        const travel = (n / 2) * (1 - (1 - Math.min(1, age / 0.5)) ** 2);
        const fade = (1 - age / PULSE) ** 2;
        for (const side of [1, -1]) {
          drawTail(from + side * travel, Math.min(travel, n * 0.16), side, fade, shine);
          drawGlow(at(from + side * travel), fade * 0.8, shine);
        }
      }

      dust = dust.filter((d) => (d.age += dt) < d.life);
      for (const d of dust) {
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.size, 0, Math.PI * 2);
        ctx.fillStyle = rgba(dark ? mix(tail, white, 0.6) : star, (1 - d.age / d.life) * shown * (dark ? 0.8 : 0.4));
        ctx.fill();
      }

      const settling = Math.abs(show - shown) > 0.002 || Math.abs(lift - bright) > 0.002 || flash > 0.01 || pulses.length || dust.length;
      const travelling = !still && (show || shown > 0.002);
      frame = visible && (settling || travelling) ? requestAnimationFrame(tick) : 0;
    };
    const wake = () => {
      if (frame || !visible) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };

    const engage = () => {
      if (hover === "lap" && lapped === 1 && !still) lapped = 0;
      wake();
    };
    const pulse = (from: number) => {
      if (!pressPulse) return;
      flash = 1;
      if (!still) pulses = [...pulses.slice(-3), { from, age: 0 }];
      wake();
    };

    measure();
    const size = new ResizeObserver(() => {
      measure();
      wake();
    });
    size.observe(button);
    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      wake();
    });
    seen.observe(button);

    const off = new AbortController();
    const { signal } = off;
    button.addEventListener(
      "pointerenter",
      (e) => {
        if (e.pointerType === "touch") return;
        hovered = true;
        // A hidden star appears where the pointer came in.
        if (hover === "reveal" && shown < 0.15) place.current = closest(e) / points.length;
        engage();
      },
      { signal }
    );
    button.addEventListener("pointerleave", () => ((hovered = false), wake()), { signal });
    button.addEventListener("focus", () => button.matches(":focus-visible") && ((focused = true), engage()), { signal });
    button.addEventListener("blur", () => ((focused = false), wake()), { signal });
    button.addEventListener("pointerdown", (e) => e.button === 0 && pulse(closest(e)), { signal });
    // Enter and Space have no position, so the light starts at the star.
    button.addEventListener("click", (e) => e.detail === 0 && pulse(place.current * points.length), { signal });

    return () => {
      visible = false;
      cancelAnimationFrame(frame);
      size.disconnect();
      seen.disconnect();
      off.abort();
    };
  }, [color, starColor, trailColor, hover, orbit, lap, direction, stars, trail, thickness, radius, glow, sparkle, pressPulse]);

  return (
    <Tag
      type={props.href === undefined ? "button" : undefined}
      className={cn(
        "relative isolate inline-flex w-fit max-w-full cursor-pointer items-center justify-center gap-2 px-6 py-4",
        "text-center text-base leading-none font-medium text-(--sb-text) no-underline",
        "rounded-(--sb-radius) bg-(--sb-color) shadow-[inset_0_0_0_var(--sb-line)_var(--sb-border)]",
        "[transition:scale_var(--sb-press-t)_var(--sb-press-ease)] active:scale-(--sb-press)",
        "motion-reduce:transition-none motion-reduce:active:scale-100",
        "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--sb-star)",
        className
      )}
      style={
        {
          "--sb-color": color,
          "--sb-text": textColor,
          "--sb-border": borderColor,
          "--sb-star": starColor,
          "--sb-line": `${thickness}px`,
          "--sb-radius": `${radius}px`,
          "--sb-press": pressScale,
          "--sb-press-t": `${pressDuration}ms`,
          "--sb-press-ease": pressEase,
          ...style,
        } as React.CSSProperties
      }
      {...props}
    >
      <canvas
        ref={canvasRef}
        aria-hidden
        className="pointer-events-none absolute -z-10 max-w-none"
        style={{ inset: -BLEED, width: `calc(100% + ${BLEED * 2}px)`, height: `calc(100% + ${BLEED * 2}px)` }}
      />
      {children}
    </Tag>
  );
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rgba = (c: Rgb, a: number) => `rgb(${c.map(Math.round).join(" ")} / ${Math.max(0, Math.min(1, a)).toFixed(3)})`;

/** Any CSS colour, variables included, as RGB: the browser resolves it, then one painted pixel is read back. */
function readColor(canvas: HTMLCanvasElement, value: string): Rgb {
  canvas.style.color = value;
  const resolved = getComputedStyle(canvas).color;
  canvas.style.color = "";
  const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!pixel) return [255, 255, 255];
  pixel.fillStyle = resolved;
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}
