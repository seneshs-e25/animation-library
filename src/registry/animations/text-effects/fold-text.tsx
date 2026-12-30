"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type Hinge = "top" | "bottom" | "left" | "right";

type FoldTextProps = Omit<React.ComponentProps<"span">, "children"> & {
  /** The words, as a plain string. A line break (`\n`) starts a new line. */
  children: string;
  /**
   * How a panel opens. "paper" swings from the hinge edge, "blinds" splits it
   * into two slats that turn one after the other, "flip" turns it over in
   * mid-air.
   */
  fold?: "paper" | "blinds" | "flip";
  /** What folds as one panel. */
  split?: "letter" | "word" | "line";
  /** The edge a panel swings from. For blinds and flip, it sets the direction they turn. */
  hinge?: Hinge;
  /** Where the cascade starts. */
  from?: "start" | "end" | "center" | "edges" | "random";
  /** How far a panel is folded away at the start, in degrees. A flip is always 180. */
  angle?: number;
  /** Milliseconds one panel takes to open. */
  duration?: number;
  /** Milliseconds between one panel starting and the next. */
  stagger?: number;
  /** Easing of the opening, a CSS timing function. */
  ease?: string;
  /** Unfold on entering the screen, or stay flat and replay on hover. */
  trigger?: "view" | "hover";
  /** Fold back up and open again, over and over, while on screen. */
  loop?: boolean;
  /** Milliseconds the flat text holds before a loop folds it. */
  loopDelay?: number;
  /** How far panels near the pointer fold away, in degrees. 0 turns it off. */
  tilt?: number;
  /** Distance from the pointer, in px, within which panels tilt. */
  reach?: number;
  /** Camera distance in px. Lower looks deeper. */
  depth?: number;
  /** Strength of the shading along the crease, 0-1. */
  shade?: number;
};

/** Per hinge: the axis, the direction that folds away from the viewer, and the pivot. */
const HINGES: Record<Hinge, { axis: "x" | "y"; sign: 1 | -1; origin: string; toward: string }> = {
  top: { axis: "x", sign: -1, origin: "50% 0%", toward: "to bottom" },
  bottom: { axis: "x", sign: 1, origin: "50% 100%", toward: "to top" },
  left: { axis: "y", sign: 1, origin: "0% 50%", toward: "to right" },
  right: { axis: "y", sign: -1, origin: "100% 50%", toward: "to left" },
};

/** The second slat of a blind starts this far into the panel's time. */
const SLAT_LAG = 0.24;
const REFOLD_EASE = "cubic-bezier(0.55, 0.085, 0.68, 0.53)";

/**
 * Fold text: each letter, word or line starts folded away on a hinge and
 * swings open like creased paper, shaded along the crease. Panels near the
 * pointer fold partly away again. Modelled on the behaviour of React Bits'
 * Fold Text; the code is our own.
 *
 * How it works:
 * - A panel is a cell that never moves, and gives the perspective, around a
 *   leaf that turns. The layout is the finished layout from the start.
 * - Folding animates the leaf's `transform` with the Web Animations API. The
 *   pointer sets its separate `rotate` property, eased by a CSS transition,
 *   so the two add up and neither interrupts the other.
 * - When a panel has opened its animation is removed, leaving plain text.
 *
 * Reduced motion, or no JavaScript: the text is simply there, flat.
 */
