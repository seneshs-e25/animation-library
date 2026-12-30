"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export type ScrollMaskVariant = "iris" | "wipe" | "curtain" | "slats" | "grid" | "type";

type ScrollMaskProps = Omit<React.ComponentProps<"section">, "children"> & {
  /** The photo behind the mask. */
  src: string;
  /** Describe the photo, or pass "" if it's decorative. */
  alt: string;
  /** Shape of the opening. */
  variant?: ScrollMaskVariant;
  /** Content centred over the photo, such as a heading. */
  children?: React.ReactNode;
  /** Fade the content in as the photo opens. false = always visible. */
  revealContent?: boolean;
  /** "type" only: the word the photo shows through. */
  word?: string;
  /** How open it is before scrolling (0–1). For "type", how large the word starts. */
  initial?: number;
  /** Softness of the edge, in % of the sweep. "iris", "wipe" and "curtain" only. */
  feather?: number;
  /** "slats" and "grid": how far the farthest piece lags behind the nearest (0–2). */
  stagger?: number;
  /** "slats" and "grid": number of columns. Grid cells are roughly square. */
  columns?: number;
  /** Where the opening starts, in %. Used by "iris", "grid" and, across only, "slats". */
  originX?: number;
  originY?: number;
  /** "wipe" only: direction in degrees, clockwise from the top. */
  angle?: number;
  /** How far the photo is zoomed in at the start. It settles to 1. */
  zoom?: number;
  /** How the photo fits its frame. */
  fit?: "cover" | "contain";
  /** Corner radius of the frame, in px. */
  radius?: number;
  /** Space around the frame, in px. Smaller on narrow screens. */
  padding?: number;
  /** Black layer over the photo, so the content stays readable (0–1). */
  overlay?: number;
  /** Colour around the photo. Any CSS colour, or "transparent". */
  background?: string;
  /** Scroll it takes to open, in viewport heights. */
  scrollLength?: number;
  /** How long it then stays pinned fully open, in viewport heights. */
  holdLength?: number;
  /** How quickly it catches up with the scroll, per 60fps frame (0–1). 1 = no lag. */
  smoothing?: number;
  /** Distance from the top of the viewport where it pins, in px (a fixed header's height). */
  stickyTop?: number;
};

/** Progress over which the content fades in. */
const CONTENT_FROM = 0.55;
const CONTENT_SPAN = 0.35;
/** Font size the "type" word is measured at. It's scaled from there. */
const TYPE_SIZE = 100;

/**
 * Scroll mask: the section pins and a photo is revealed through a growing
 * opening as you scroll: a soft circle, a wipe, a curtain, slats, a grid or
 * the letters of a word. Modelled on the look of React Bits Pro's Scroll Mask;
 * the code is our own.
 *
 * How it works: the photo is a normal <img> at its final size. Soft shapes are
 * a CSS gradient mask, hard ones a clip-path. Scroll progress is written to
 * CSS variables in one requestAnimationFrame loop that stops once settled;
 * React never re-renders on scroll. Works in any scroll container.
 *
 * Under reduced motion nothing pins: it's the full photo with its content.
 */
