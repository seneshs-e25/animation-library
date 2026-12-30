"use client";

import { SnapshotTransition, type SnapshotOptions } from "./snapshot-transition";

type SlideTransitionProps = SnapshotOptions & {
  /** Way the pages travel. "left" brings the new page in from the right. */
  direction?: "left" | "right";
  /** Space between the two pages, in px. */
  gap?: number;
  /** How far the old page travels, in % of the width. Below 100 the new page slides over it. */
  oldTravel?: number;
};

/** The old page slides out of one side while the new page follows it in from the other, like two frames on a strip. */
export function SlideTransition({ direction = "left", gap = 0, oldTravel = 100, duration = 800, ...options }: SlideTransitionProps) {
  const sign = direction === "left" ? -1 : 1;
  return (
    <SnapshotTransition
      {...options}
      duration={duration}
      frames={(width) => ({
        old: [{ transform: "translateX(0px)" }, { transform: `translateX(${(sign * (width + gap) * oldTravel) / 100}px)` }],
        new: [{ transform: `translateX(${-sign * (width + gap)}px)` }, { transform: "translateX(0px)" }],
      })}
    />
  );
}
