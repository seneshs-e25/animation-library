"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type OrbitGlowButtonProps = Omit<React.ComponentProps<"a">, "color"> & {
  /** Button background. Opaque, since it hides the middle of the light. */
  color?: string;
  /** Label colour. */
  textColor?: string;
  /** The four colours around the edge, clockwise from the top. */
  glow1?: string;
  glow2?: string;
  glow3?: string;
  glow4?: string;
  /**
   * When the light shows: orbiting on hover and keyboard focus, orbiting all
   * the time, or one quick burst around the edge on each click.
   */
  show?: "hover" | "always" | "click";
  /** Time for one trip around the edge, in milliseconds. */
  orbit?: number;
  /** Length of the click burst, in milliseconds. */
  burst?: number;
  /** How far the soft glow spreads, in px (its blur radius). */
  spread?: number;
  /** Thickness of the crisp line of light, in px. */
  edge?: number;
  /** Fade-in duration in milliseconds, on hover. */
  duration?: number;
  /** Fade-in easing (any CSS timing function). */
  ease?: string;
  /** Fade-out duration in milliseconds. */
  exitDuration?: number;
  /** Fade-out easing (any CSS timing function). */
  exitEase?: string;
  /** Scale while pressed; 1 turns press feedback off. */
  pressScale?: number;
  /** Press dip duration in milliseconds, both ways. */
  pressDuration?: number;
  /** Press dip easing (any CSS timing function). */
  pressEase?: string;
};

/**
 * Orbit glow: a multicoloured light travels around the edge of a pill, a crisp
 * line with a soft glow spilling outside it. Recreated from the prompt box in
 * Google's AI Mode.
 *
 * How it works:
 * - An opaque plate covers the middle of the light, so only the rim shows.
 * - The light is a colour wheel seen through a turning arc-shaped mask. The
 *   wheel turns back by the same amount, so each colour keeps its place on the
 *   edge and the light changes colour as it passes. Only `rotate` animates.
 * - It's drawn twice: a wide arc, blurred, for the glow and a narrower one for
 *   the crisp line.
 * - Both are stretched sideways to suit a wide button. Unstretched, the light
 *   would race along the long sides and crawl around the ends.
 *
 * With `show="click"` it stays dark until a click, then the light sweeps most
 * of the way around once, fast at first, while the glow swells and fades.
 *
 * It renders a link when it has an `href`, and a button when it doesn't.
 *
 * Reduced motion: nothing travels; the whole edge lights up at once.
 */