export function ScrollMask({
  src,
  alt,
  variant = "iris",
  children,
  revealContent = true,
  word = "SCROLL",
  initial = 0.32,
  feather = 14,
  stagger = 0.55,
  columns = 9,
  originX = 50,
  originY = 50,
  angle = 108,
  zoom = 1.14,
  fit = "cover",
  radius = 18,
  padding = 32,
  overlay = 0.12,
  background = "#0A0A0A",
  scrollLength = 1.4,
  holdLength = 0.3,
  smoothing = 0.14,
  stickyTop = 0,
  className,
  style,
  ...props
}: ScrollMaskProps) {
  const trackRef = React.useRef<HTMLDivElement>(null);
  const stageRef = React.useRef<HTMLDivElement>(null);
  const photoRef = React.useRef<HTMLDivElement>(null);
  const textRef = React.useRef<SVGTextElement>(null);
  const updateRef = React.useRef<() => void>(() => {});
  const clipId = `scroll-mask-${React.useId().replace(/[^\w-]/g, "")}`;

  // Latest settings, read inside the loop without restarting it.
  const latest: Settings = {
    variant, word, initial, feather, stagger, columns, originX, originY, angle, zoom, scrollLength, smoothing, stickyTop,
  };
  const settings = React.useRef(latest);
  React.useEffect(() => {
    settings.current = latest;
    updateRef.current();
  });

  React.useEffect(() => {
    const track = trackRef.current;
    const stage = stageRef.current;
    const photo = photoRef.current;
    if (!track || !stage || !photo) return;
    const scroller = scrollParent(track);
    let frame = 0;
    let last = 0;
    let current = -1; // -1 = not placed yet, so the first frame doesn't animate
    let ink: Ink | null = null;
    let inkWord = "";

    const paint = (t: number) => {
      const s = settings.current;
      const width = photo.clientWidth;
      const height = photo.clientHeight;
      const open = mix(clamp(s.initial), 1, t);
      let mask = "none";
      let clip = "none";

      if (t < 1) {
        if (s.variant === "slats" || s.variant === "grid") clip = piecesPath(s, open, width, height);
        else if (s.variant === "type") {
          const text = textRef.current;
          if (text) {
            if (!ink || inkWord !== s.word) {
              ink = measureInk(text, s.word);
              inkWord = s.word;
            }
            if (ink) {
              text.setAttribute("transform", typeTransform(ink, s, t, width, height));
              clip = `url("#${clipId}")`;
            }
          }
        } else mask = softMask(s, open);
      }

      stage.style.setProperty("--sm-mask", mask);
      stage.style.setProperty("--sm-clip", clip);
      stage.style.setProperty("--sm-zoom", mix(s.zoom, 1, t).toFixed(4));
      stage.style.setProperty("--sm-content", clamp((t - CONTENT_FROM) / CONTENT_SPAN).toFixed(3));
    };

    const tick = (now: number) => {
      frame = 0;
      const s = settings.current;
      const dt = last ? Math.min(now - last, 100) : 16.67;
      last = now;

      const viewportTop = scroller ? scroller.getBoundingClientRect().top : 0;
      const top = track.getBoundingClientRect().top - viewportTop;
      const target = clamp((s.stickyTop - top) / Math.max(stage.clientHeight * s.scrollLength, 1));
      if (current < 0) current = target;
      current += (target - current) * (1 - Math.pow(1 - s.smoothing, dt / 16.67));
      const settled = Math.abs(target - current) < 0.0004;
      if (settled) current = target;
      paint(current);

      if (!settled) frame = requestAnimationFrame(tick);
      else last = 0;
    };

    function request() {
      if (!frame) frame = requestAnimationFrame(tick);
    }

    const measure = () => {
      if (scroller) track.style.setProperty("--sm-viewport", `${scroller.clientHeight}px`);
      request();
    };

    updateRef.current = () => {
      if (current >= 0) paint(current); // before the browser paints the new props
      request();
    };
    const target = scroller ?? window;
    const observer = new ResizeObserver(measure);
    observer.observe(photo);
    if (scroller) observer.observe(scroller);
    target.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", measure);
    // The word is measured in the site's font, which may arrive later.
    let gone = false;
    document.fonts?.ready.then(() => {
      if (gone) return;
      ink = null;
      request();
    });
    measure();
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      target.removeEventListener("scroll", request);
      window.removeEventListener("resize", measure);
      updateRef.current = () => {};
    };
  }, [clipId]);

  const soft = variant === "iris" || variant === "wipe" || variant === "curtain";

  return (
    <section
      className={cn("@container relative w-full bg-(--sm-bg)", className)}
      style={
        {
          "--sm-bg": background,
          "--sm-top": `${stickyTop}px`,
          "--sm-length": scrollLength + holdLength,
          ...style,
        } as React.CSSProperties
      }
      {...props}
    >
      <div
        ref={trackRef}
        className={cn(
          "relative [--sm-stage:calc(var(--sm-viewport,100svh)-var(--sm-top))]",
          "motion-safe:h-[calc(var(--sm-stage)*(1+var(--sm-length)))]"
        )}
      >
        <div
          ref={stageRef}
          className="relative h-(--sm-stage) motion-safe:sticky motion-safe:top-(--sm-top)"
          // First-paint values; the loop replaces them. Hard shapes need measuring, so they start closed.
          style={
            {
              "--sm-mask": soft ? softMask(latest, clamp(initial)) : "none",
              "--sm-clip": soft ? "none" : "inset(50%)",
              "--sm-zoom": zoom,
              "--sm-content": 0,
            } as React.CSSProperties
          }
        >
          <div className="absolute" style={{ inset: `min(${padding}px, 5cqw)` }}>
            <div
              ref={photoRef}
              className="absolute inset-0 overflow-hidden motion-safe:[clip-path:var(--sm-clip)] motion-safe:[mask-image:var(--sm-mask)]"
              style={{ borderRadius: radius }}
            >
              {/* A plain <img> keeps the file portable; swap in the site's Image component if it has one. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={src}
                alt={alt}
                className="absolute inset-0 size-full motion-safe:[transform:scale(var(--sm-zoom))]"
                style={{ objectFit: fit }}
              />
              <div aria-hidden className="absolute inset-0 bg-black" style={{ opacity: overlay }} />
            </div>
            {variant === "type" && (
              <>
                <span className="sr-only">{word}</span>
                <svg aria-hidden width="0" height="0" className="absolute font-black">
                  <clipPath id={clipId} clipPathUnits="userSpaceOnUse">
                    <text ref={textRef} style={{ fontSize: TYPE_SIZE, letterSpacing: 0 }}>
                      {word}
                    </text>
                  </clipPath>
                </svg>
              </>
            )}
            {children != null && (
              <div
                className={cn(
                  "absolute inset-0 grid place-items-center p-6 text-center text-white",
                  // Tabbing to a link in here shows it, whatever the scroll position.
                  revealContent && "motion-safe:not-focus-within:opacity-(--sm-content)"
                )}
              >
                <div>{children}</div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

type Settings = Required<
  Pick<
    ScrollMaskProps,
    | "variant" | "word" | "initial" | "feather" | "stagger" | "columns" | "originX" | "originY"
    | "angle" | "zoom" | "scrollLength" | "smoothing" | "stickyTop"
  >
>;

/** Gradient mask for the soft shapes. All in %, so it needs no measuring. */
function softMask(s: Settings, open: number) {
  const feather = Math.max(s.feather, 0.2); // a hair of softness, so a hard edge isn't jagged
  if (s.variant === "curtain") {
    const half = open * (50 + feather / 2);
    const soft = Math.min(feather / 2, half);
    const right = edge(half, soft).map(([alpha, at]) => `rgb(0 0 0/${alpha}) ${(50 + at).toFixed(2)}%`);
    const left = edge(half, soft).map(([alpha, at]) => `rgb(0 0 0/${alpha}) ${(50 - at).toFixed(2)}%`);
    return `linear-gradient(90deg,${[...left.reverse(), ...right].join(",")})`;
  }
  const stops = edge(open * (100 + feather), feather)
    .map(([alpha, at]) => `rgb(0 0 0/${alpha}) ${at.toFixed(2)}%`)
    .join(",");
  return s.variant === "wipe"
    ? `linear-gradient(${s.angle}deg,${stops})`
    : `radial-gradient(circle farthest-corner at ${s.originX}% ${s.originY}%,${stops})`;
}

/** Opacity stops for an edge that ends at `front`, eased so it has no visible crease. */
function edge(front: number, width: number): [number, number][] {
  return [1, 0.84, 0.5, 0.16, 0].map((alpha, i) => [alpha, front - width * (1 - i / 4)]);
}

/** One path with a rectangle per slat or cell, each growing from its own middle. */
function piecesPath(s: Settings, open: number, width: number, height: number) {
  const columns = Math.max(1, Math.round(s.columns));
  const grid = s.variant === "grid";
  const rows = grid ? Math.max(1, Math.round((height / Math.max(width, 1)) * columns)) : 1;
  const w = width / columns;
  const h = height / rows;
  const ox = (s.originX / 100) * width;
  const oy = grid ? (s.originY / 100) * height : height / 2;
  const far = Math.hypot(Math.max(ox, width - ox), grid ? Math.max(oy, height - oy) : 0) || 1;
  let d = "";
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const x = (col + 0.5) * w;
      const y = (row + 0.5) * h;
      const size = clamp(open * (1 + s.stagger) - (s.stagger * Math.hypot(x - ox, y - oy)) / far);
      if (size === 0) continue;
      // Finished pieces overlap a little, so no hairlines show between them.
      const pad = size === 1 ? 0.5 : 0;
      const pw = w * size + pad * 2;
      const ph = (grid ? h * size : h) + pad * 2;
      d += `M${(x - pw / 2).toFixed(1)} ${(y - ph / 2).toFixed(1)}h${pw.toFixed(1)}v${ph.toFixed(1)}h${(-pw).toFixed(1)}z`;
    }
  }
  return d ? `path("${d}")` : "inset(50%)";
}

