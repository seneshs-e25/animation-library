"use client";

import * as React from "react";
import { CoverTransition, type CoverOptions } from "./cover-transition";

export type PixelOrder = "random" | "right" | "left" | "down" | "up" | "centre";

type PixelTransitionProps = CoverOptions & {
  /** Size of a pixel, in px. */
  pixelSize?: number;
  /** Which pixels go first: scattered, a sweep in one direction, or outwards from the centre. */
  order?: PixelOrder;
  /** How ragged a sweep is: 0 = straight edge, 1 = almost scattered. No effect on "random". */
  scatter?: number;
  /** Time until every pixel is in, in ms. */
  coverDuration?: number;
  /** Time until every pixel is gone, in ms. */
  revealDuration?: number;
  /** Time one pixel takes to grow, in ms. 0 = it snaps on. */
  pixelDuration?: number;
  /** Pixel colour. */
  color?: string;
};

type Grid = { columns: number; rows: number; delay: Float32Array; size: Float32Array };

/**
 * Pixels fill in over the old page until it's covered. The page changes behind
 * them, then they clear in the same order and uncover the new one. Drawn on one
 * canvas, so thousands of pixels cost no more than a few.
 */
export function PixelTransition({
  pixelSize = 56,
  order = "random",
  scatter = 0.35,
  coverDuration = 700,
  revealDuration = 700,
  pixelDuration = 160,
  color = "#D9F26B",
  ...options
}: PixelTransitionProps) {
  const grid = React.useRef<Grid>(undefined);
  const frame = React.useRef(0);
  React.useEffect(() => () => cancelAnimationFrame(frame.current), []);

  function prepare(canvas: HTMLCanvasElement) {
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(canvas.clientWidth * ratio);
    canvas.height = Math.round(canvas.clientHeight * ratio);
    const columns = Math.max(1, Math.round(canvas.clientWidth / pixelSize));
    const rows = Math.max(1, Math.round(canvas.clientHeight / pixelSize));
    const delay = new Float32Array(columns * rows);
    let last = 0;
    for (let i = 0; i < delay.length; i++) {
      const x = ((i % columns) + 0.5) / columns;
      const y = (Math.floor(i / columns) + 0.5) / rows;
      const sweep = { random: 0, right: x, left: 1 - x, down: y, up: 1 - y, centre: Math.hypot(x - 0.5, y - 0.5) * Math.SQRT2 }[order];
      delay[i] = order === "random" ? Math.random() : sweep * (1 - scatter) + Math.random() * scatter;
      last = Math.max(last, delay[i]);
    }
    // Stretch, so the last pixel always uses the whole time.
    for (let i = 0; i < delay.length; i++) delay[i] /= last || 1;
    grid.current = { columns, rows, delay, size: new Float32Array(delay.length) };
  }

  /** Grows or shrinks every pixel from the size it has now to `to` (0 or 1). */
  function run(canvas: HTMLCanvasElement, to: number, duration: number) {
    const ctx = canvas.getContext("2d");
    const g = grid.current;
    if (!ctx || !g) return Promise.resolve();
    cancelAnimationFrame(frame.current);

    const { width, height } = canvas;
    const { columns, rows, delay, size } = g;
    const from = size.slice();
    const own = Math.min(pixelDuration, duration);
    const wait = duration - own;
    const edgeX = (n: number) => Math.round((n * width) / columns);
    const edgeY = (n: number) => Math.round((n * height) / rows);

    return new Promise<void>((resolve) => {
      let began = 0;
      const draw = (now: number) => {
        began ||= now;
        const time = now - began;
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = color;
        for (let i = 0; i < size.length; i++) {
          const t = time - delay[i] * wait;
          const p = t < 0 ? 0 : own ? Math.min(1, t / own) : 1;
          const s = (size[i] = from[i] + (to - from[i]) * (1 - (1 - p) ** 3));
          if (s <= 0) continue;
          const column = i % columns;
          const row = Math.floor(i / columns);
          // Whole-pixel edges shared by neighbours, so a full grid has no seams.
          const x = edgeX(column);
          const y = edgeY(row);
          const w = edgeX(column + 1) - x;
          const h = edgeY(row + 1) - y;
          ctx.fillRect(x + (w * (1 - s)) / 2, y + (h * (1 - s)) / 2, w * s, h * s);
        }
        if (time < duration) frame.current = requestAnimationFrame(draw);
        else resolve();
      };
      frame.current = requestAnimationFrame(draw);
    });
  }

  const canvasIn = (layer: HTMLElement) => layer.firstElementChild as HTMLCanvasElement;

  return (
    <CoverTransition
      {...options}
      layer={<canvas className="block size-full" />}
      cover={(layer, fresh) => {
        if (fresh) prepare(canvasIn(layer));
        return run(canvasIn(layer), 1, coverDuration);
      }}
      reveal={(layer) => run(canvasIn(layer), 0, revealDuration)}
    />
  );
}