export function OrbitGlowButton({
  color = "#373842",
  textColor = "#FFFFFF",
  glow1 = "#3186FF",
  glow2 = "#FC413D",
  glow3 = "#FEC700",
  glow4 = "#0EBC5F",
  show = "hover",
  orbit = 3000,
  burst = 650,
  spread = 8,
  edge = 1.5,
  duration = 350,
  ease = "cubic-bezier(0.2, 0, 0, 1)",
  exitDuration = 350,
  exitEase = "cubic-bezier(0.2, 0, 0, 1)",
  pressScale = 0.97,
  pressDuration = 160,
  pressEase = "cubic-bezier(0.23, 1, 0.32, 1)",
  className,
  style,
  children,
  onClick,
  ...props
}: OrbitGlowButtonProps) {
  const light = React.useRef<HTMLSpanElement>(null);
  const running = React.useRef<Animation[]>([]);
  // Typed as a link either way, so the props stay simple.
  const Tag = (props.href === undefined ? "button" : "a") as "a";

  const playBurst = () => {
    const root = light.current;
    if (!root) return;
    // A repeat click restarts the sweep from the brightness it had reached.
    const from = getComputedStyle(root).opacity;
    running.current.forEach((a) => a.cancel());
    running.current = [
      root.animate(
        [
          { opacity: from, visibility: "visible", easing: "cubic-bezier(0, 0, 0, 1)" },
          { opacity: 1, visibility: "visible", offset: 0.25 },
          { opacity: 1, visibility: "visible", offset: 0.5, easing: "cubic-bezier(0.3, 0, 0.8, 0.15)" },
          { opacity: 0, visibility: "visible" },
        ],
        burst
      ),
    ];
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const sweep = { duration: burst, easing: "cubic-bezier(0, 0, 0, 1)" };
    const turn = (part: string, rotate: string[]) =>
      root.querySelectorAll(`[data-og=${part}]`).forEach((el) => running.current.push(el.animate({ rotate }, sweep)));
    turn("arc", ["-90deg", "200deg"]);
    turn("wheel", ["90deg", "-200deg"]);

    const blur = (k: number, offset: number) => ({ filter: `blur(${spread * k}px)`, offset });
    const glow = root.querySelector("[data-og=glow]");
    if (glow) running.current.push(glow.animate([blur(0.125, 0), blur(1.25, 0.15), blur(0.625, 0.25), blur(0.875, 0.45), blur(0.125, 1)], burst));
  };

  return (
    <Tag
      type={props.href === undefined ? "button" : undefined}
      className={cn(
        "group/orbit relative isolate inline-flex w-fit max-w-full items-center justify-center gap-2 rounded-full px-7 py-4",
        "text-center text-base leading-none font-medium text-(--og-text) no-underline",
        "[transition:scale_var(--og-press-t)_var(--og-press-ease)] active:scale-(--og-press)",
        "motion-reduce:transition-none motion-reduce:active:scale-100",
        "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--og-1)",
        className
      )}
      style={
        {
          "--og-color": color,
          "--og-text": textColor,
          "--og-1": glow1,
          "--og-wheel": `conic-gradient(${glow1} 0% 10%, ${glow2} 21% 32%, ${glow3} 43% 57%, ${glow4} 68% 79%, ${glow1} 90%)`,
          "--og-orbit": `${orbit}ms`,
          "--og-spread": `${spread}px`,
          "--og-edge": `${-edge}px`,
          "--og-in": `${duration}ms`,
          "--og-in-ease": ease,
          "--og-out": `${exitDuration}ms`,
          "--og-out-ease": exitEase,
          "--og-press": pressScale,
          "--og-press-t": `${pressDuration}ms`,
          "--og-press-ease": pressEase,
          ...style,
        } as React.CSSProperties
      }
      {...props}
      onClick={(e) => {
        onClick?.(e);
        if (show === "click") playBurst();
      }}
    >
      <style href="orbit-glow-button" precedence="default">
        {`@keyframes og-orbit{to{rotate:360deg}}
@keyframes og-counter{to{rotate:-360deg}}`}
      </style>
      <span
        ref={light}
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-0 -z-10 rounded-[inherit]",
          show === "click" && "invisible opacity-0",
          show === "hover" && [
            // `visibility` lets the browser skip the hidden light entirely.
            "invisible opacity-0 [transition-property:opacity,visibility]",
            // Leaving uses the exit timing; arriving uses the entry timing
            // (a transition takes the timing of the state it's heading to).
            "[transition-duration:var(--og-out)] [transition-timing-function:var(--og-out-ease)]",
            "group-hover/orbit:visible group-hover/orbit:opacity-100 group-hover/orbit:[transition-duration:var(--og-in)] group-hover/orbit:[transition-timing-function:var(--og-in-ease)]",
            "group-focus-visible/orbit:visible group-focus-visible/orbit:opacity-100 group-focus-visible/orbit:[transition-duration:var(--og-in)] group-focus-visible/orbit:[transition-timing-function:var(--og-in-ease)]",
          ]
        )}
      >
        <Light
          part="glow"
          loop={show !== "click"}
          className="blur-(--og-spread)"
          arc="[mask-image:conic-gradient(transparent_50%,#000_68%,#000_75%,transparent_89%)]"
        />
        <Light
          part="line"
          loop={show !== "click"}
          className="blur-[0.5px]"
          arc="[mask-image:conic-gradient(transparent_55%,#000_80%,transparent_89%)]"
        />
      </span>
      <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] bg-(--og-color)" />
      {children}
    </Tag>
  );
}

/** One layer of light: a colour wheel behind a turning arc, clipped to the pill. */
function Light({ part, loop, className, arc }: { part: string; loop: boolean; className: string; arc: string }) {
  return (
    <span data-og={part} className={cn("absolute inset-(--og-edge) overflow-hidden rounded-[inherit]", className)}>
      <span className="absolute inset-0 scale-x-300">
        <span
          data-og="arc"
          className={cn(
            "absolute inset-x-0 top-1/2 aspect-square -translate-y-1/2",
            loop && "[animation:og-orbit_var(--og-orbit)_linear_infinite] motion-reduce:[animation:none]",
            arc,
            "motion-reduce:[mask-image:none]"
          )}
        >
          <span
            data-og="wheel"
            className={cn(
              "absolute inset-0 rounded-full [background:var(--og-wheel)]",
              loop && "[animation:og-counter_var(--og-orbit)_linear_infinite] motion-reduce:[animation:none]"
            )}
          />
        </span>
      </span>
    </span>
  );
}