/** Where the word's ink is, in px at TYPE_SIZE from the start of its baseline. */
type Ink = {
  left: number;
  top: number;
  width: number;
  height: number;
  /** The middle of a thick stroke, and how much ink there is around it. */
  x: number;
  y: number;
  reach: number;
};

/**
 * Finds the word's bounds and the best point to zoom into. It has to be inside
 * a stroke, or the word would never grow to cover the whole photo.
 */
function measureInk(text: SVGTextElement, word: string): Ink | null {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx || !word.trim()) return null;
  const css = getComputedStyle(text);
  const font = `${css.fontStyle} ${css.fontWeight} ${TYPE_SIZE}px ${css.fontFamily}`;
  ctx.font = font;
  const pad = TYPE_SIZE / 2;
  const w = Math.ceil(ctx.measureText(word).width + pad * 2);
  const h = TYPE_SIZE * 2;
  const baseline = TYPE_SIZE * 1.4;
  ctx.canvas.width = w;
  ctx.canvas.height = h;
  ctx.font = font; // resizing the canvas resets it
  ctx.fillText(word, pad, baseline);
  const { data } = ctx.getImageData(0, 0, w, h);

  // Distance from each ink pixel to the nearest gap: one pass down, one back up.
  const dist = new Float32Array(w * h);
  const near = (i: number, a: number, b: number, c: number, d: number) =>
    Math.min(dist[i], dist[a] + 1, dist[b] + 1.41, dist[c] + 1, dist[d] + 1.41);
  let minX = w, maxX = 0, minY = h, maxY = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (data[i * 4 + 3] < 128) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      dist[i] = 1e6;
      dist[i] = near(i, i - 1, i - w - 1, i - w, i - w + 1);
    }
  }
  if (maxX < minX) return null;
  let best = 0, bestScore = -Infinity;
  for (let y = maxY; y >= minY; y--) {
    for (let x = maxX; x >= minX; x--) {
      const i = y * w + x;
      if (!dist[i]) continue;
      dist[i] = near(i, i + 1, i + w + 1, i + w, i + w - 1);
      // The thickest spot, preferring the middle of the word.
      const score = dist[i] * (1 - 0.5 * Math.abs((x - (minX + maxX) / 2) / (maxX - minX || 1)));
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
  }
  return {
    left: minX - pad,
    top: minY - baseline,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    x: (best % w) + 0.5 - pad,
    y: Math.floor(best / w) + 0.5 - baseline,
    reach: Math.max(dist[best] - 1, 0.5),
  };
}

