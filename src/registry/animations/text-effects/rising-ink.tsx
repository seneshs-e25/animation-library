"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type RisingInkProps = Omit<React.ComponentProps<"span">, "children"> & {
  /** The words, as a plain string. */
  children: string;
  /** Colour of the sides next to the raised letter. */
  near?: string;
  /** Colour of the sides where they meet the page. */
  far?: string;
  /** Smooth solid sides, or a stack of separate outlined plates. */
  extrusion?: "solid" | "stack";
  /** Most plates under a letter with `extrusion="stack"`, 1-16. */
  plates?: number;
  /** How high the letter under the pointer rises, relative to the font size. */
  lift?: number;
  /** Size of the area that rises, relative to the font size. */
  radius?: number;
  /** "pointer" looks down from above the pointer, so the visible sides change as it moves. "fixed" points every side at `angle`. */
  view?: "pointer" | "fixed";
  /** Strength of the perspective. Higher makes longer sides. */
  perspective?: number;
  /** Direction of the sides in the fixed view, in degrees. 0 is right, 90 is down. */
  angle?: number;
  /** Speed of the springs. 2 is twice as stiff. */
  stiffness?: number;
  /** Damping of the springs. 1 settles without a bounce, lower overshoots. */
  damping?: number;
  /** Strength of the jump a click gives the letters around it. 0 turns it off. */
  pop?: number;
  /** Soft shadow on the page under raised letters, 0-1. Shows on light backgrounds. */
  shadow?: number;
  /** Sweep a lift through the text once, the first time it's on screen. */
  intro?: boolean;
  /**
   * Where the pointer is tracked: "parent" (the element around the text),
   * "self" (only over the text), or a CSS selector for an ancestor, such as
   * "section".
   */
  area?: string;
  /** Keep the letters flat. */
  paused?: boolean;
};

/**
 * Rising ink: letters near the pointer lift off the page in 3D, with solid
 * coloured sides reaching back down to it. Modelled on the look of React Bits
 * Pro's Rising Ink; the code is our own.
 *
 * How it works:
 * - The letters stay real text and are moved with `transform`. Their sides are
 *   drawn on one canvas behind them, as many thin slices from the page up.
 * - Each letter's height is a spring. Where a raised letter appears follows
 *   from its height and the viewpoint, like looking down on a model.
 * - Frames are drawn only while something moves. Screen readers get the plain
 *   string.
 *
 * Touch gets the intro and the jump on tap. With reduced motion, `paused` or
 * no JavaScript, it's plain flat text.
 */
export function RisingInk({
  children,
  near = "#B19EEF",
  far = "#3A1DB8",
  extrusion = "solid",
  plates = 7,
  lift = 0.5,
  radius = 1.4,
  view = "pointer",
  perspective = 1.3,
  angle = 35,
  stiffness = 1,
  damping = 0.5,
  pop = 1,
  shadow = 0.6,
  intro = true,
  area = "parent",
  paused = false,
  className,
  ...props
}: RisingInkProps) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  // Read through a ref, so tuning a value never restarts the springs.
  const settings = { near, far, extrusion, plates, lift, radius, view, perspective, angle, stiffness, damping, pop, shadow };
  const latest = React.useRef<Settings>(settings);
  React.useLayoutEffect(() => {
    latest.current = settings;
  });

  React.useEffect(() => {
    const root = ref.current;
    const canvas = canvasRef.current;
    if (!root || !canvas || paused) return;
    const field =
      area === "self" ? root : area === "parent" ? root.parentElement ?? root : root.closest<HTMLElement>(area) ?? root.parentElement ?? root;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let stop: (() => void) | undefined;
    const sync = () => {
      stop?.();
      stop = still.matches ? undefined : raise(root, canvas, field, latest, intro);
    };
    sync();
    still.addEventListener("change", sync);
    return () => {
      still.removeEventListener("change", sync);
      stop?.();
    };
  }, [children, area, intro, paused]);

  return (
    <span ref={ref} className={cn("relative z-0 inline-block max-w-full", className)} {...props}>
      <span className="sr-only select-none">{children}</span>
      <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute -z-10 max-w-none" />
      <span aria-hidden="true">
        {children.split(/(\s+)/).map((word, w) =>
          !word || /^\s+$/.test(word) ? (
            word
          ) : (
            <span key={w} className="inline-block whitespace-nowrap">
              {splitLetters(word).map((letter, i) => (
                <span key={i} data-ink="" className="inline-block">
                  {letter}
                </span>
              ))}
            </span>
          )
        )}
      </span>
    </span>
  );
}

type Settings = Required<
  Pick<
    RisingInkProps,
    "near" | "far" | "extrusion" | "plates" | "lift" | "radius" | "view" | "perspective" | "angle" | "stiffness" | "damping" | "pop" | "shadow"
  >
>;

type Letter = {
  el: HTMLElement;
  glyph: string;
  /** Left edge, baseline and centre, in px from the root's corner. */
  left: number;
  base: number;
  cx: number;
  cy: number;
  /** Height above the page in em, and its velocity. */
  z: number;
  v: number;
};

