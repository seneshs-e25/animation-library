"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type GradientWipeRevealProps = React.ComponentProps<"div"> & {
  /** What gets revealed: an image, a card, a video. */
  children: React.ReactNode;
  /** Edge the gradient grows from. It leaves through the opposite edge. */
  from?: "right" | "left" | "top" | "bottom";
  /** Gradient colour at the edge that leads the way. */
  colorStart?: string;
  /** Gradient colour at the trailing edge. */
  colorEnd?: string;
  /** Time for the gradient to cover the card, in ms. */
  coverDuration?: number;
  /** Time for it to slide off again, in ms. */
  revealDuration?: number;
  /** Easing for both moves, a CSS timing function. */
  ease?: string;
  /** Pause while the card is fully covered, in ms. */
  hold?: number;
  /** Wait before starting, in ms. Raise it card by card to stagger a row. */
  delay?: number;
  /** How far up the viewport the card's top must be before it plays, as a fraction (0.2 = 20%). */
  offset?: number;
  /** Play once (true), or again each time the card comes back into view (false). */
  once?: boolean;
  /** Corner radius, in px. Clips the card and the gradient. */
  radius?: number;
};

/**
 * For each edge: the side the cover grows from, its size before growing, where
 * it leaves to, and the gradient's direction (colorStart on the leading edge).
 * It overshoots by 1% so no sliver of colour is left behind by rounding.
 */
const EDGES = {
  right: { origin: "100% 50%", scale: "0 1", exit: "-101% 0", gradient: "to right" },
  left: { origin: "0% 50%", scale: "0 1", exit: "101% 0", gradient: "to left" },
  bottom: { origin: "50% 100%", scale: "1 0", exit: "0 -101%", gradient: "to bottom" },
  top: { origin: "50% 0%", scale: "1 0", exit: "0 101%", gradient: "to top" },
} as const;

/** Longest wait for a slow image before playing anyway, in ms. */
const IMAGE_TIMEOUT = 2000;

/**
 * Gradient wipe reveal: as a card scrolls into view, a gradient grows across
 * it from one edge, then slides off the other side and leaves the card behind
 * it. Wrap it around each image or card. Recreated from the Bunsen Studio site.
 *
 * How it works: one gradient layer sits over the content. `scale` grows it to
 * cover the card, the content is switched on underneath, then `translate`
 * moves it away. Both are CSS transitions started by `data-shown`, so they run
 * on the compositor and the page never reflows.
 *
 * It waits for images inside to load (2 seconds at most), so the gradient never
 * uncovers an empty box. Reduced motion, or no JavaScript: the content is
 * simply there.
 */
export function GradientWipeReveal({
  children,
  from = "right",
  colorStart = "#FF5DDD",
  colorEnd = "#9554FF",
  coverDuration = 600,
  revealDuration = 600,
  ease = "cubic-bezier(0.65, 0, 0.35, 1)",
  hold = 50,
  delay = 0,
  offset = 0.2,
  once = true,
  radius = 12,
  className,
  style,
  ...props
}: GradientWipeRevealProps) {
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const card = ref.current;
    if (!card) return;
    const scroller = scrollParent(card);
    const target = scroller ?? window;
    let inView = false;
    let disposed = false;

    const show = () => {
      if (inView) return;
      inView = true;
      imagesReady(card).then(() => {
        if (!disposed && inView) card.setAttribute("data-shown", "");
      });
      if (once) stop();
    };

    // Plays once the card's top passes the line `offset` up from the bottom.
    const enter = new IntersectionObserver(([entry]) => entry.isIntersecting && show(), {
      root: scroller,
      rootMargin: `0px 0px ${-offset * 100}% 0px`,
    });
    // A card at the very end of the page may never reach that line, so the end of the scroll counts too.
    const atEnd = () => {
      const el = scroller ?? document.documentElement;
      if (el.scrollTop + el.clientHeight < el.scrollHeight - 2) return;
      const view = scroller?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
      const box = card.getBoundingClientRect();
      if (box.top < view.bottom && box.bottom > view.top) show();
    };
    // Resets only when fully out of view, so it's never seen disappearing.
    const leave = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) return;
        inView = false;
        card.removeAttribute("data-shown");
      },
      { root: scroller }
    );

    function stop() {
      enter.disconnect();
      target.removeEventListener("scroll", atEnd);
    }

    enter.observe(card);
    if (!once) leave.observe(card);
    target.addEventListener("scroll", atEnd, { passive: true });
    atEnd();
    // Tabbing to a link inside must never land on something invisible.
    card.addEventListener("focusin", show);

    return () => {
      disposed = true;
      stop();
      leave.disconnect();
      card.removeEventListener("focusin", show);
    };
  }, [offset, once]);

  const edge = EDGES[from];
  return (
    <div
      ref={ref}
      data-gradient-wipe
      className={cn("relative overflow-hidden rounded-(--gw-radius)", className)}
      style={
        {
          "--gw-radius": `${radius}px`,
          "--gw-gradient": `linear-gradient(${edge.gradient}, ${colorStart}, ${colorEnd})`,
          "--gw-origin": edge.origin,
          "--gw-scale": edge.scale,
          "--gw-exit": edge.exit,
          "--gw-cover": `${coverDuration}ms`,
          "--gw-reveal": `${revealDuration}ms`,
          "--gw-ease": ease,
          "--gw-delay": `${delay}ms`,
          "--gw-covered": `${delay + coverDuration}ms`,
          "--gw-leave": `${delay + coverDuration + hold}ms`,
          ...style,
        } as React.CSSProperties
      }
      {...props}
    >
      {/* React hoists and dedupes this, so many cards share one copy. */}
      <style href="gradient-wipe-reveal" precedence="default">
        {`[data-gw-cover]{display:none}
@media (prefers-reduced-motion:no-preference) and (scripting:enabled){
[data-gw-content]{opacity:0}
[data-gw-cover]{display:block;background:var(--gw-gradient);transform-origin:var(--gw-origin);scale:var(--gw-scale)}
[data-shown]>[data-gw-content]{opacity:1;transition:opacity 0s var(--gw-covered)}
[data-shown]>[data-gw-cover]{scale:1 1;translate:var(--gw-exit);transition:scale var(--gw-cover) var(--gw-ease) var(--gw-delay),translate var(--gw-reveal) var(--gw-ease) var(--gw-leave)}
}`}
      </style>
      <div data-gw-content className="size-full">
        {children}
      </div>
      <span aria-hidden data-gw-cover className="pointer-events-none absolute inset-0" />
    </div>
  );
}

/** Resolves when every image inside has loaded or failed, or after IMAGE_TIMEOUT. */
function imagesReady(root: HTMLElement) {
  const pending = Array.from(root.querySelectorAll("img")).filter((img) => !img.complete);
  if (pending.length === 0) return Promise.resolve();
  const loaded = pending.map(
    (img) =>
      new Promise<void>((resolve) => {
        img.addEventListener("load", () => resolve(), { once: true });
        img.addEventListener("error", () => resolve(), { once: true });
      })
  );
  return Promise.race([
    Promise.all(loaded).then(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, IMAGE_TIMEOUT)),
  ]);
}

/** Nearest ancestor that scrolls vertically, or null for the window. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (/(auto|scroll|overlay)/.test(overflowY)) return p;
  }
  return null;
}
