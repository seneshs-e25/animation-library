"use client";

import * as React from "react";
import { PageTransitionCore, type RouteOptions } from "./page-transition-core";

/** covering: closing over the old page. swapping: fully covered, waiting for the new page. revealing: opening again. */
export type CoverPhase = "idle" | "covering" | "swapping" | "revealing";

export type CoverOptions = RouteOptions & {
  /** Shortest time it stays fully covered once the new page is there, in ms. */
  holdDuration?: number;
  /** If the new page still isn't there after this long, it opens anyway, in ms. */
  maxWait?: number;
  /** Called as it moves on, e.g. to start a page's entrance on "revealing". */
  onPhaseChange?: (phase: CoverPhase) => void;
};

/**
 * Covers the old page, changes the page out of sight, then uncovers the new
 * one. The component using it decides what the cover looks like.
 */
export function CoverTransition({
  layer,
  cover,
  reveal,
  holdDuration = 100,
  maxWait = 8000,
  onPhaseChange,
  ...route
}: CoverOptions & {
  /** What covers the page. It fills the viewport and is hidden when idle. */
  layer: React.ReactNode;
  /** Closes the layer. `fresh` is false when it's still partly closed from the last change. */
  cover: (layer: HTMLDivElement, fresh: boolean) => Promise<unknown>;
  /** Opens the layer again. */
  reveal: (layer: HTMLDivElement) => Promise<unknown>;
}) {
  const layerRef = React.useRef<HTMLDivElement>(null);
  const phase = React.useRef<CoverPhase>("idle");
  const pending = React.useRef<() => void>(undefined);
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Goes up with each new movement, so an interrupted one can't finish the job. */
  const turn = React.useRef(0);

  function setPhase(next: CoverPhase) {
    phase.current = next;
    onPhaseChange?.(next);
  }

  async function open() {
    clearTimeout(timer.current);
    const el = layerRef.current;
    if (!el) return;
    const mine = ++turn.current;
    setPhase("revealing");
    await reveal(el).catch(() => {});
    if (mine !== turn.current) return;
    el.style.visibility = "hidden";
    setPhase("idle");
  }

  async function start(go: () => void) {
    const el = layerRef.current;
    if (!el) return go();
    pending.current = go;
    // Already closing: it simply opens on the latest link instead.
    if (phase.current === "covering") return;
    if (phase.current === "swapping") return go();

    const fresh = phase.current === "idle";
    const mine = ++turn.current;
    setPhase("covering");
    el.style.visibility = "visible";
    await cover(el, fresh).catch(() => {});
    if (mine !== turn.current) return;
    setPhase("swapping");
    timer.current = setTimeout(() => latestOpen.current(), maxWait);
    pending.current?.();
  }

  const latestOpen = React.useRef(open);
  React.useEffect(() => {
    latestOpen.current = open;
  });
  React.useEffect(
    () => () => {
      turn.current++;
      phase.current = "idle";
      clearTimeout(timer.current);
    },
    [],
  );

  return (
    <>
      <PageTransitionCore
        {...route}
        start={start}
        onArrive={() => {
          if (phase.current !== "swapping") return;
          clearTimeout(timer.current);
          timer.current = setTimeout(() => latestOpen.current(), holdDuration);
        }}
      />
      <div ref={layerRef} aria-hidden data-page-cover className="fixed inset-0 z-[1000] overflow-clip" style={{ visibility: "hidden" }}>
        {layer}
      </div>
    </>
  );
}

/** Slides an element from wherever it is now (or from `start`), so a new click never makes it jump. */
export function slideTo(el: HTMLElement, to: string, options: { start?: string; duration: number; delay?: number; easing: string }) {
  const start = options.start ?? getComputedStyle(el).transform;
  el.getAnimations().forEach((a) => a.cancel());
  el.style.transform = to;
  const { duration, delay = 0, easing } = options;
  return el.animate([{ transform: start }, { transform: to }], { duration, delay, easing, fill: "backwards" }).finished;
}
