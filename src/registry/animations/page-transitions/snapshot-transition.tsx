"use client";

import * as React from "react";
import { PageTransitionCore, type RouteOptions } from "./page-transition-core";

export type SnapshotOptions = RouteOptions & {
  /** Length of the transition, in ms. */
  duration?: number;
  /** Any CSS timing function. */
  ease?: string;
  /** Colour behind the two pages wherever neither covers. */
  background?: string;
  /** How long the old page may stay frozen while the new one loads, in ms. After that, the page changes without the effect. */
  maxWait?: number;
  /** Animate one element instead of the whole page: its `view-transition-name`. */
  target?: string;
};

export type PageFrames = { old?: Keyframe[]; new?: Keyframe[] };

/**
 * Shows the old and the new page at the same time, using the browser's View
 * Transitions. The browser takes a picture of the old page, the page changes,
 * and both are animated with the keyframes the component supplies.
 *
 * Browsers without View Transitions change page straight away.
 */
export function SnapshotTransition({
  frames,
  front = "new",
  blend = false,
  duration = 900,
  ease = "cubic-bezier(0.77, 0, 0.175, 1)",
  background = "#000000",
  maxWait = 3000,
  target = "root",
  ...route
}: SnapshotOptions & {
  /** Keyframes for each page, given the size of the area in px. */
  frames: (width: number, height: number) => PageFrames;
  /** The page on top. */
  front?: "old" | "new";
  /** Add the two pages' light together, so a crossfade doesn't dip in the middle. */
  blend?: boolean;
}) {
  const arrived = React.useRef<() => void>(undefined);
  const running = React.useRef<ViewTransition>(undefined);

  function start(go: () => void) {
    if (!document.startViewTransition) return go();
    running.current?.skipTransition();

    const html = document.documentElement;
    const transition = document.startViewTransition(
      () =>
        new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            transition.skipTransition();
            resolve();
          }, maxWait);
          arrived.current = () => {
            clearTimeout(timer);
            resolve();
          };
          go();
        }),
    );
    running.current = transition;
    html.dataset.pageSnapshot = "";

    transition.ready.then(
      () => {
        const area = getComputedStyle(html, `::view-transition-group(${target})`);
        const pages = frames(parseFloat(area.width) || innerWidth, parseFloat(area.height) || innerHeight);
        for (const page of ["old", "new"] as const) {
          // The page that doesn't move still gets an animation, which keeps it there until the other is done.
          html.animate(pages[page] ?? [{ opacity: 1 }, { opacity: 1 }], {
            pseudoElement: `::view-transition-${page}(${target})`,
            duration,
            easing: ease,
            fill: "both",
          });
        }
      },
      () => {}, // Skipped: the page has simply changed.
    );
    transition.finished.finally(() => {
      if (running.current !== transition) return;
      running.current = undefined;
      delete html.dataset.pageSnapshot;
    });
  }

  const on = "html[data-page-snapshot]::view-transition";
  return (
    <>
      <style>{`
${on}-group(${target}){animation:none;overflow:clip;background:${background}}
${on}-image-pair(${target}){animation:none}
${on}-old(${target}),${on}-new(${target}){animation:none;width:100%;height:100%;mix-blend-mode:${blend ? "plus-lighter" : "normal"}}
${on}-${front}(${target}){z-index:1}
${target === "root" ? "" : `${on}-old(root){display:none}${on}-new(root){animation:none}`}
`}</style>
      <PageTransitionCore {...route} start={start} onArrive={() => arrived.current?.()} />
    </>
  );
}

/** Keyframes along a path that isn't a straight line, such as an arc. `at` gets the progress, 0 to 1. */
export const sample = (at: (progress: number) => Keyframe, steps = 32) => Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
