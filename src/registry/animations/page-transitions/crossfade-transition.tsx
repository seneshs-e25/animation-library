"use client";

import { SnapshotTransition, type SnapshotOptions } from "./snapshot-transition";

type CrossfadeTransitionProps = SnapshotOptions & {
  /** Blur in the middle of the fade, in px. 0 = none. */
  blur?: number;
  /** Zoom of the page that's fading, 1 = none. The old page grows to it, the new page settles from it. */
  zoom?: number;
};

/** The old page fades out while the new page fades in, with an optional blur and slow zoom for a cinematic feel. */
export function CrossfadeTransition({
  blur = 12,
  zoom = 1.06,
  duration = 900,
  ease = "cubic-bezier(0.65, 0, 0.35, 1)",
  ...options
}: CrossfadeTransitionProps) {
  const shown = { opacity: 1, filter: "blur(0px)", transform: "scale(1)" };
  const faded = { opacity: 0, filter: `blur(${blur}px)`, transform: `scale(${zoom})` };
  return (
    <SnapshotTransition {...options} duration={duration} ease={ease} blend frames={() => ({ old: [shown, faded], new: [faded, shown] })} />
  );
}
