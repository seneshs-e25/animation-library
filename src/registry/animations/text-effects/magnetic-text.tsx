"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type MagneticTextProps = Omit<React.ComponentProps<"span">, "children"> & {
  /** The words, as a plain string. */
  children: string;
  /** Colour the letters take on as the pointer gets close. The rest stay in the text colour. */
  color?: string;
  /** How strongly letters lean towards the pointer, 0-100. Also sets how much they grow. */
  pull?: number;
  /** Distance from the pointer, in px, within which letters react. */
  reach?: number;
  /** Most a letter turns, in degrees, when the pointer is beside it. */
  tilt?: number;
  /** Spring stiffness. Higher follows the pointer faster. */
  stiffness?: number;
  /** Spring damping. Lower wobbles more before it settles. */
  damping?: number;
  /**
   * Where the pointer is tracked: "parent" (the element around the text, the
   * default), "self" (only over the text), or a CSS selector for an ancestor,
   * such as "section", so the whole hero counts.
   */
  area?: string;
};

type Letter = { cx: number; cy: number; x: number; y: number; r: number; s: number; k: number; vx: number; vy: number; vr: number; vs: number; vk: number };

/**
 * Magnetic text: letters near the pointer lean towards it, turn a little, grow
 * slightly and take on an accent colour, each on its own spring, so a wave of
 * letters follows the pointer across the headline. Recreated from the Pop Site
 * website.
 *
 * How it works:
 * - The text is split into letters, each an inline-block inside a no-wrap
 *   word, so words never break. Screen readers get the plain string instead.
 * - Each letter's pull falls off smoothly with its distance from the pointer,
 *   reaching zero at `reach`. It moves a quarter as far sideways as up and down.
 * - Position, angle, size and colour each follow their target on a spring
 *   (`stiffness`, `damping`), drawn every frame only while something moves.
 *
 * Touch, reduced motion and no JavaScript: no movement. Under reduced motion
 * the colour still follows a mouse, without a spring.
 */
