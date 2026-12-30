"use client";

import * as React from "react";
import { CoverTransition, slideTo, type CoverOptions } from "./cover-transition";

export type CurtainEdge = "bottom" | "top" | "left" | "right";

type CurtainTransitionProps = CoverOptions & {
  /** Edge the curtain comes in from. */
  from?: CurtainEdge;
  /** "through" carries on and leaves by the opposite edge. "back" returns the way it came. */
  exit?: "through" | "back";
  /** Time to cover the old page, in ms. */
  coverDuration?: number;
  /** Time to uncover the new page, in ms. */
  revealDuration?: number;
  /** Any CSS timing function. */
  coverEase?: string;
  revealEase?: string;
  /** Curtain colour. */
  color?: string;
  /** Shown in the middle of the curtain, such as a logo. Decorative: hidden from screen readers. */
  mark?: React.ReactNode;
};

const OFFSCREEN: Record<CurtainEdge, string> = {
  bottom: "translate(0, 101%)",
  top: "translate(0, -101%)",
  left: "translate(-101%, 0)",
  right: "translate(101%, 0)",
};
const OPPOSITE: Record<CurtainEdge, CurtainEdge> = { bottom: "top", top: "bottom", left: "right", right: "left" };

/**
 * A solid panel slides in from one edge and covers the old page. The page
 * changes underneath, then the panel slides away to uncover the new one.
 */
export function CurtainTransition({
  from = "bottom",
  exit = "through",
  coverDuration = 600,
  revealDuration = 700,
  coverEase = "cubic-bezier(0.77, 0, 0.175, 1)",
  revealEase = "cubic-bezier(0.77, 0, 0.175, 1)",
  color = "#D9F26B",
  mark,
  ...options
}: CurtainTransitionProps) {
  const panel = (layer: HTMLElement) => layer.firstElementChild as HTMLElement;

  return (
    <CoverTransition
      {...options}
      layer={
        <div className="grid size-full place-items-center" style={{ background: color }}>
          {mark}
        </div>
      }
      cover={(layer, fresh) =>
        slideTo(panel(layer), "translate(0, 0)", { start: fresh ? OFFSCREEN[from] : undefined, duration: coverDuration, easing: coverEase })
      }
      reveal={(layer) =>
        slideTo(panel(layer), OFFSCREEN[exit === "through" ? OPPOSITE[from] : from], { duration: revealDuration, easing: revealEase })
      }
    />
  );
}