export function FoldText({
  children,
  fold = "paper",
  split = "letter",
  hinge = "top",
  from = "start",
  angle = 92,
  duration = 650,
  stagger = 45,
  ease = "cubic-bezier(0.165, 0.84, 0.44, 1)",
  trigger = "view",
  loop = false,
  loopDelay = 1400,
  tilt = 45,
  reach = 140,
  depth = 700,
  shade = 0.55,
  className,
  style,
  ...props
}: FoldTextProps) {
  const ref = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    const root = ref.current;
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const { axis, sign } = HINGES[hinge];
    const cells = Array.from(root.querySelectorAll<HTMLElement>("[data-ft-cell]"));
    const leaves = cells.map((cell) => Array.from(cell.children) as HTMLElement[]);
    const turn = (deg: number, lift = 0) => `translateZ(${lift}em) rotate${axis.toUpperCase()}(${sign * deg}deg)`;
    const folded = fold === "flip" ? 180 : angle;

    // --- Folding ---------------------------------------------------------
    const ranks = () => {
      const n = cells.length;
      const mid = (n - 1) / 2;
      const order = cells.map((_, i) => i);
      if (from === "end") order.reverse();
      if (from === "center") return order.map((i) => Math.abs(i - mid) - (n % 2 ? 0 : 0.5));
      if (from === "edges") return order.map((i) => Math.min(i, n - 1 - i));
      if (from === "random") {
        for (let i = n - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
      }
      return order;
    };

    let animations: Animation[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let visible = false;
    let state: "folded" | "open" | "moving" = trigger === "view" ? "folded" : "open";

    const play = (open: boolean) => {
      clearTimeout(timer);
      const old = animations;
      animations = [];
      state = "moving";
      const frames: Keyframe[] = [
        { transform: turn(folded), opacity: 0 },
        // A flip rises towards the viewer half way, so it clears its neighbours.
        ...(fold === "flip" ? [{ transform: turn(90, 0.45), opacity: 0.5 }] : []),
        { transform: turn(0), opacity: 1 },
      ];
      const shades: Keyframe[] = [{ opacity: shade }, { opacity: 0 }];
      if (!open) {
        frames.reverse();
        shades.reverse();
      }
      const time = open ? duration : duration * 0.75;
      let last: Animation | undefined;
      let end = -1;
      ranks().forEach((rank, i) => {
        cells[i].toggleAttribute("data-moving", true);
        leaves[i].forEach((leaf, slat) => {
          const lag = fold === "blinds" ? time * SLAT_LAG : 0;
          const timing: KeyframeAnimationOptions = {
            duration: time - lag,
            delay: rank * stagger + slat * lag,
            easing: open ? ease : REFOLD_EASE,
            fill: "both",
          };
          const a = leaf.animate(frames, timing);
          animations.push(a, leaf.lastElementChild!.animate(shades, timing));
          if (timing.delay! > end) [last, end] = [a, timing.delay!];
        });
      });
      old.forEach((a) => a.cancel());
      root.setAttribute("data-ready", "");
      if (last) last.onfinish = () => settle(open);
    };

    const settle = (open: boolean) => {
      state = open ? "open" : "folded";
      if (open) {
        animations.forEach((a) => a.cancel());
        animations = [];
        cells.forEach((cell, i) => cell.toggleAttribute("data-moving", tilts[i] > 0));
      }
      next();
    };

    const next = () => {
      clearTimeout(timer);
      if (!visible || state === "moving") return;
      if (state === "folded") timer = setTimeout(() => play(true), root.hasAttribute("data-ready") ? 350 : 0);
      else if (loop) timer = setTimeout(() => play(false), loopDelay);
    };

    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting;
        if (visible) next();
        else clearTimeout(timer);
      },
      { threshold: 0.3 }
    );
    observer.observe(root);

    const enter = (e: PointerEvent) => {
      if (e.pointerType !== "touch" && state === "open") play(true);
    };
    if (trigger === "hover") root.addEventListener("pointerenter", enter);

    // --- Pointer -----------------------------------------------------------
    const tilts = cells.map(() => 0);
    const flat = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
    let centres: { x: number; y: number }[] | null = null;
    let pointer: { x: number; y: number } | null = null;
    let frame = 0;

    const aim = () => {
      frame = 0;
      centres ??= cells.map((cell) => {
        const r = cell.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      centres.forEach((c, i) => {
        const d = pointer ? Math.hypot(c.x - pointer.x, c.y - pointer.y) / reach : 1;
        // Cosine falloff: strongest under the pointer, easing to nothing at the edge.
        const amount = d < 1 ? (1 + Math.cos(Math.PI * d)) / 2 : 0;
        if (Math.abs(amount - tilts[i]) < 0.002 && amount !== 0) return;
        if (amount === tilts[i]) return;
        const rising = amount > tilts[i];
        tilts[i] = amount;
        const cell = cells[i];
        clearTimeout(flat.get(cell));
        if (amount) cell.toggleAttribute("data-moving", true);
        else flat.set(cell, setTimeout(() => state === "open" && cell.toggleAttribute("data-moving", false), 520));
        cell.style.setProperty("--ft-ease", rising ? "160ms" : "500ms");
        leaves[i].forEach((leaf) => {
          leaf.style.rotate = amount ? `${axis} ${(sign * amount * tilt).toFixed(2)}deg` : "";
          (leaf.lastElementChild as HTMLElement).style.opacity = amount ? String(shade * Math.min(1, (amount * tilt) / 90)) : "";
        });
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(aim);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch" || !visible) return;
      pointer = { x: e.clientX, y: e.clientY };
      schedule();
    };
    const away = () => {
      pointer = null;
      schedule();
    };
    const shifted = () => {
      centres = null;
      if (pointer) schedule();
    };
    const resize = new ResizeObserver(shifted);
    if (tilt > 0) {
      window.addEventListener("pointermove", move, { passive: true });
      window.addEventListener("scroll", shifted, { passive: true, capture: true });
      document.documentElement.addEventListener("pointerleave", away);
      if (root.parentElement) resize.observe(root.parentElement);
    }

    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      flat.forEach((t) => clearTimeout(t));
      observer.disconnect();
      resize.disconnect();
      root.removeEventListener("pointerenter", enter);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("scroll", shifted, { capture: true });
      document.documentElement.removeEventListener("pointerleave", away);
      animations.forEach((a) => a.cancel());
      root.removeAttribute("data-ready");
      cells.forEach((cell, i) => {
        cell.removeAttribute("data-moving");
        leaves[i].forEach((leaf) => {
          leaf.style.rotate = "";
          (leaf.lastElementChild as HTMLElement).style.opacity = "";
        });
      });
    };
  }, [children, fold, split, hinge, from, angle, duration, stagger, ease, trigger, loop, loopDelay, tilt, reach, shade]);

  const panel = (text: string, key: React.Key) => (
    <span key={key} data-ft-cell="" className={split === "line" ? "block" : "inline-block"}>
      {(fold === "blinds" ? [0, 1] : [0]).map((slat) => (
        <span key={slat} data-ft-leaf={fold === "blinds" ? slat : fold}>
          {text}
          <span data-ft-shade="">{text}</span>
        </span>
      ))}
    </span>
  );

  const { axis, origin, toward } = HINGES[hinge];
  return (
    <span
      ref={ref}
      data-fold-text={trigger === "view" ? "hidden" : "shown"}
      data-axis={axis}
      className={cn("inline-block", className)}
      style={{ "--ft-depth": `${Math.max(100, depth)}px`, "--ft-origin": origin, "--ft-toward": toward, ...style } as React.CSSProperties}
      {...props}
    >
      <style href="fold-text" precedence="default">
        {CSS}
      </style>
      <span className="sr-only select-none">{children}</span>
      <span aria-hidden="true">
        {children.split("\n").map((line, l) =>
          split === "line" ? (
            panel(line || "\u00A0", l)
          ) : (
            <React.Fragment key={l}>
              {l > 0 && <br />}
              {line.split(/(\s+)/).map((word, w) =>
                !word || /^\s+$/.test(word) ? (
                  word
                ) : split === "word" ? (
                  panel(word, w)
                ) : (
                  <span key={w} className="inline-block whitespace-nowrap">
                    {splitLetters(word).map(panel)}
                  </span>
                )
              )}
            </React.Fragment>
          )
        )}
      </span>
    </span>
  );
}

const CSS = `
[data-ft-cell]{position:relative;perspective:var(--ft-depth)}
[data-ft-leaf]{position:relative;display:inline-block;transform-origin:var(--ft-origin);backface-visibility:hidden;transition:rotate var(--ft-ease,500ms) cubic-bezier(0.23,1,0.32,1)}
[data-ft-leaf=flip]{transform-origin:50% 50%;backface-visibility:visible}
[data-ft-shade]{user-select:none;-webkit-user-select:none;position:absolute;inset:-0.2em;padding:0.2em;pointer-events:none;opacity:0;color:transparent;-webkit-text-fill-color:transparent;background:linear-gradient(var(--ft-toward),rgb(0 0 0/.6),rgb(0 0 0/.2) 45%,rgb(255 255 255/.25));-webkit-background-clip:text;background-clip:text;transition:opacity var(--ft-ease,500ms) cubic-bezier(0.23,1,0.32,1)}
[data-ft-leaf="1"]{position:absolute;inset:0;visibility:hidden}
[data-moving]>[data-ft-leaf="1"]{visibility:visible}
[data-axis=x] [data-ft-leaf="0"]{transform-origin:50% 25%}
[data-axis=x] [data-ft-leaf="1"]{transform-origin:50% 75%}
[data-axis=y] [data-ft-leaf="0"]{transform-origin:25% 50%}
[data-axis=y] [data-ft-leaf="1"]{transform-origin:75% 50%}
[data-axis=x] [data-moving]>[data-ft-leaf="0"]{clip-path:inset(-40% -20% 50%)}
[data-axis=x] [data-moving]>[data-ft-leaf="1"]{clip-path:inset(50% -20% -40%)}
[data-axis=y] [data-moving]>[data-ft-leaf="0"]{clip-path:inset(-40% 50% -40% -20%)}
[data-axis=y] [data-moving]>[data-ft-leaf="1"]{clip-path:inset(-40% -20% -40% 50%)}
@media (prefers-reduced-motion:no-preference) and (scripting:enabled){[data-fold-text=hidden]:not([data-ready]) [data-ft-cell]{opacity:0}}
`;

/** Splits into letters as a reader sees them, so emoji and combined scripts stay whole. */
function splitLetters(text: string): string[] {
  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) return Array.from(text);
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment);
}