export function MagneticText({
  children,
  color = "#3B82F6",
  pull = 50,
  reach = 220,
  tilt = 10,
  stiffness = 380,
  damping = 26,
  area = "parent",
  className,
  style,
  ...props
}: MagneticTextProps) {
  const ref = React.useRef<HTMLSpanElement>(null);
  // Read through a ref, so changing a value doesn't restart the springs.
  const settings = React.useRef({ pull, reach, tilt, stiffness, damping });
  React.useEffect(() => {
    settings.current = { pull, reach, tilt, stiffness, damping };
  }, [pull, reach, tilt, stiffness, damping]);

  React.useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const field =
      area === "self" ? root : area === "parent" ? root.parentElement ?? root : root.closest<HTMLElement>(area) ?? root.parentElement ?? root;
    const els = Array.from(root.querySelectorAll<HTMLElement>("[data-mt]"));
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const state: Letter[] = els.map(() => ({ cx: 0, cy: 0, x: 0, y: 0, r: 0, s: 1, k: 0, vx: 0, vy: 0, vr: 0, vs: 0, vk: 0 }));
    let pointer: { x: number; y: number } | null = null;
    let frame = 0;
    let last = 0;

    // Centres relative to the root, from the layout, so the letters' own transforms don't count.
    const measure = () =>
      els.forEach((el, i) => {
        state[i].cx = el.offsetLeft + el.offsetWidth / 2;
        state[i].cy = el.offsetTop + el.offsetHeight / 2;
      });
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(root);
    document.fonts?.ready.then(measure);

    const draw = (i: number) => {
      const l = state[i];
      const el = els[i];
      if (!still) el.style.transform = `translate(${l.x.toFixed(2)}px, ${l.y.toFixed(2)}px) rotate(${l.r.toFixed(2)}deg) scale(${l.s.toFixed(4)})`;
      el.style.setProperty("--mt-k", `${(100 * Math.min(1, Math.max(0, l.k))).toFixed(1)}%`);
    };

    const tick = (now: number) => {
      // Capped, so a dropped frame or a background tab can't fling the letters.
      const dt = Math.min(0.032, (now - (last || now)) / 1000 || 1 / 60);
      last = now;
      const { pull, reach, tilt, stiffness, damping } = settings.current;
      let moving = false;
      state.forEach((l, i) => {
        let tx = 0, ty = 0, tr = 0, ts = 1, tk = 0;
        if (pointer) {
          const dx = pointer.x - l.cx;
          const dy = pointer.y - l.cy;
          const t = Math.max(0, 1 - Math.hypot(dx, dy) / reach);
          const f = t * t * (3 - 2 * t);
          const p = (pull / 100) * 0.5;
          tx = dx * p * 0.25 * f;
          ty = dy * p * f;
          tr = tilt * Math.max(-1, Math.min(1, dx / (reach / 2))) * f;
          ts = 1 + (pull / 100) * 0.09 * f;
          tk = f;
        }
        if (still) {
          l.k = tk;
        } else {
          // Three small steps per frame keep a stiff spring stable.
          const h = dt / 3;
          for (let n = 0; n < 3; n++) {
            l.vx += (stiffness * (tx - l.x) - damping * l.vx) * h; l.x += l.vx * h;
            l.vy += (stiffness * (ty - l.y) - damping * l.vy) * h; l.y += l.vy * h;
            l.vr += (stiffness * (tr - l.r) - damping * l.vr) * h; l.r += l.vr * h;
            l.vs += (stiffness * (ts - l.s) - damping * l.vs) * h; l.s += l.vs * h;
            l.vk += (stiffness * (tk - l.k) - damping * l.vk) * h; l.k += l.vk * h;
          }
          const far = Math.abs(tx - l.x) + Math.abs(ty - l.y) + Math.abs(tr - l.r) > 0.02 || Math.abs(ts - l.s) + Math.abs(tk - l.k) > 0.001;
          if (far || Math.abs(l.vx) + Math.abs(l.vy) + Math.abs(l.vr) > 0.02) moving = true;
          else Object.assign(l, { x: tx, y: ty, r: tr, s: ts, k: tk, vx: 0, vy: 0, vr: 0, vs: 0, vk: 0 });
        }
        draw(i);
      });
      frame = moving ? requestAnimationFrame(tick) : 0;
      if (!frame) last = 0;
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };

    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      // offsetLeft/Top count from the root's first line box, which for a
      // centred, wrapped headline isn't the left edge of the whole block.
      const box = root.getClientRects()[0] ?? root.getBoundingClientRect();
      pointer = { x: e.clientX - box.left, y: e.clientY - box.top };
      wake();
    };
    const leave = () => {
      pointer = null;
      wake();
    };
    field.addEventListener("pointermove", move);
    field.addEventListener("pointerleave", leave);
    field.addEventListener("pointercancel", leave);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      field.removeEventListener("pointermove", move);
      field.removeEventListener("pointerleave", leave);
      field.removeEventListener("pointercancel", leave);
    };
  }, [children, area]);

  const words = children.split(" ");
  return (
    <span
      ref={ref}
      className={cn("relative inline select-none", className)}
      style={{ "--mt-color": color, ...style } as React.CSSProperties}
      {...props}
    >
      <span className="sr-only">{children}</span>
      {words.map((word, w) => (
        <React.Fragment key={w}>
          <span aria-hidden="true" className="inline-block whitespace-nowrap">
            {splitLetters(word).map((letter, i) => (
              <span
                key={i}
                data-mt=""
                className="inline-block origin-[50%_60%] text-[color-mix(in_srgb,var(--mt-color)_var(--mt-k,0%),currentColor)]"
              >
                {letter}
              </span>
            ))}
          </span>
          {w < words.length - 1 && " "}
        </React.Fragment>
      ))}
    </span>
  );
}

/** Splits into letters as a reader sees them, so emoji and combined scripts stay whole. */
function splitLetters(text: string): string[] {
  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) return Array.from(text);
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment);
}
