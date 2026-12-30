"use client";

import { sample, SnapshotTransition, type SnapshotOptions } from "./snapshot-transition";

type PerspectivePushTransitionProps = SnapshotOptions & {
  /** Side the old page steps to on its way back. The new page comes forward from the other side. */
  direction?: "left" | "right";
  /** How far back the pages go, in px. */
  depth?: number;
  /** Viewing distance, in px. Smaller = stronger perspective. */
  perspective?: number;
  /** How far the pages step aside to pass each other, in % of the width. */
  spread?: number;
  /** How far they turn as they pass, in degrees. */
  tilt?: number;
  /** How dark a page gets at the back (0–1). */
  shade?: number;
};

/** The old page moves back into the distance while the new page comes forward past it and fills the screen. */
export function PerspectivePushTransition({
  direction = "left",
  depth = 900,
  perspective = 1400,
  spread = 45,
  tilt = 18,
  shade = 0.6,
  duration = 1200,
  ...options
}: PerspectivePushTransitionProps) {
  const sign = direction === "left" ? -1 : 1;
  /** `back` is how far away the page is: 0 = filling the screen, 1 = at the back. */
  const page = (back: number, side: number, zIndex: number) => {
    const aside = Math.sin(back * Math.PI);
    return {
      transform: `perspective(${perspective}px) translate3d(${side * spread * aside}%, 0px, ${-depth * back}px) rotateY(${-side * tilt * aside}deg)`,
      filter: `brightness(${1 - shade * back})`,
      zIndex,
    };
  };
  return (
    <SnapshotTransition
      {...options}
      duration={duration}
      frames={() => ({
        // They swap places at the halfway point, where both are equally far away.
        old: sample((p) => page(p, sign, p < 0.5 ? 2 : 0)),
        new: sample((p) => page(1 - p, -sign, 1)),
      })}
    />
  );
}
