"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type ScrollVelocityProps = Omit<React.ComponentProps<"div">, "children"> & {
  /** One entry per row. Every other row runs the opposite way. A string is split on commas. */
  rows: React.ReactNode[] | string;
  /** Mark between the repeats of a row. Unset, just the gap. */
  separator?: React.ReactNode;
  /** Speed with the page at rest, in px per second. Negative swaps every row's direction. */
  speed?: number;
  /** How much scrolling adds: at 1000px/s of scroll, a row runs this many times faster on top of `speed`. */
  boost?: number;
  /** How long the rows take to catch up with a change in scrolling, in ms. */
  settle?: number;
  /** How far the rows lean into their movement at full speed, in degrees. */
  lean?: number;
  /** How much taller the rows get at full speed: 0.2 is 20%. Negative squashes them. */
  stretch?: number;
  /** Let people grab a row, drag it and throw it. */
  draggable?: boolean;
  /** Glide to a stop while a mouse is over the rows. */
  pauseOnHover?: boolean;
  /** Draw every other row as outlined letters. */
  outlineAlternate?: boolean;
  /** Space between the repeats, in em, on each side of the separator. */
  gap?: number;
  /** Width of the fade at each edge, as a % of the strip. 0 turns it off. */
  fade?: number;
};

/** Faster scrolling than this (px/s) adds nothing more, so a jump to an anchor doesn't blur the rows. */
const MAX_SCROLL = 3000;
/** Fastest throw, in px/s. */
const MAX_THROW = 4000;

/**
 * Scroll velocity: rows of big text running in opposite directions, faster the
 * faster the page scrolls, and backwards when it scrolls up. Rows can be
 * grabbed and thrown. Modelled on the behaviour of React Bits' Scroll
 * Velocity; the code is our own.
 *
 * How it works:
 * - Each row's text is repeated until it covers the strip plus one spare, and
 *   the offset wraps at one repeat, so the loop point can't be seen.
 * - `contain: inline-size` keeps the repeats from widening a grid or flex
 *   parent, which would then ask for more repeats, without end.
 * - One requestAnimationFrame loop moves every row. It reads how far the page
 *   (or whichever scroll area holds the strip) moved since the last frame,
 *   smooths that, and adds it to the resting speed.
 * - A thrown row keeps its speed and slows down like something with friction,
 *   on top of its normal movement.
 * - The loop only runs while the strip is on screen.
 *
 * Reduced motion: each row is a still line of text, shown once.
 */
