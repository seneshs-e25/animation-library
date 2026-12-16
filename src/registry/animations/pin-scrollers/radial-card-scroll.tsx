"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type RadialCardScrollProps = Omit<React.ComponentProps<"section">, "children"> & {
  /** One card per child. They sit on a large circle and swing past as you scroll. */
  children: React.ReactNode;
  /** Section heading, top left. */
  heading?: React.ReactNode;
  /** Supporting line under the heading. */
  description?: React.ReactNode;
  /** Card width, in px. Never wider than 78% of the section. */
  cardWidth?: number;
  /** Card width below `breakpoint`, in px. */
  mobileCardWidth?: number;
  /** Angle between neighbouring cards, in degrees. */
  step?: number;
  /** Angle between cards below `breakpoint`. */
  mobileStep?: number;
  /** Section width (px) from which the desktop card width, angle and radius apply. */
  breakpoint?: number;
  /** Radius of the circle at `breakpoint` wide, from the cards' top edge to the pivot below them, in px. */
  radius?: number;
  /** Radius below `breakpoint`, in px. */
  mobileRadius?: number;
  /**
   * How much the desktop radius grows by an 1800px-wide window (0.11 = 11%
   * bigger), so the cards spread further apart on large screens. 0 keeps it fixed.
   */
  radiusGrowth?: number;
  /** How long the section stays pinned, in viewport heights. */
  scrollLength?: number;
  /** How quickly the wheel catches up with the scroll, per 60fps frame (0–1). 1 = no lag. */
  smoothing?: number;
  /** Fade the heading, line and cards up when the section scrolls into view. */
  reveal?: boolean;
  /** Length of that entrance, in ms. */
  revealDuration?: number;
  /** Delay between the heading, the line and the cards, in ms. */
  revealStagger?: number;
  /** Height of the fade into the background at the bottom of the stage, in px. 0 = none. */
  fadeHeight?: number;
  /** Section background. Also the colour of the bottom fade. */
  background?: string;
  /** Distance from the top of the viewport where the stage pins, in px (the header height). */
  stickyTop?: number;
};

/**
 * Radial card scroll: the section pins, and scrolling down swings a fan of
 * cards around a large circle whose centre sits far below the stage, so each
 * card tilts in from the right, levels out in the middle and tilts away to the
 * left. Then the page carries on. Used on the Huge website.
 *
 * How it works:
 * - Every card sits in the same grid cell, rotated `step × index` around a
 *   pivot `radius` px below its top edge (`transform-origin: 50% radius`).
 *   That fans them out along an arc, first card upright in the middle.
 * - The list shares the same pivot. Scroll progress (0 → 1) through the pinned
 *   stretch rotates it from 0 to −step × (cards − 1), so the last card ends
 *   upright in the middle.
 * - The section is as tall as the stage plus `scrollLength` viewport heights;
 *   the stage inside is `position: sticky`, so it stays put while that extra
 *   height scrolls by.
 * - The displayed angle eases toward the scroll target each frame
 *   (`smoothing`, frame-rate independent) in one rAF loop that writes
 *   `transform` straight to the DOM and stops once settled. React never
 *   re-renders on scroll.
 *
 * Below `breakpoint` (the section's own width) the fan switches to
 * `mobileCardWidth`, `mobileStep` and `mobileRadius`. Above it the radius grows
 * with the window width (`radiusGrowth`), as the original's em-based radius does.
 * Works inside any scroll container, not just the window. Reduced motion: the
 * wheel still follows the scroll (it's user-driven) but 1:1, and the entrance
 * fade has no movement.
 */
