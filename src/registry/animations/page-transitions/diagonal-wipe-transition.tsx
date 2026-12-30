"use client";

import { SnapshotTransition, type SnapshotOptions } from "./snapshot-transition";

type DiagonalWipeTransitionProps = SnapshotOptions & {
  /** Way the edge travels, in degrees clockwise from the top. 90 = left to right. */
  angle?: number;
  /** How far the old page drifts along with the edge, in px. */
  drift?: number;
};

/** A slanted edge crosses the screen, with the old page ahead of it and the new page behind. */
export function DiagonalWipeTransition({ angle = 115, drift = 120, duration = 1000, ...options }: DiagonalWipeTransitionProps) {
  return (
    <SnapshotTransition
      {...options}
      duration={duration}
      frames={(width, height) => {
        const turn = (angle * Math.PI) / 180;
        const [dx, dy] = [Math.sin(turn), -Math.cos(turn)];
        // Distance from the centre at which a line at this angle just clears the corners.
        const reach = (Math.abs(dx) * width + Math.abs(dy) * height) / 2 + 1;
        const side = width + height;
        const corner = (along: number, across: number) =>
          `${(width / 2 + dx * along - dy * across).toFixed(2)}px ${(height / 2 + dy * along + dx * across).toFixed(2)}px`;
        const behind = (edge: number) => ({
          clipPath: `polygon(${corner(-side, -side)}, ${corner(-side, side)}, ${corner(edge, side)}, ${corner(edge, -side)})`,
        });
        return {
          old: [{ transform: "translate(0px, 0px)" }, { transform: `translate(${dx * drift}px, ${dy * drift}px)` }],
          new: [behind(-reach), behind(reach)],
        };
      }}
    />
  );
}