/** Zooms from the whole word, centred, into its thickest stroke until that fills the frame. */
function typeTransform(ink: Ink, s: Settings, t: number, width: number, height: number) {
  const share = Math.min(0.4 + 1.4 * clamp(s.initial), 0.92);
  const from = Math.min((width * share) / ink.width, (height * 0.8) / ink.height);
  const to = Math.max((Math.hypot(width, height) / 2 / ink.reach) * 1.1, from);
  const scale = from * Math.pow(to / from, t); // a constant rate of growth to the eye
  const startX = width / 2 + (ink.x - ink.left - ink.width / 2) * from;
  const startY = height / 2 + (ink.y - ink.top - ink.height / 2) * from;
  const x = mix(startX, width / 2, t) - ink.x * scale;
  const y = mix(startY, height / 2, t) - ink.y * scale;
  return `matrix(${scale.toFixed(4)} 0 0 ${scale.toFixed(4)} ${x.toFixed(2)} ${y.toFixed(2)})`;
}

const mix = (from: number, to: number, t: number) => from + (to - from) * t;

function clamp(v: number) {
  return Math.min(Math.max(v, 0), 1);
}

/** Nearest ancestor that scrolls vertically, or null for the window. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (/(auto|scroll|overlay)/.test(overflowY)) return p;
  }
  return null;
}