export function ScrollVelocity({
  rows,
  separator,
  speed = 25,
  boost = 5,
  settle = 800,
  lean = 0,
  stretch = 0,
  draggable = true,
  pauseOnHover = true,
  outlineAlternate = false,
  gap = 0.15,
  fade = 0,
  className,
  style,
  ...props
}: ScrollVelocityProps) {
  const list = typeof rows === "string" ? rows.split(",").map((s) => s.trim()).filter(Boolean) : rows;
  const ref = React.useRef<HTMLDivElement>(null);
  // Enough for most screens on the server; the real counts come from measuring.
  const [copies, setCopies] = React.useState<number[]>([]);

  React.useEffect(() => {
    const root = ref.current;
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const strips = Array.from(root.querySelectorAll<HTMLElement>("[data-sv=row]")).map((row, i) => ({
      row,
      track: row.firstElementChild as HTMLElement,
      way: i % 2 ? -1 : 1,
      loop: 1,
      x: 0,
      pace: 1, // 0 while held or hovered, 1 when running
      thrown: 0, // px/s left from a throw
      lean: 0,
      tall: 1,
      held: null as null | { id: number; x: number; t: number; v: number; moved: number },
      wasDragged: false,
    }));

    const measure = () => {
      strips.forEach((s) => (s.loop = (s.track.firstElementChild as HTMLElement).offsetWidth || 1));
      const next = strips.map((s) => Math.ceil(root.offsetWidth / s.loop) + 1);
      setCopies((now) => (now.join() === next.join() ? now : next));
    };
    measure();

    // The scroll area is whichever one that contains the strip last moved.
    let scroller: Element = document.scrollingElement ?? document.documentElement;
    const position = () => Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, scroller.scrollTop));
    let lastY = position();
    const onScroll = (e: Event) => {
      const el = e.target instanceof Element ? e.target : document.scrollingElement;
      if (!el || el === scroller || !el.contains(root)) return;
      scroller = el;
      lastY = position();
    };

    let scroll = 0; // smoothed scroll speed, px/s, down is positive
    let heading = 1; // stays the way the page last scrolled
    let hovered = false;
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(1, now - last)) / 1000;
      last = now;
      const y = position();
      const raw = Math.max(-MAX_SCROLL, Math.min(MAX_SCROLL, (y - lastY) / dt));
      lastY = y;
      // 95% of the way there after `settle` ms, whatever the frame rate.
      scroll += (raw - scroll) * (1 - Math.pow(0.05, (dt * 1000) / Math.max(1, settle)));
      if (Math.abs(scroll) > 20) heading = Math.sign(scroll);

      for (const s of strips) {
        const goal = s.held || (pauseOnHover && hovered) ? 0 : 1;
        s.pace += (goal - s.pace) * (1 - Math.exp(-dt / 0.15));
        let v = s.way * heading * speed * (1 + (Math.abs(scroll) / 1000) * boost) * s.pace;
        if (!s.held) {
          v += s.thrown;
          s.thrown *= Math.exp(-dt / 0.42);
          if (Math.abs(s.thrown) < 4) s.thrown = 0;
        }
        s.x += v * dt;

        const own = s.held ? s.held.v : s.thrown;
        const fromScroll = Math.tanh(Math.abs(scroll) / 1600) * s.pace;
        const fromThrow = Math.tanh(Math.abs(own) / 2000);
        const surge = Math.max(fromScroll, fromThrow);
        const going = fromThrow > fromScroll ? Math.sign(own) : Math.sign(v);
        const ease = 1 - Math.exp(-dt / 0.11);
        s.lean += (-going * lean * surge - s.lean) * ease;
        s.tall += (1 + stretch * surge - s.tall) * ease;
        paint(s);
      }
      frame = requestAnimationFrame(tick);
    };
    const paint = (s: (typeof strips)[number]) => {
      s.x = ((s.x % s.loop) - s.loop) % s.loop; // into (-loop, 0]
      const shape = lean || stretch ? ` skewX(${s.lean.toFixed(2)}deg) scaleY(${s.tall.toFixed(3)})` : "";
      s.track.style.transform = `translate3d(${s.x.toFixed(2)}px,0,0)${shape}`;
    };

    const size = new ResizeObserver(measure);
    size.observe(root);
    strips.forEach((s) => size.observe(s.track.firstElementChild!));

    const seen = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (!entry.isIntersecting) return;
      last = performance.now();
      lastY = position();
      frame = requestAnimationFrame(tick);
    });
    seen.observe(root);

    const off = new AbortController();
    const { signal } = off;
    document.addEventListener("scroll", onScroll, { capture: true, passive: true, signal });
    root.addEventListener("pointerenter", (e) => (hovered = e.pointerType !== "touch"), { signal });
    root.addEventListener("pointerleave", () => (hovered = false), { signal });

    if (draggable) {
      for (const s of strips) {
        const { row } = s;
        row.addEventListener("dragstart", (e) => e.preventDefault(), { signal });
        row.addEventListener(
          "pointerdown",
          (e) => {
            s.wasDragged = false;
            if (e.button !== 0 || s.held) return;
            s.held = { id: e.pointerId, x: e.clientX, t: e.timeStamp, v: 0, moved: 0 };
            s.thrown = 0;
          },
          { signal }
        );
        // On the window until the drag is certain, so a plain click still reaches a link inside.
        window.addEventListener(
          "pointermove",
          (e) => {
            const h = s.held;
            if (!h || e.pointerId !== h.id) return;
            const dx = e.clientX - h.x;
            const ms = Math.max(1, e.timeStamp - h.t);
            h.x = e.clientX;
            h.t = e.timeStamp;
            h.moved += Math.abs(dx);
            h.v += ((dx / ms) * 1000 - h.v) * (1 - Math.exp(-ms / 50));
            s.x += dx;
            if (h.moved > 6 && !s.wasDragged) {
              s.wasDragged = true;
              row.setPointerCapture(h.id);
              row.setAttribute("data-held", "");
            }
          },
          { signal }
        );
        const release = (e: PointerEvent) => {
          const h = s.held;
          if (!h || e.pointerId !== h.id) return;
          // Held still before letting go: put down, not thrown.
          const still = e.type === "pointercancel" || e.timeStamp - h.t > 90;
          s.thrown = still ? 0 : Math.max(-MAX_THROW, Math.min(MAX_THROW, h.v));
          s.held = null;
          row.removeAttribute("data-held");
        };
        window.addEventListener("pointerup", release, { signal });
        window.addEventListener("pointercancel", release, { signal });
        row.addEventListener(
          "click",
          (e) => {
            if (!s.wasDragged) return;
            e.preventDefault();
            e.stopPropagation();
          },
          { capture: true, signal }
        );
      }
    }

    return () => {
      cancelAnimationFrame(frame);
      off.abort();
      size.disconnect();
      seen.disconnect();
      strips.forEach((s) => {
        s.track.style.transform = "";
        s.row.removeAttribute("data-held");
      });
    };
  }, [list.length, speed, boost, settle, lean, stretch, draggable, pauseOnHover]);

  const mask = fade > 0 ? `linear-gradient(90deg,transparent,#000 ${fade}%,#000 ${100 - fade}%,transparent)` : undefined;

  return (
    <div
      ref={ref}
      className={cn("w-full overflow-x-clip whitespace-nowrap contain-inline-size motion-reduce:whitespace-normal motion-reduce:mask-none!", className)}
      style={{ maskImage: mask, WebkitMaskImage: mask, ...style }}
      {...props}
    >
      {list.map((row, i) => (
        <div
          key={i}
          data-sv="row"
          className={cn(
            draggable &&
              "motion-safe:cursor-grab motion-safe:touch-pan-y motion-safe:select-none motion-safe:data-held:cursor-grabbing"
          )}
          style={outlineAlternate && i % 2 ? { WebkitTextFillColor: "transparent", WebkitTextStroke: "max(1px, 0.025em) currentColor" } : undefined}
        >
          <div className="flex w-max will-change-transform motion-reduce:w-auto motion-reduce:will-change-auto">
            {Array.from({ length: copies[i] ?? 4 }, (_, n) => (
              <span
                key={n}
                aria-hidden={n > 0 || undefined}
                className={cn("flex shrink-0 motion-reduce:shrink", n > 0 && "motion-reduce:hidden")}
                style={{ gap: `${gap}em`, paddingRight: `${gap}em` }}
              >
                <span>{row}</span>
                {separator != null && separator !== "" && (
                  <span aria-hidden className="motion-reduce:hidden">
                    {separator}
                  </span>
                )}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