export function RadialCardScroll({
  children,
  heading,
  description,
  cardWidth = 485,
  mobileCardWidth = 315,
  step = 29,
  mobileStep = 13,
  breakpoint = 1024,
  radius = 1440,
  mobileRadius = 1476,
  radiusGrowth = 0.11,
  scrollLength = 3,
  smoothing = 0.1,
  reveal = true,
  revealDuration = 700,
  revealStagger = 100,
  fadeHeight = 128,
  background = "#0D0B0A",
  stickyTop = 0,
  className,
  style,
  ...props
}: RadialCardScrollProps) {
  const sectionRef = React.useRef<HTMLElement>(null);
  const listRef = React.useRef<HTMLUListElement>(null);
  const requestRef = React.useRef<() => void>(() => {});
  const [entered, setEntered] = React.useState(false);
  const shown = entered || !reveal;
  const id = React.useId().replace(/[^a-zA-Z0-9-]/g, "");
  const cards = React.Children.toArray(children);

  // Latest settings, read inside the rAF loop without restarting it.
  const latest = {
    cardWidth, mobileCardWidth, step, mobileStep, breakpoint, radius, mobileRadius, radiusGrowth,
    scrollLength, smoothing, stickyTop, count: cards.length,
  };
  const settings = React.useRef(latest);
  React.useEffect(() => {
    settings.current = latest;
  });

  React.useEffect(() => {
    const section = sectionRef.current;
    const list = listRef.current;
    if (!section || !list) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const scroller = scrollParent(section);
    let frame = 0;
    let last = 0;
    let current = 0;
    let pin = 1;
    let angle = 0;
    let height = "";

    // Section height = stage + scrollLength × viewport. The section's own
    // width picks the card size, angle and radius, so the fan (CSS) and the
    // end angle (tick) always agree, even inside a narrow container.
    const measure = () => {
      const s = settings.current;
      const viewport = scroller ? scroller.clientHeight : window.innerHeight;
      const stage = viewport - s.stickyTop;
      pin = Math.max(stage * s.scrollLength, 1);
      const next = `${Math.round(stage + pin)}px`;
      if (next !== height) section.style.height = height = next;
      section.style.setProperty("--rc-stage", `${stage}px`);

      const width = section.clientWidth;
      const wide = width >= s.breakpoint;
      // Grows with the window (not the section), as the original's vw-based
      // em does: linearly from `breakpoint` to 1800px wide, then holds.
      const screen = window.innerWidth;
      const grow = wide ? s.radiusGrowth * clamp((screen - s.breakpoint) / Math.max(1800 - s.breakpoint, 1)) : 0;
      const card = Math.min(wide ? s.cardWidth : s.mobileCardWidth, width * 0.78);
      angle = wide ? s.step : s.mobileStep;
      section.style.setProperty("--rc-card", `${Math.round(card)}px`);
      section.style.setProperty("--rc-step", `${angle}deg`);
      section.style.setProperty("--rc-radius", `${Math.round((wide ? s.radius : s.mobileRadius) * (1 + grow))}px`);
    };

    const tick = (now: number) => {
      frame = 0;
      const { smoothing, stickyTop, count } = settings.current;
      const dt = last ? Math.min(now - last, 100) : 16.67;
      last = now;
      const k = reduced.matches ? 1 : 1 - Math.pow(1 - smoothing, dt / 16.67);

      const viewportTop = scroller ? scroller.getBoundingClientRect().top : 0;
      const top = section.getBoundingClientRect().top - viewportTop;
      const progress = clamp((stickyTop - top) / pin);
      const target = -progress * angle * Math.max(count - 1, 0);

      current += (target - current) * k;
      const settled = Math.abs(target - current) < 0.01;
      if (settled) current = target;
      list.style.transform = `rotate(${current.toFixed(3)}deg)`;

      if (!settled) frame = requestAnimationFrame(tick);
      else last = 0;
    };

    const request = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const remeasure = () => {
      measure();
      request();
    };

    requestRef.current = remeasure;
    const target = scroller ?? window;
    const observer = new ResizeObserver(remeasure);
    observer.observe(section);
    if (scroller) observer.observe(scroller);
    target.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", remeasure);
    reduced.addEventListener("change", request);
    remeasure();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      target.removeEventListener("scroll", request);
      window.removeEventListener("resize", remeasure);
      reduced.removeEventListener("change", request);
      list.style.transform = "";
      section.style.height = "";
    };
  }, []);

  // Re-measure when props change the scroll length or the fan.
  React.useEffect(() => {
    requestRef.current();
  }, [stickyTop, scrollLength, cardWidth, mobileCardWidth, step, mobileStep, breakpoint, radius, mobileRadius, radiusGrowth, cards.length]);

  // Entrance: plays once, when a fifth of the section is in view.
  React.useEffect(() => {
    if (!reveal) return;
    const section = sectionRef.current;
    if (!section) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setEntered(true);
          io.disconnect();
        }
      },
      { root: scrollParent(section), threshold: 0, rootMargin: "0px 0px -20% 0px" },
    );
    io.observe(section);
    return () => io.disconnect();
  }, [reveal]);

  const sel = `[data-radial-card-scroll="${id}"]`;

  return (
    <section
      ref={sectionRef}
      className={cn("relative w-full bg-(--rc-bg)", className)}
      style={
        {
          "--rc-bg": background,
          "--rc-top": `${stickyTop}px`,
          // First-paint values; measure() replaces them for the real width.
          "--rc-card": `${cardWidth}px`,
          "--rc-step": `${step}deg`,
          "--rc-radius": `${radius}px`,
          "--rc-fade": `${fadeHeight}px`,
          "--rc-dur": `${revealDuration}ms`,
          "--rc-stagger": `${revealStagger}ms`,
          ...style,
        } as React.CSSProperties
      }
      data-radial-card-scroll={id}
      data-shown={shown || undefined}
      {...props}
    >
      <style>{`${sel} [data-rc-reveal]{opacity:0;translate:0 2em;transition:opacity var(--rc-dur) cubic-bezier(.22,1,.36,1),translate var(--rc-dur) cubic-bezier(.22,1,.36,1);transition-delay:calc(var(--rc-i) * var(--rc-stagger))}${sel}[data-shown] [data-rc-reveal]{opacity:1;translate:0 0}@media (prefers-reduced-motion:reduce){${sel} [data-rc-reveal]{translate:0 0}}`}</style>
      <div
        className="sticky top-(--rc-top) flex h-(--rc-stage,100vh) flex-col gap-12 overflow-hidden pt-12 pb-16 md:gap-14 md:pt-16 lg:gap-16 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:z-10 after:h-(--rc-fade) after:bg-linear-to-t after:from-(--rc-bg) after:to-transparent"
      >
        {(heading != null || description != null) && (
          <div className="flex max-w-[1240px] shrink-0 flex-col gap-6 px-5 md:gap-10 md:px-10">
            {heading != null && (
              <div data-rc-reveal style={{ "--rc-i": 0 } as React.CSSProperties}>
                {heading}
              </div>
            )}
            {description != null && (
              <div data-rc-reveal style={{ "--rc-i": 1 } as React.CSSProperties}>
                {description}
              </div>
            )}
          </div>
        )}
        <div
          data-rc-reveal
          className="self-center"
          style={{ "--rc-i": heading != null && description != null ? 2 : 1 } as React.CSSProperties}
        >
          <ul
            ref={listRef}
            className="grid origin-[50%_var(--rc-radius)] will-change-transform"
          >
            {cards.map((card, i) => (
              <li
                key={i}
                className="w-(--rc-card) origin-[50%_var(--rc-radius)] [grid-area:1/1]"
                style={{ rotate: `calc(var(--rc-step) * ${i})` }}
              >
                {card}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

function clamp(v: number) {
  return Math.min(Math.max(v, 0), 1);
}

/** Nearest ancestor that scrolls vertically, or null for the window. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (/(auto|scroll|overlay)/.test(overflowY)) return p;
  }
  return null;
}