const SWEEP_SECONDS = 1.3;
const MAX_SLICES = 48;

/** Runs the springs and draws, until the returned function is called. */
function raise(root: HTMLElement, canvas: HTMLCanvasElement, field: HTMLElement, latest: React.RefObject<Settings>, intro: boolean) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const letters: Letter[] = Array.from(root.querySelectorAll<HTMLElement>("[data-ink]"), (el) => ({
    el, glyph: "", left: 0, base: 0, cx: 0, cy: 0, z: 0, v: 0,
  }));

  let em = 16;
  let bleed = 0;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let font = "";
  let frame = 0;
  let last = 0;
  let pointer: { x: number; y: number } | null = null;
  /** The point it's seen from above. Glides, so the sides never swing round at once. */
  const eye = { x: 0, y: 0 };
  let sweep = intro ? 0 : 1;
  let sweeping = false;

  const measure = () => {
    const cs = getComputedStyle(root);
    em = parseFloat(cs.fontSize) || 16;
    font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    width = root.offsetWidth;
    height = root.offsetHeight;
    bleed = Math.ceil(em * 1.2);
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round((width + bleed * 2) * dpr);
    canvas.height = Math.round((height + bleed * 2) * dpr);
    canvas.style.left = canvas.style.top = `${-bleed}px`;
    canvas.style.width = `${width + bleed * 2}px`;
    canvas.style.height = `${height + bleed * 2}px`;
    ctx.font = font;
    const m = ctx.measureText("x");
    const ascent = m.fontBoundingBoxAscent;
    const descent = m.fontBoundingBoxDescent;
    // From the layout, so the letters' own transforms don't count.
    for (const l of letters) {
      l.glyph = l.el.innerText; // as shown, after any text-transform
      l.left = l.el.offsetLeft;
      l.base = l.el.offsetTop + (l.el.offsetHeight - ascent - descent) / 2 + ascent;
      l.cx = l.left + l.el.offsetWidth / 2;
      l.cy = l.base - em * 0.35;
    }
    wake();
  };

  /** Where a letter's face appears: its offset from its place on the page, and its size. */
  const seen = (l: Letter) => {
    const { view, perspective, angle } = latest.current;
    const z = Math.max(0, l.z);
    if (view === "fixed") {
      const a = (angle * Math.PI) / 180;
      const far = z * em * perspective * 0.55;
      return { dx: -Math.cos(a) * far, dy: -Math.sin(a) * far, size: 1 + z * 0.08 };
    }
    // The nearer a letter comes to the viewpoint, the more it spreads away from it.
    const k = z / Math.max(0.35, 2.8 / Math.max(0.1, perspective) - z);
    let dx = (l.cx - eye.x) * k;
    let dy = (l.cy - eye.y) * k;
    // Stay on the canvas, however extreme the settings.
    const shrink = Math.min(1, em / Math.max(1, Math.hypot(dx, dy)));
    dx *= shrink;
    dy *= shrink;
    return { dx, dy, size: 1 + Math.min(1, k) * 0.2 };
  };

  const draw = () => {
    const { near, far, extrusion, plates, lift, shadow } = latest.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = font;

    const raised = letters.flatMap((l) => {
      const at = seen(l);
      l.el.style.transform = l.z > 0.001 ? `translate(${at.dx.toFixed(2)}px, ${at.dy.toFixed(2)}px) scale(${at.size.toFixed(4)})` : "";
      if (l.z <= 0.001) return [];
      const length = Math.hypot(at.dx, at.dy) + (at.size - 1) * em * 0.5;
      const slices =
        extrusion === "stack"
          ? Math.max(1, Math.round(Math.min(16, plates) * Math.min(1, l.z / Math.max(0.01, lift))))
          : Math.min(MAX_SLICES, Math.ceil(length * 1.25) + 1);
      return [{ l, ...at, slices }];
    });
    if (!raised.length) return;

    /** Puts the pen on a letter, `u` of the way from the page (0) to its face (1). */
    const place = ({ l, dx, dy, size }: (typeof raised)[number], u: number) => {
      const s = (1 + (size - 1) * u) * dpr;
      const x = (l.cx + dx * u + bleed) * dpr;
      const y = (l.cy + dy * u + bleed) * dpr;
      ctx.setTransform(s, 0, 0, s, x - (l.cx - l.left) * s, y + (l.base - l.cy) * s);
    };

    if (shadow > 0) {
      ctx.fillStyle = far;
      ctx.shadowBlur = em * 0.22 * dpr;
      ctx.shadowOffsetY = em * 0.06 * dpr;
      for (const r of raised) {
        ctx.shadowColor = `rgb(0 0 0 / ${(Math.min(1, shadow) * Math.min(1, r.l.z * 2.5)).toFixed(3)})`;
        place(r, 0);
        ctx.fillText(r.l.glyph, 0, 0);
      }
      ctx.shadowColor = "transparent";
    }

    if (extrusion === "stack") {
      ctx.lineWidth = Math.max(0.75, em * 0.014);
      ctx.lineJoin = "round";
      ctx.strokeStyle = near;
      ctx.fillStyle = far;
    }
    // Slice by slice across all letters, so a higher part always covers a lower one.
    const most = Math.max(...raised.map((r) => r.slices));
    for (let i = 0; i < most; i++) {
      if (extrusion === "solid") ctx.fillStyle = `color-mix(in oklab, ${near} ${((i / most) * 100).toFixed(1)}%, ${far})`;
      for (const r of raised) {
        // A short side needs fewer slices, spread evenly over the same range.
        const step = Math.floor(((i + 1) * r.slices) / most);
        if (step === Math.floor((i * r.slices) / most)) continue;
        place(r, (step - 1) / r.slices);
        ctx.fillText(r.l.glyph, 0, 0);
        if (extrusion === "stack") ctx.strokeText(r.l.glyph, 0, 0);
      }
    }
  };

  const tick = (now: number) => {
    // Capped, so a dropped frame or a background tab can't fling the letters.
    const dt = Math.min(0.032, (now - (last || now)) / 1000 || 1 / 60);
    last = now;
    const { lift, radius, stiffness, damping } = latest.current;
    const reach = Math.max(0.1, radius) * em;

    let sweepX = 0;
    if (sweeping) {
      sweep = Math.min(1, sweep + dt / SWEEP_SECONDS);
      if (sweep === 1 || pointer) sweeping = false;
      sweepX = -reach + (width + reach * 2) * sweep;
    }
    // Slightly below the pointer, so the letter right under it shows its side too.
    const goal = pointer ? { x: pointer.x, y: pointer.y + em * 0.45 } : sweeping ? { x: sweepX, y: height / 2 + em * 0.45 } : null;
    if (goal) {
      const flat = letters.every((l) => l.z < 0.01);
      const glide = flat ? 1 : 1 - Math.exp(-dt / 0.06);
      eye.x += (goal.x - eye.x) * glide;
      eye.y += (goal.y - eye.y) * glide;
    }

    const k = 200 * Math.max(0.05, stiffness);
    const c = 2 * Math.max(0.05, damping) * Math.sqrt(k);
    let moving = sweeping || (goal !== null && Math.hypot(goal.x - eye.x, goal.y - eye.y) > 0.1);
    for (const l of letters) {
      const d = pointer ? Math.hypot(l.cx - pointer.x, l.cy - pointer.y) : sweeping ? l.cx - sweepX : Infinity;
      let target = lift * Math.exp(-((d / reach) ** 2));
      if (target < 0.002) target = 0;
      // Small steps keep a stiff spring stable.
      for (let n = 0, h = dt / 4; n < 4; n++) {
        l.v += (k * (target - l.z) - c * l.v) * h;
        l.z += l.v * h;
      }
      if (Math.abs(target - l.z) > 0.0008 || Math.abs(l.v) > 0.005) moving = true;
      else {
        l.z = target;
        l.v = 0;
      }
    }
    draw();
    frame = moving ? requestAnimationFrame(tick) : 0;
    if (!frame) last = 0;
  };
  const wake = () => {
    if (!frame) frame = requestAnimationFrame(tick);
  };

  const place = (e: MouseEvent) => {
    const box = root.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const move = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    pointer = place(e);
    wake();
  };
  const leave = () => {
    pointer = null;
    wake();
  };
  const click = (e: MouseEvent) => {
    const { pop, radius } = latest.current;
    if (pop <= 0 || e.detail === 0) return; // a click from the keyboard has no place
    const at = place(e);
    if (!pointer && letters.every((l) => l.z < 0.01)) Object.assign(eye, { x: at.x, y: at.y + em * 0.45 });
    for (const l of letters) l.v += pop * 7 * Math.exp(-((Math.hypot(l.cx - at.x, l.cy - at.y) / (Math.max(0.1, radius) * em * 1.6)) ** 2));
    wake();
  };

  measure();
  const resize = new ResizeObserver(measure);
  resize.observe(root);
  let live = true;
  document.fonts?.ready.then(() => live && measure());
  const seenOnce = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      seenOnce.disconnect();
      sweeping = sweep < 1;
      wake();
    },
    { threshold: 0.5 }
  );
  if (intro) seenOnce.observe(root);
  field.addEventListener("pointermove", move);
  field.addEventListener("pointerleave", leave);
  field.addEventListener("pointercancel", leave);
  field.addEventListener("click", click);

  return () => {
    live = false;
    cancelAnimationFrame(frame);
    resize.disconnect();
    seenOnce.disconnect();
    field.removeEventListener("pointermove", move);
    field.removeEventListener("pointerleave", leave);
    field.removeEventListener("pointercancel", leave);
    field.removeEventListener("click", click);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    letters.forEach((l) => (l.el.style.transform = ""));
  };
}

/** Splits into letters as a reader sees them, so emoji and combined scripts stay whole. */
function splitLetters(text: string): string[] {
  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) return Array.from(text);
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment);
}
