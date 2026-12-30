"use client";

import { sample, SnapshotTransition, type SnapshotOptions } from "./snapshot-transition";

type CubeTransitionProps = SnapshotOptions & {
  /** Way the cube turns. "left" brings the new page in from the right. */
  direction?: "left" | "right" | "up" | "down";
  /** Viewing distance, in px. Smaller = stronger perspective. */
  perspective?: number;
  /** How far the cube moves back halfway through, in % of its depth, so its edge doesn't swing out of view. */
  pullBack?: number;
  /** How dark a face gets as it turns away (0–1). */
  shade?: number;
};

/** The two pages are neighbouring faces of a cube, which turns to bring the new one to the front. */
export function CubeTransition({
  direction = "left",
  perspective = 1600,
  pullBack = 50,
  shade = 0.5,
  duration = 1100,
  ...options
}: CubeTransitionProps) {
  return (
    <SnapshotTransition
      {...options}
      duration={duration}
      frames={(width, height) => {
        const sideways = direction === "left" || direction === "right";
        const half = (sideways ? width : height) / 2;
        const axis = sideways ? "rotateY" : "rotateX";
        const sign = direction === "left" || direction === "down" ? -1 : 1;
        const face = (angle: number, p: number) => ({
          transform: `perspective(${perspective}px) translateZ(${-half - ((half * 2 * pullBack) / 100) * Math.sin(p * Math.PI)}px) ${axis}(${angle}deg) translateZ(${half}px)`,
          filter: `brightness(${1 - (shade * Math.abs(angle)) / 90})`,
          backfaceVisibility: "hidden" as const,
        });
        return {
          old: sample((p) => face(sign * 90 * p, p)),
          new: sample((p) => face(sign * 90 * (p - 1), p)),
        };
      }}
    />
  );
}
