"use client";

import { sample, SnapshotTransition, type SnapshotOptions } from "./snapshot-transition";

type IrisTransitionProps = SnapshotOptions & {
  /** "open": the new page grows out of the aperture. "close": the old page shrinks into it. */
  mode?: "open" | "close";
  /** Sides of the aperture, like a camera's blades. 0 = a circle. */
  blades?: number;
  /** How far the blades turn on the way, in degrees. No effect on a circle. */
  twist?: number;
  /** Centre of the aperture, in % of the page. */
  originX?: number;
  originY?: number;
};

/** A camera aperture opens on the new page, or closes on the old one, around a point you choose. */
export function IrisTransition({
  mode = "open",
  blades = 8,
  twist = 60,
  originX = 50,
  originY = 50,
  duration = 1000,
  ...options
}: IrisTransitionProps) {
  const opening = mode === "open";

  function aperture(width: number, height: number) {
    const x = (width * originX) / 100;
    const y = (height * originY) / 100;
    const farthest = Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) + 2;
    if (blades < 3) {
      const at = (r: number) => ({ clipPath: `circle(${r}px at ${x}px ${y}px)` });
      return [at(0), at(farthest)];
    }
    // A polygon's flat sides are nearer than its corners, so it has to grow a little further.
    const full = farthest / Math.cos(Math.PI / blades);
    return sample((p) => {
      const points = Array.from({ length: blades }, (_, i) => {
        const angle = ((i + 0.5) / blades) * 2 * Math.PI - ((1 - p) * twist * Math.PI) / 180;
        return `${(x + Math.cos(angle) * full * p).toFixed(2)}px ${(y + Math.sin(angle) * full * p).toFixed(2)}px`;
      });
      return { clipPath: `polygon(${points.join(", ")})` };
    });
  }

  return (
    <SnapshotTransition
      {...options}
      duration={duration}
      front={opening ? "new" : "old"}
      frames={(width, height) => {
        const shape = aperture(width, height);
        return opening ? { new: shape } : { old: shape.reverse() };
      }}
    />
  );
}
