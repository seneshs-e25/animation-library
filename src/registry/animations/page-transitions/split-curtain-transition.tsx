"use client";

import * as React from "react";
import { CoverTransition, slideTo, type CoverOptions } from "./cover-transition";

type SplitCurtainTransitionProps = CoverOptions & {
  /** Number of panels. */
  panels?: number;
  /** "columns" stand side by side, "rows" lie on top of each other. */
  layout?: "columns" | "rows";
  /** "meet": the two halves close from opposite edges and part again. "alternate": neighbours travel in opposite directions. */
  motion?: "meet" | "alternate";
  /** Delay from one panel to the next, in ms. */
  stagger?: number;
  /** Time each panel takes to close, in ms. */
  coverDuration?: number;
  /** Time each panel takes to open, in ms. */
  revealDuration?: number;
  /** Any CSS timing function. */
  coverEase?: string;
  revealEase?: string;
  /** Panel colour. */
  color?: string;
};

/**
 * Several panels close over the old page from opposite sides. The page changes
 * behind them, then they part one after another and uncover the new one in
 * sections.
 */
export function SplitCurtainTransition({
  panels = 6,
  layout = "columns",
  motion = "meet",
  stagger = 70,
  coverDuration = 600,
  revealDuration = 700,
  coverEase = "cubic-bezier(0.77, 0, 0.175, 1)",
  revealEase = "cubic-bezier(0.77, 0, 0.175, 1)",
  color = "#D9F26B",
  ...options
}: SplitCurtainTransitionProps) {
  const count = Math.max(2, Math.round(panels));
  const columns = layout === "columns";
  const size = 100 / count;

  /** Where panel `i` waits off screen. `leaving` is its way out. */
  function away(i: number, leaving: boolean) {
    if (motion === "meet") {
      // Far enough for the innermost panel of a half to clear the edge.
      const distance = Math.ceil(count / 2) * 100 + 1;
      const offset = `${i < count / 2 ? -distance : distance}%`;
      return columns ? `translate(${offset}, 0)` : `translate(0, ${offset})`;
    }
    const offset = `${(i % 2 === 0) !== leaving ? 101 : -101}%`;
    return columns ? `translate(0, ${offset})` : `translate(${offset}, 0)`;
  }

  /** Place in the queue: in "meet" the inside closes first and the outside opens first, otherwise first to last. */
  function order(i: number, leaving: boolean) {
    if (motion === "alternate") return i;
    const fromOutside = Math.min(i, count - 1 - i);
    return leaving ? fromOutside : Math.ceil(count / 2) - 1 - fromOutside;
  }

  const each = (layer: HTMLElement, run: (panel: HTMLElement, i: number) => Promise<unknown>) =>
    Promise.all(Array.from(layer.children, (panel, i) => run(panel as HTMLElement, i)));

  return (
    <CoverTransition
      {...options}
      layer={Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className="absolute"
          style={{
            background: color,
            // A pixel of overlap hides the hairline between neighbours.
            ...(columns
              ? { top: 0, bottom: 0, left: `${i * size}%`, width: `calc(${size}% + 1px)` }
              : { left: 0, right: 0, top: `${i * size}%`, height: `calc(${size}% + 1px)` }),
          }}
        />
      ))}
      cover={(layer, fresh) =>
        each(layer, (panel, i) =>
          slideTo(panel, "translate(0, 0)", {
            start: fresh ? away(i, false) : undefined,
            duration: coverDuration,
            delay: order(i, false) * stagger,
            easing: coverEase,
          }),
        )
      }
      reveal={(layer) =>
        each(layer, (panel, i) =>
          slideTo(panel, away(i, true), { duration: revealDuration, delay: order(i, true) * stagger, easing: revealEase }),
        )
      }
    />
  );
}
