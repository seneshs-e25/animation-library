"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type SpectrumTextProps = Omit<React.ComponentProps<"span">, "children"> & {
  /** The words, as a plain string. They end in the surrounding text colour. */
  children: string;
  /** Colours each letter passes through, in order, as an array or a comma-separated string. */
  colors?: string | string[];
  /** Opacity of the text before it plays (0 = invisible, 0.12 = a faint outline of the line). */
  dim?: number;
  /** Time one letter takes to go through all the colours, in ms. */
  duration?: number;
  /** Time between one letter starting and the next, in ms. */
  stagger?: number;
  /** Wait before the first letter, in ms. */
  delay?: number;
  /** Easing between each colour and the next, a CSS timing function. */
  ease?: string;
  /** How much of the text must be visible to start, 0-1. */
  threshold?: number;
  /** Play once (true), or again each time the text comes back into view (false). */
  once?: boolean;
};

/**
 * Spectrum text: a faint headline that fills in letter by letter, each letter
 * passing through a few bright colours before it settles in the text colour.
 * The stagger makes that read as a wave of colour running along the line.
 * Recreated from the Beside website.
 *
 * How it works:
 * - The text is one plain string at `dim` opacity. When it scrolls into view
 *   it's split into letters, and each runs the same `color` animation,
 *   `stagger` ms after the one before.
 * - The colours are spread evenly from 20% to 80% of `duration`, and `ease`
 *   applies to each step between two colours, not to the whole run.
 * - When the last letter lands, the plain string is put back. Nothing is left
 *   split, so kerning, selection and screen readers see normal text.
 * - Letters stay inline, so the line wraps as usual and nothing moves.
 *
 * Reduced motion, or no JavaScript: the text is simply there in full colour.
 */
export function SpectrumText({
  children,
  colors = ["#498FFF", "#FF7A7A", "#FFBC74"],
  dim = 0.12,
  duration = 600,
  stagger = 25,
  delay = 0,
  ease = "ease-out",
  threshold = 0.3,
  once = true,
  className,
  style,
  ...props
}: SpectrumTextProps) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [phase, setPhase] = React.useState<"wait" | "play" | "done">("wait");
  const palette = Array.isArray(colors) ? colors.join("|") : splitColors(colors).join("|");

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && entry.intersectionRatio >= threshold) {
          const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          setPhase((p) => (p === "wait" ? (still ? "done" : "play") : p));
          if (once) observer.disconnect();
        } else if (!once && !entry.isIntersecting) {
          // Resets only when fully out of view, so it's never seen fading.
          setPhase("wait");
        }
      },
      { threshold: [0, threshold] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [threshold, once]);

  // Layout effect, so the letters are never painted before their animation has hold of them.
  React.useLayoutEffect(() => {
    if (phase !== "play" || !ref.current) return;
    const letters = Array.from(ref.current.querySelectorAll<HTMLElement>("[data-i]"));
    const stops = palette.split("|").filter(Boolean);
    const keyframes: Keyframe[] = [
      { color: dimmed(dim), offset: 0, easing: ease },
      ...stops.map((color, i) => ({
        color,
        offset: stops.length > 1 ? 0.2 + (0.6 * i) / (stops.length - 1) : 0.5,
        easing: ease,
      })),
      { color: "currentColor", offset: 1 },
    ];
    const animations = letters.map((letter) =>
      letter.animate(keyframes, {
        duration,
        delay: delay + Number(letter.dataset.i) * stagger,
        fill: "backwards",
      })
    );
    const last = animations.at(-1);
    if (last) last.onfinish = () => setPhase("done");
    return () => animations.forEach((a) => a.cancel());
  }, [phase, palette, dim, duration, stagger, delay, ease]);

  return (
    <span
      ref={ref}
      className={cn(className)}
      style={{ "--st-dim": dimmed(dim), ...style } as React.CSSProperties}
      {...props}
    >
      {/* React hoists and dedupes this, so many headlines share one copy. */}
      <style href="spectrum-text" precedence="default">
        {`@media (prefers-reduced-motion:no-preference) and (scripting:enabled){[data-spectrum=wait]{color:var(--st-dim)}}`}
      </style>
      {/* An inner span, so `currentColor` is the colour the outer one ends up with. */}
      <span data-spectrum={phase}>
        {phase === "play"
          ? splitLetters(children).map((letter, i) =>
              letter.trim() ? (
                <span key={i} data-i={i}>
                  {letter}
                </span>
              ) : (
                letter
              )
            )
          : children}
      </span>
    </span>
  );
}

/** The text colour at `dim` opacity. */
const dimmed = (dim: number) => `color-mix(in srgb, currentColor ${dim * 100}%, transparent)`;

/** Splits "red, rgb(1, 2, 3)" on the commas between colours, not the ones inside brackets. */
const splitColors = (list: string) =>
  list
    .split(/,(?![^(]*\))/)
    .map((c) => c.trim())
    .filter(Boolean);

/** Splits into letters as a reader sees them, so emoji and combined scripts stay whole. */
function splitLetters(text: string): string[] {
  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) return Array.from(text);
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment);
}
